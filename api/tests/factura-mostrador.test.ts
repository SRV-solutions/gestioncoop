// Factura de mostrador: lo que se vende en la caja (garrafas, hormigón, materiales) sale con su factura A
// o B autorizada por ARCA, en el mismo cobro y en el mismo talonario que las facturas del mes. Anular el
// cobro hace su nota de crédito. No se mezcla con la facturación de servicios.
import { randomUUID } from 'node:crypto';
import { QueryTypes } from 'sequelize';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { ProductoDetalle, ProductoVenta, ReciboDetalle } from '../src/shared';
import { sequelize } from '../src/db';
import { texto, todos } from '../src/lib/arca/xml';
import { runInCooperativa } from '../src/lib/context';
import { ultimoDiaFacturado } from '../src/lib/facturacion';
import { usarTransporteArca } from '../src/lib/fiscal';
import { sellarPendientes, verificarIntegridad } from '../src/lib/integridad';
import { libroIvaVentas } from '../src/lib/libro-iva';
import { liquidacionDeCooperativa } from '../src/lib/srv';
import { hoy } from '../src/lib/tarifas';
import { callesInventadas } from '../src/seed/calles-inventadas';
import { cargarPagos, cargarProductos } from '../src/seed/cargar-caja';
import { cargarFacturas } from '../src/seed/cargar-facturas';
import { cargarLecturas } from '../src/seed/cargar-lecturas';
import { cargarPadron } from '../src/seed/cargar-padron';
import { cargarTarifas } from '../src/seed/cargar-tarifas';
import { generarPadron, PLANES } from '../src/seed/generar-padron';
import { TARIFAS_ARROYO_DEL_MONTE } from '../src/seed/tarifas';
import { ArcaFalso, certificadoDePrueba } from './arca-falso';
import { createUser, loginAs, resetWorld } from './helpers';

const api = '/api/v1/caja';
const HOY = hoy();
const ANIO = Number(HOY.slice(0, 4));
const MES = Number(HOY.slice(5, 7));
const PV = 2;
/** Tipos de comprobante de ARCA. */
const FACTURA_A = 1;
const FACTURA_B = 6;
const NOTA_CREDITO_B = 8;

let w: Awaited<ReturnType<typeof resetWorld>>;
type Agente = Awaited<ReturnType<typeof loginAs>>;
let caja: Agente;
let admin: Agente;
let oficina: Agente;
const arca = new ArcaFalso();
let garrafa: ProductoVenta;
let hormigon: ProductoVenta;

interface FilaFactura {
  id: number;
  tipo: string;
  letra: string;
  punto_venta: number;
  numero: number;
  socio_id: number | null;
  servicio: string | null;
  pago_id: number | null;
  origen_id: number | null;
  estado: string;
  total: string;
  saldo: string;
  cae: string | null;
  cae_ambiente: string | null;
  emitido_el: string;
}

const sql = <T extends object>(t: string, replacements: Record<string, unknown> = {}) =>
  sequelize.query<T>(t, { replacements: { a: w.a.id, ...replacements }, type: QueryTypes.SELECT });
const cobrar = (datos: Record<string, unknown>) =>
  caja.post(`${api}/cobros`).send({ clave: randomUUID(), socioId: null, aplicaciones: [], items: [], medio: 'efectivo', ...datos });
const facturaDelCobro = async (pagoId: number) =>
  (await sql<FilaFactura>(
    `SELECT id, tipo, letra, punto_venta, numero, socio_id, servicio, pago_id, origen_id, estado, total::text AS total, saldo::text AS saldo,
            cae, cae_ambiente, to_char(emitido_el, 'YYYY-MM-DD') AS emitido_el
     FROM comprobantes WHERE cooperativa_id = :a AND pago_id = :pagoId`,
    { pagoId },
  ))[0];
const renglonesDe = (id: number) =>
  sql<{ grupo: string; codigo: string; descripcion: string; porcentaje: string | null; base: string | null; importe: string }>(
    `SELECT grupo, codigo, descripcion, porcentaje::text AS porcentaje, base::text AS base, importe::text AS importe
     FROM comprobante_renglones WHERE comprobante_id = :id ORDER BY orden, id`,
    { id },
  );
const stockDe = async (id: number) => ((await caja.get(`${api}/productos`)).body.data as ProductoVenta[]).find((p) => p.id === id)!.stock;
/** Un socio de A con esa condición frente al IVA. */
const socioCon = async (condicion: string) =>
  (await sql<{ id: number; nro_doc: string; tipo_doc: string }>(
    `SELECT id, nro_doc, tipo_doc FROM socios WHERE cooperativa_id = :a AND condicion_iva = :condicion AND eliminado_el IS NULL ORDER BY id LIMIT 1`,
    { condicion },
  ))[0]!;
/** El último pedido de CAE que recibió ARCA, con su primer comprobante. */
const ultimoPedido = () => {
  const p = arca.pedidosCae[arca.pedidosCae.length - 1]!;
  return { tipo: p.tipo, pv: p.pv, detalle: p.detalles[0]! };
};

beforeAll(async () => {
  w = await resetWorld();
  usarTransporteArca(arca.transporte);
  await cargarPadron(generarPadron(callesInventadas(), { hogares: 40, semilla: 31 }), {
    cooperativaId: w.a.id,
    planes: [
      { servicio: 'internet' as const, nombre: PLANES.internet50, precio: '20000.00' },
      { servicio: 'internet' as const, nombre: PLANES.internet100, precio: '30000.00' },
      { servicio: 'tv' as const, nombre: PLANES.tv, precio: '15000.00' },
    ],
  });
  await cargarTarifas(w.a.id, TARIFAS_ARROYO_DEL_MONTE);
  await cargarLecturas(w.a.id, { hoy: HOY, semilla: 31, avance: [0.5, 0] });
  await cargarFacturas(w.a.id, { semilla: 31, diaEmision: 1 });
  await cargarProductos(w.a.id, [
    { nombre: 'Garrafa de 10 kg', precio: '18500.00', stock: 10 },
    { nombre: 'Hormigón elaborado (m³)', precio: '95000.00', stock: null },
  ]);
  await cargarPagos(w.a.id, { semilla: 31 });
  await sellarPendientes(w.a.id);
  await createUser({ cooperativaId: w.a.id, email: 'facturacion@a.test', roles: ['facturacion'] });

  // La cooperativa factura con ARCA (homologación) en un punto de venta nuevo.
  const srv = await loginAs('super@proveedor.test');
  expect((await srv.put(`/api/v1/cooperativas/${w.a.id}/fiscal/certificado`).send(certificadoDePrueba())).status).toBe(200);
  expect((await srv.put(`/api/v1/cooperativas/${w.a.id}/fiscal`).send({ ambiente: 'homologacion', puntoVenta: PV })).status).toBe(200);

  caja = await loginAs('caja@a.test');
  admin = await loginAs('admin@a.test');
  oficina = await loginAs('facturacion@a.test');
  expect((await caja.post(`${api}/abrir`).send({ fondoInicial: '10000' })).status).toBe(201);
  const productos: ProductoVenta[] = (await caja.get(`${api}/productos`)).body.data;
  garrafa = productos.find((p) => p.nombre.startsWith('Garrafa'))!;
  hormigon = productos.find((p) => p.nombre.startsWith('Hormigón'))!;
}, 120_000);
afterAll(async () => {
  usarTransporteArca(null);
  await sequelize.close();
});

describe('el IVA de cada producto', () => {
  it('arranca en 21 % y se puede cambiar a 10,5 % o 27 %; otra alícuota no', async () => {
    const lista: ProductoDetalle[] = (await admin.get('/api/v1/tarifas')).body.data.productos;
    expect(lista.find((p) => p.id === garrafa.id)!.alicuotaIva).toBe('21');

    const mal = await admin.put(`/api/v1/tarifas/productos/${hormigon.id}`).send({ nombre: hormigon.nombre, precio: hormigon.precio, activo: true, alicuotaIva: '15' });
    expect(mal.status).toBe(400);
    expect(mal.body.error.fields.alicuotaIva).toBeTruthy();

    const res = await admin.put(`/api/v1/tarifas/productos/${hormigon.id}`).send({ nombre: hormigon.nombre, precio: hormigon.precio, activo: true, alicuotaIva: '10.5' });
    expect(res.status).toBe(200);
    expect((res.body.data as ProductoDetalle).alicuotaIva).toBe('10.5');

    const nuevo = await admin.post('/api/v1/tarifas/productos').send({ nombre: 'Derecho de conexión', precio: '40000', alicuotaIva: '27' });
    expect(nuevo.status).toBe(201);
    expect((nuevo.body.data as ProductoDetalle).alicuotaIva).toBe('27');
  });
});

describe('vender en la caja', () => {
  it('a un consumidor final le hace la factura B con CAE, ya paga, en el talonario de las facturas', async () => {
    const socio = await socioCon('consumidor_final');
    const res = await cobrar({ socioId: socio.id, items: [{ productoId: garrafa.id, cantidad: 2 }] });
    expect(res.status).toBe(201);
    const recibo: ReciboDetalle = res.body.data;
    expect(recibo.importe).toBe('37000.00');

    const f = (await facturaDelCobro(recibo.id))!;
    expect(f).toMatchObject({ tipo: 'factura', letra: 'B', punto_venta: PV, numero: 1, socio_id: socio.id, servicio: null, estado: 'pagado', total: '37000.00', saldo: '0.00', cae_ambiente: 'homologacion', emitido_el: HOY });
    expect(f.cae).toMatch(/^\d{14}$/);

    // Neto e IVA a partir del precio con IVA incluido; el detalle suma el total.
    expect(await renglonesDe(f.id)).toEqual([
      expect.objectContaining({ grupo: 'basico', descripcion: 'Garrafa de 10 kg', importe: '30578.51' }),
      expect.objectContaining({ codigo: 'IVA21', porcentaje: '21.000000', base: '30578.51', importe: '6421.49' }),
    ]);

    // A ARCA va como venta de productos: sin período de servicio ni vencimiento.
    const pedido = ultimoPedido();
    expect(pedido).toMatchObject({ tipo: FACTURA_B, pv: PV });
    expect(texto(pedido.detalle, 'Concepto')).toBe('1');
    expect(texto(pedido.detalle, 'FchServDesde')).toBeNull();
    expect(texto(pedido.detalle, 'FchVtoPago')).toBeNull();
    expect(texto(pedido.detalle, 'DocNro')).toBe(socio.nro_doc.replace(/\D/g, ''));
    expect(texto(pedido.detalle, 'ImpNeto')).toBe('30578.51');
    expect(texto(pedido.detalle, 'ImpIVA')).toBe('6421.49');

    // El recibo trae la factura, con su CAE y el IVA contenido.
    expect(recibo.factura).toMatchObject({ id: f.id, referencia: `Fact B 000${PV}-00000001`, cae: f.cae });
    expect(recibo.factura!.iva).toEqual([{ porcentaje: '21', base: '30578.51', importe: '6421.49' }]);
    expect(await stockDe(garrafa.id)).toBe(8);

    for (const formato of ['ticket', 'a4']) {
      const pdf = await caja.get(`${api}/cobros/${recibo.id}/recibo?formato=${formato}`);
      expect(pdf.status).toBe(200);
      expect(pdf.headers['content-type']).toBe('application/pdf');
    }
  });

  it('a un responsable inscripto le hace la factura A', async () => {
    // Un padrón chico puede no tener ninguno: se pasa a responsable inscripto un socio con CUIT.
    await sql(
      `UPDATE socios SET condicion_iva = 'responsable_inscripto'
       WHERE id = (SELECT id FROM socios WHERE cooperativa_id = :a AND tipo_doc = 'CUIT' AND eliminado_el IS NULL ORDER BY id LIMIT 1)
         AND NOT EXISTS (SELECT 1 FROM socios WHERE cooperativa_id = :a AND condicion_iva = 'responsable_inscripto' AND eliminado_el IS NULL)`,
    ).catch(() => undefined);
    const socio = await socioCon('responsable_inscripto');
    const res = await cobrar({ socioId: socio.id, items: [{ productoId: hormigon.id, cantidad: 3 }] });
    expect(res.status).toBe(201);
    const f = (await facturaDelCobro(res.body.data.id))!;
    expect(f).toMatchObject({ letra: 'A', numero: 1, total: '285000.00' });
    const pedido = ultimoPedido();
    expect(pedido.tipo).toBe(FACTURA_A);
    expect(texto(pedido.detalle, 'DocTipo')).toBe('80');
    // El hormigón quedó al 10,5 %.
    expect(await renglonesDe(f.id)).toEqual([
      expect.objectContaining({ grupo: 'basico', importe: '257918.55' }),
      expect.objectContaining({ codigo: 'IVA10.5', porcentaje: '10.500000', base: '257918.55', importe: '27081.45' }),
    ]);
  });

  it('sin socio, la factura B va a consumidor final sin identificar', async () => {
    const res = await cobrar({ items: [{ productoId: garrafa.id, cantidad: 1 }] });
    expect(res.status).toBe(201);
    const f = (await facturaDelCobro(res.body.data.id))!;
    expect(f).toMatchObject({ letra: 'B', numero: 2, socio_id: null, total: '18500.00' });
    const pedido = ultimoPedido();
    expect(texto(pedido.detalle, 'DocTipo')).toBe('99');
    expect(texto(pedido.detalle, 'DocNro')).toBe('0');
    expect((res.body.data as ReciboDetalle).factura!.receptor).toBe('Consumidor final');
  });

  it('con productos de dos alícuotas, un renglón de IVA por cada una', async () => {
    const res = await cobrar({ items: [{ productoId: garrafa.id, cantidad: 1 }, { productoId: hormigon.id, cantidad: 1 }] });
    expect(res.status).toBe(201);
    const f = (await facturaDelCobro(res.body.data.id))!;
    expect(f.total).toBe('113500.00');
    const iva = (await renglonesDe(f.id)).filter((r) => r.codigo.startsWith('IVA'));
    expect(iva.map((r) => [r.codigo, r.base, r.importe])).toEqual([
      ['IVA10.5', '85972.85', '9027.15'],
      ['IVA21', '15289.26', '3210.74'],
    ]);
    expect(todosLosIds(ultimoPedido().detalle)).toEqual(['4', '5']);
  });

  it('cobra facturas del mes y una garrafa juntas: la factura de mostrador es solo por la garrafa', async () => {
    const [deuda] = await sql<{ id: number; socio_id: number; saldo: string }>(
      `SELECT c.id, c.socio_id, c.saldo::text AS saldo FROM comprobantes c
       WHERE c.cooperativa_id = :a AND c.tipo = 'factura' AND c.estado = 'emitido' AND c.saldo > 0 ORDER BY c.id LIMIT 1`,
    );
    const res = await cobrar({ socioId: deuda!.socio_id, aplicaciones: [{ comprobanteId: deuda!.id, importe: deuda!.saldo }], items: [{ productoId: garrafa.id, cantidad: 1 }] });
    expect(res.status).toBe(201);
    const recibo: ReciboDetalle = res.body.data;
    expect(recibo.aplicaciones).toHaveLength(1);
    expect((await facturaDelCobro(recibo.id))!.total).toBe('18500.00');
  });

  it('si ARCA no la autoriza no se cobra nada, y el número no se pierde', async () => {
    const socio = await socioCon('consumidor_final');
    const [{ n: pagosAntes }] = (await sql<{ n: string }>(`SELECT count(*) AS n FROM pagos WHERE cooperativa_id = :a`)) as [{ n: string }];
    const stock = await stockDe(garrafa.id);
    const [{ ultimo }] = (await sql<{ ultimo: number }>(
      `SELECT max(numero) AS ultimo FROM comprobantes WHERE cooperativa_id = :a AND tipo = 'factura' AND letra = 'B' AND punto_venta = :pv`,
      { pv: PV },
    )) as [{ ultimo: number }];

    arca.rechazarDocs.add(socio.nro_doc.replace(/\D/g, ''));
    const res = await cobrar({ socioId: socio.id, items: [{ productoId: garrafa.id, cantidad: 1 }] });
    arca.rechazarDocs.clear();
    expect(res.status).toBe(409);
    expect(res.body.error.message).toMatch(/factura/i);
    expect(res.body.error.message).toMatch(/no se cobró/i);
    expect((await sql<{ n: string }>(`SELECT count(*) AS n FROM pagos WHERE cooperativa_id = :a`))[0]!.n).toBe(pagosAntes);
    expect(await stockDe(garrafa.id)).toBe(stock);

    const otra = await cobrar({ socioId: socio.id, items: [{ productoId: garrafa.id, cantidad: 1 }] });
    expect(otra.status).toBe(201);
    expect((await facturaDelCobro(otra.body.data.id))!.numero).toBe(ultimo + 1);
  });
});

describe('anular un cobro con factura de mostrador', () => {
  it('hace la nota de crédito de la factura y devuelve el stock', async () => {
    const res = await cobrar({ items: [{ productoId: garrafa.id, cantidad: 2 }] });
    expect(res.status).toBe(201);
    const pagoId: number = res.body.data.id;
    const f = (await facturaDelCobro(pagoId))!;
    const stock = await stockDe(garrafa.id);

    const anulado = await admin.post(`${api}/cobros/${pagoId}/anular`).send({ motivo: 'Devolvió las garrafas' });
    expect(anulado.status).toBe(200);
    expect((anulado.body.data as ReciboDetalle).factura!.notaCredito).toMatch(/^N\.Cr B 0002-\d{8}$/);

    const [nota] = await sql<FilaFactura>(
      `SELECT id, tipo, letra, punto_venta, numero, socio_id, servicio, origen_id, estado, total::text AS total, cae FROM comprobantes
       WHERE cooperativa_id = :a AND origen_id = :id`,
      { id: f.id },
    );
    expect(nota).toMatchObject({ tipo: 'nota_credito', letra: 'B', punto_venta: PV, servicio: null, total: f.total, estado: 'emitido' });
    expect(nota!.cae).toMatch(/^\d{14}$/);
    expect(ultimoPedido().tipo).toBe(NOTA_CREDITO_B);
    expect(texto(ultimoPedido().detalle, 'Concepto')).toBe('1');
    expect(texto(ultimoPedido().detalle, 'CbtesAsoc')).not.toBeNull();

    expect((await facturaDelCobro(pagoId))!).toMatchObject({ estado: 'anulado', saldo: '0.00' });
    expect(await stockDe(garrafa.id)).toBe(stock! + 2);
  });

  it('desde Facturación no se anula: se anula el cobro', async () => {
    const res = await cobrar({ items: [{ productoId: garrafa.id, cantidad: 1 }] });
    const f = (await facturaDelCobro(res.body.data.id))!;
    const nc = await oficina.post(`/api/v1/facturacion/comprobantes/${f.id}/nota-credito`).send({ motivo: 'Error de carga' });
    expect(nc.status).toBe(409);
    expect(nc.body.error.message).toMatch(/caja/i);
  });
});

describe('no se mezcla con la facturación de servicios', () => {
  it('no aparece entre los comprobantes del mes ni en su detalle', async () => {
    const [f] = await sql<{ id: number; numero: number }>(`SELECT id, numero FROM comprobantes WHERE cooperativa_id = :a AND pago_id IS NOT NULL ORDER BY id LIMIT 1`);
    const lista = (await oficina.get(`/api/v1/facturacion/comprobantes?anio=${ANIO}&mes=${MES}`)).body.data;
    expect(lista.filas.some((c: { id: number }) => c.id === f!.id)).toBe(false);
    expect((await oficina.get(`/api/v1/facturacion/comprobantes/${f!.id}`)).status).toBe(404);
  });

  it('no cambia el último mes facturado', async () => {
    const [{ n }] = (await sql<{ n: number }>(
      `SELECT max(anio * 12 + mes) AS n FROM comprobantes WHERE cooperativa_id = :a AND tipo = 'factura' AND estado <> 'borrador' AND servicio IS NOT NULL`,
    )) as [{ n: number }];
    const ultimo = await runInCooperativa(w.a.id, ultimoDiaFacturado);
    expect(ultimo!.anio * 12 + ultimo!.mes).toBe(n);
  });

  it('no cobra la comisión de SRV', async () => {
    const [{ n }] = (await sql<{ n: string }>(
      `SELECT count(*) AS n FROM comprobantes WHERE cooperativa_id = :a AND tipo IN ('factura', 'nota_credito') AND estado <> 'borrador'
         AND servicio IS NOT NULL AND emitido_el >= make_date(:anio, :mes, 1)`,
      { anio: ANIO, mes: MES },
    )) as [{ n: string }];
    const mes = (await liquidacionDeCooperativa(w.a.id)).find((l) => l.anio === ANIO && l.mes === MES);
    expect((mes?.facturas ?? 0) + (mes?.notasCredito ?? 0)).toBe(Number(n));
  });
});

describe('libros e integridad', () => {
  it('el Libro IVA Digital lleva las facturas de mostrador y sus notas de crédito', async () => {
    const [{ n }] = (await sql<{ n: string }>(
      `SELECT count(*) AS n FROM comprobantes WHERE cooperativa_id = :a AND tipo IN ('factura', 'nota_credito', 'nota_debito') AND estado <> 'borrador'
         AND emitido_el >= make_date(:anio, :mes, 1) AND emitido_el < make_date(:anio, :mes, 1) + interval '1 month'`,
      { anio: ANIO, mes: MES },
    )) as [{ n: string }];
    const libro = await runInCooperativa(w.a.id, () => libroIvaVentas(ANIO, MES));
    expect(libro.omitidos).toEqual([]);
    expect(libro.cantidad).toBe(Number(n));
  });

  it('los asientos del mes cierran: la venta entra por la factura y el cobro la cancela', async () => {
    const res = await admin.get(`/api/v1/informes/asientos?anio=${ANIO}&mes=${MES}`);
    expect(res.status).toBe(200);
    const filas: [string, string, string | null, string | null][] = res.body.data.filas;
    const cuentas = filas.map((f) => f[1]);
    expect(cuentas).toContain('Ventas de mostrador');
    for (const asiento of new Set(filas.map((f) => f[0]))) {
      const propias = filas.filter((f) => f[0] === asiento);
      const debe = propias.reduce((t, f) => t + Math.round(Number(f[2] ?? 0) * 100), 0);
      const haber = propias.reduce((t, f) => t + Math.round(Number(f[3] ?? 0) * 100), 0);
      expect(debe, asiento).toBe(haber);
    }
  });

  it('las cadenas y los saldos cierran', async () => {
    const r = await runInCooperativa(w.a.id, verificarIntegridad);
    expect(r.problemas).toEqual([]);
  });
});

/** Los códigos de alícuota de IVA que lleva un pedido a ARCA. */
function todosLosIds(detalle: string): string[] {
  return todos(detalle, 'AlicIva').map((a) => texto(a, 'Id')!);
}
