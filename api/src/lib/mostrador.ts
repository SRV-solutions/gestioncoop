// Factura de mostrador: lo que se vende en la caja (garrafas, hormigón, materiales) sale con su factura A o
// B, autorizada por ARCA en el mismo cobro y en el mismo talonario que las facturas del mes (ARCA numera por
// punto de venta y tipo de comprobante). No es de ningún servicio (`servicio` vacío): no entra en la
// facturación del mes, ni en la comisión de SRV, ni en el portal del socio. Se ve y se imprime con su
// recibo. Anular el cobro hace su nota de crédito.
import Decimal from 'decimal.js';
import type { Transaction } from 'sequelize';
import { alicuotaIvaDe, referenciaComprobante, type AlicuotaIva, type FacturaMostrador, type SnapshotMostrador } from '../shared';
import { Comprobante, ComprobanteRenglon, type Pago } from '../models';
import { ErrorArca } from './arca/transporte';
import { conflict, HttpError } from './errors';
import { emitirNotaCredito, reservarNumeros } from './facturacion';
import { proveedorFiscalActual } from './fiscal';
import { sellarComprobantes } from './integridad';

/** Lo que se vendió de un producto en un cobro. */
export interface ItemVendido {
  descripcion: string;
  cantidad: number;
  /** Lo que se cobró, con el IVA incluido. */
  importe: Decimal.Value;
  alicuota: AlicuotaIva;
}

export interface RenglonVenta {
  orden: number;
  grupo: 'basico' | 'gravamen';
  codigo: string;
  descripcion: string;
  cantidad: string | null;
  unitario: string | null;
  porcentaje: string | null;
  base: string | null;
  importe: string;
}

/** Código de los renglones de lo vendido. El IVA va como `IVA21`, `IVA10.5`, `IVA27`. */
export const CODIGO_VENTA_MOSTRADOR = 'MOSTRADOR';
const redondear = (d: Decimal) => d.toDecimalPlaces(2, Decimal.ROUND_HALF_UP);

/**
 * El detalle de la factura a partir de los precios con IVA incluido: un renglón por producto con su neto
 * (redondeado al centavo) y uno de IVA por alícuota, con la diferencia. Así el detalle suma exactamente
 * lo que se cobró y el IVA de cada alícuota es lo cobrado menos su neto.
 */
export function renglonesDeVenta(items: ItemVendido[]): RenglonVenta[] {
  const porAlicuota = new Map<AlicuotaIva, { base: Decimal; total: Decimal }>();
  const renglones: RenglonVenta[] = items.map((i, n) => {
    const total = new Decimal(i.importe);
    const neto = redondear(total.div(new Decimal(1).plus(new Decimal(i.alicuota).div(100))));
    const suma = porAlicuota.get(i.alicuota) ?? { base: new Decimal(0), total: new Decimal(0) };
    porAlicuota.set(i.alicuota, { base: suma.base.plus(neto), total: suma.total.plus(total) });
    return {
      orden: n + 1,
      grupo: 'basico',
      codigo: CODIGO_VENTA_MOSTRADOR,
      descripcion: i.descripcion,
      cantidad: String(i.cantidad),
      unitario: neto.div(i.cantidad).toDecimalPlaces(6, Decimal.ROUND_HALF_UP).toFixed(6),
      porcentaje: null,
      base: null,
      importe: neto.toFixed(2),
    };
  });
  const alicuotas = [...porAlicuota.keys()].sort((a, b) => Number(a) - Number(b));
  alicuotas.forEach((a, n) => {
    const { base, total } = porAlicuota.get(a)!;
    renglones.push({
      orden: items.length + n + 1,
      grupo: 'gravamen',
      codigo: `IVA${a}`,
      descripcion: `IVA ${a.replace('.', ',')} %`,
      cantidad: null,
      unitario: null,
      porcentaje: a,
      base: base.toFixed(2),
      importe: total.minus(base).toFixed(2),
    });
  });
  return renglones;
}

/** Si ARCA no autoriza, no se cobra: el mensaje lo dice, para que el cajero lo vuelva a intentar. */
function sinFactura(motivo: string, queda: string): HttpError {
  return conflict(`No se pudo hacer la factura de la venta (${motivo.replace(/\.$/, '')}). ${queda}`);
}

/**
 * Hace la factura de lo vendido en un cobro: la numera en el talonario de facturas de su letra y punto de
 * venta (los del recibo), pide el CAE y la sella. Queda paga por ese cobro. Corre en la transacción del
 * cobro: si ARCA no la autoriza, falla y el cobro entero vuelve atrás.
 */
export async function facturarVenta(
  o: { pago: Pago; socioId: number | null; titular: SnapshotMostrador['titular']; direccion: string | null; items: ItemVendido[]; fecha: string; usuarioId: number },
  transaction: Transaction,
): Promise<Comprobante> {
  const renglones = renglonesDeVenta(o.items);
  const total = o.items.reduce((t, i) => t.plus(i.importe), new Decimal(0)).toFixed(2);
  const talonario = { tipo: 'factura' as const, letra: o.pago.letra, puntoVenta: o.pago.puntoVenta };
  const numero = await reservarNumeros(talonario, 1, transaction);
  const snapshot: SnapshotMostrador = { venta: 'mostrador', titular: o.titular, direccion: o.direccion };
  const factura = await Comprobante.create(
    {
      ...talonario,
      numero,
      socioId: o.socioId,
      servicio: null,
      anio: Number(o.fecha.slice(0, 4)),
      mes: Number(o.fecha.slice(5, 7)),
      estado: 'pagado',
      emitidoEl: o.fecha,
      venceEl: null,
      total,
      saldo: '0',
      pagoId: o.pago.id,
      snapshotJson: snapshot,
      creadoPor: o.usuarioId,
    },
    { transaction },
  );
  await ComprobanteRenglon.bulkCreate(
    renglones.map((r) => ({ ...r, comprobanteId: factura.id, servicio: null })),
    { transaction },
  );

  let resultado;
  try {
    const proveedor = await proveedorFiscalActual(transaction);
    resultado = await proveedor.autorizar([{ id: factura.id, ...talonario, numero, total, fecha: o.fecha, venceEl: null }], transaction);
  } catch (err) {
    if (err instanceof ErrorArca) throw sinFactura(err.message, 'No se cobró nada: probá de nuevo en un momento.');
    throw err;
  }
  const autorizacion = resultado.autorizados.get(factura.id);
  if (!autorizacion) throw sinFactura(resultado.rechazo?.motivo ?? 'ARCA no la autorizó', 'No se cobró nada: revisá los datos del socio o probá de nuevo.');
  await factura.update({ cae: autorizacion.cae, caeVence: autorizacion.caeVence, caeAmbiente: autorizacion.ambiente }, { transaction });
  await sellarComprobantes([factura.id], transaction);
  return factura;
}

/**
 * Al anular un cobro, su factura de mostrador se anula con una nota de crédito. Si ARCA no la autoriza,
 * falla y el cobro no se anula. Devuelve la nota, o `null` si el cobro no vendió nada.
 */
export async function anularFacturaDeCobro(pago: Pago, o: { motivo: string; fecha: string; usuarioId: number }, transaction: Transaction): Promise<Comprobante | null> {
  const factura = await Comprobante.findOne({ where: { pagoId: pago.id, tipo: 'factura' }, transaction, lock: transaction.LOCK.UPDATE });
  if (!factura || factura.estado === 'anulado') return null;
  const motivo = `Anulación del recibo: ${o.motivo}`.slice(0, 200);
  try {
    return await emitirNotaCredito(factura, { ...o, motivo }, transaction);
  } catch (err) {
    if (err instanceof ErrorArca || (err instanceof HttpError && err.status === 409)) {
      throw conflict(`No se pudo hacer la nota de crédito de ${referenciaComprobante(factura)} (${err.message.replace(/\.$/, '')}). El cobro no se anuló: probá de nuevo en un momento.`);
    }
    throw err;
  }
}

/** La factura de lo vendido en un cobro, con lo que lleva impresa. `null` si el cobro no vendió nada. */
export async function facturaDeCobro(pagoId: number): Promise<FacturaMostrador | null> {
  const factura = await Comprobante.findOne({ where: { pagoId, tipo: 'factura' } });
  if (!factura || factura.numero === null) return null;
  const [renglones, nota] = await Promise.all([
    ComprobanteRenglon.findAll({ where: { comprobanteId: factura.id }, order: [['orden', 'ASC'], ['id', 'ASC']] }),
    Comprobante.findOne({ where: { origenId: factura.id, tipo: 'nota_credito' }, order: [['id', 'DESC']] }),
  ]);
  const titular = factura.snapshotJson.titular;
  const esIva = (r: ComprobanteRenglon) => r.codigo.toUpperCase().startsWith('IVA');
  return {
    id: factura.id,
    referencia: referenciaComprobante(factura),
    letra: factura.letra,
    puntoVenta: factura.puntoVenta,
    numero: factura.numero,
    fecha: factura.emitidoEl!,
    receptor: titular.nombre,
    condicionIva: titular.condicionIva,
    cae: factura.cae,
    caeVence: factura.caeVence,
    caeAmbiente: factura.caeAmbiente ?? null,
    detalle: renglones.filter((r) => !esIva(r)).map((r) => ({ descripcion: r.descripcion, cantidad: Number(r.cantidad ?? 1), neto: new Decimal(r.importe).toFixed(2) })),
    neto: renglones.filter((r) => !esIva(r)).reduce((t, r) => t.plus(r.importe), new Decimal(0)).toFixed(2),
    iva: renglones.filter(esIva).map((r) => ({ porcentaje: alicuotaIvaDe(r.porcentaje ?? '0'), base: new Decimal(r.base ?? 0).toFixed(2), importe: new Decimal(r.importe).toFixed(2) })),
    total: new Decimal(factura.total).toFixed(2),
    notaCredito: nota ? referenciaComprobante(nota) : null,
  };
}
