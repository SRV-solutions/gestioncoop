// Libro IVA Digital de ARCA, ventas: los dos archivos de texto que se importan en el libro, con el
// diseño de registro oficial (Anexo I, «Diseño de Registro Ventas - Cabecera» y «Alícuotas»).
// Los importes salen del mismo cálculo con que se pidió el CAE (`importesArca`): el libro dice lo
// mismo que ARCA ya tiene.
import { QueryTypes } from 'sequelize';
import type { TipoComprobante } from '../shared';
import { sequelize } from '../db';
import { cbteTipo, docTipo, fechaArca } from './arca/codigos';
import { importesArca, ImportesNoCierran, type ImportesArca, type RenglonFiscal } from './arca/importes';
import { configFiscalActual } from './fiscal';
import { mesCompleto } from '../motor';
import { requireCooperativaId } from './tenant';

/** Un comprobante emitido, con lo que hace falta para el libro. */
export interface VentaLibro {
  fecha: string;
  tipo: TipoComprobante;
  letra: string;
  puntoVenta: number;
  numero: number;
  tipoDoc: string | null;
  nroDoc: string | null;
  nombre: string | null;
  venceEl: string | null;
  importes: ImportesArca;
}

/* ───────────────────────── Formato de los campos ───────────────────────── */

const numero = (valor: number | string, largo: number) => String(valor).padStart(largo, '0').slice(-largo);
/** Importe en centavos, sin punto decimal: «13 enteros 2 decimales». Siempre positivo (el tipo dice si resta). */
const importe = (valor: string | number, largo = 15) => numero(Math.round(Math.abs(Number(valor)) * 100), largo);

/** Los archivos van en ANSI (Windows): lo que no entra en ese juego de caracteres se reemplaza. */
const EQUIVALENTES: Record<string, string> = { '“': '"', '”': '"', '„': '"', '‘': "'", '’': "'", '–': '-', '—': '-', '…': '.' };
function ansi(texto: string): string {
  return [...texto].map((c) => EQUIVALENTES[c] ?? (c.charCodeAt(0) <= 0xff ? c : '?')).join('');
}
const alfanumerico = (texto: string | null, largo: number) => ansi(texto ?? '').slice(0, largo).padEnd(largo, ' ');

/** Tributos que tienen su propia columna en el libro; el resto va en «Otros tributos». */
const IMPUESTOS_INTERNOS = 4;

function receptor(v: VentaLibro): { codigo: number; numero: string } {
  const codigo = docTipo(v.tipoDoc);
  const nro = (v.nroDoc ?? '').replace(/\D/g, '');
  return codigo === 99 || nro === '' ? { codigo: 99, numero: '0' } : { codigo, numero: nro };
}

/* ───────────────────────── Registros ───────────────────────── */

/** LIBRO_IVA_DIGITAL_VENTAS_CBTE: 266 posiciones. */
export function registroVenta(v: VentaLibro): string {
  const i = v.importes;
  const { codigo, numero: nroDoc } = receptor(v);
  const suma = (filtro: (id: number) => boolean) => i.tributos.filter((t) => filtro(t.Id)).reduce((s, t) => s + Number(t.Importe), 0);
  // Sin IVA, el código de operación dice por qué: exenta o no gravada. Con IVA, «0» (no corresponde).
  const operacion = i.iva.length > 0 ? '0' : Number(i.ImpOpEx) > 0 ? 'E' : 'N';
  const vence = v.venceEl && v.venceEl >= v.fecha ? v.venceEl : v.fecha;
  return [
    fechaArca(v.fecha), // 1   fecha del comprobante
    numero(cbteTipo(v.tipo, v.letra), 3), // 2   tipo
    numero(v.puntoVenta, 5), // 3   punto de venta
    numero(v.numero, 20), // 4   número
    numero(v.numero, 20), // 5   número hasta
    numero(codigo, 2), // 6   tipo de documento del comprador
    numero(nroDoc, 20), // 7   número de documento
    alfanumerico(v.nombre, 30), // 8   apellido y nombre o razón social
    importe(i.ImpTotal), // 9   total
    importe(i.ImpTotConc), // 10  conceptos que no integran el neto gravado
    importe(0), // 11  percepción a no categorizados
    importe(i.ImpOpEx), // 12  operaciones exentas
    importe(0), // 13  percepciones de impuestos nacionales
    importe(0), // 14  percepciones de ingresos brutos
    importe(0), // 15  percepciones municipales
    importe(suma((id) => id === IMPUESTOS_INTERNOS)), // 16  impuestos internos
    'PES', // 17  moneda
    '0001000000', // 18  tipo de cambio (1, con 6 decimales)
    String(Math.min(i.iva.length, 9)), // 19  cantidad de alícuotas
    operacion, // 20  código de operación
    importe(suma((id) => id !== IMPUESTOS_INTERNOS)), // 21  otros tributos
    fechaArca(vence), // 22  vencimiento o pago
  ].join('');
}

/** LIBRO_IVA_DIGITAL_VENTAS_ALICUOTAS: 62 posiciones, una por alícuota del comprobante. */
export function registroAlicuotas(v: VentaLibro): string[] {
  const cabeza = numero(cbteTipo(v.tipo, v.letra), 3) + numero(v.puntoVenta, 5) + numero(v.numero, 20);
  return v.importes.iva.map((a) => cabeza + importe(a.BaseImp) + numero(a.Id, 4) + importe(a.Importe));
}

/* ───────────────────────── Los archivos del mes ───────────────────────── */

interface Fila {
  fecha: string;
  tipo: TipoComprobante;
  letra: string;
  punto_venta: number;
  numero: number;
  tipo_doc: string | null;
  nro_doc: string | null;
  nombre: string | null;
  vence_el: string | null;
  renglones: RenglonFiscal[] | null;
}

export interface LibroIvaVentas {
  comprobantes: string;
  alicuotas: string;
  cantidad: number;
  cantidadAlicuotas: number;
  /** Comprobantes que no se pudieron pasar al libro (los importes no cierran): hay que revisarlos a mano. */
  omitidos: { comprobante: string; motivo: string }[];
}

/** Los comprobantes emitidos en el mes (por fecha de emisión), como los pide el Libro IVA Digital. */
export async function libroIvaVentas(anio: number, mes: number): Promise<LibroIvaVentas> {
  const { desde, hasta } = mesCompleto(anio, mes);
  const [filas, config] = await Promise.all([
    sequelize.query<Fila>(
      `SELECT to_char(c.emitido_el, 'YYYY-MM-DD') AS fecha, c.tipo, c.letra, c.punto_venta, c.numero,
              c.snapshot_json->'titular'->>'tipoDoc' AS tipo_doc, c.snapshot_json->'titular'->>'nroDoc' AS nro_doc,
              c.snapshot_json->'titular'->>'nombre' AS nombre, to_char(c.vence_el, 'YYYY-MM-DD') AS vence_el,
              (SELECT json_agg(json_build_object('grupo', r.grupo, 'codigo', r.codigo, 'descripcion', r.descripcion, 'porcentaje', r.porcentaje::text,
                        'base', r.base::text, 'importe', r.importe::text) ORDER BY r.orden, r.id)
               FROM comprobante_renglones r WHERE r.comprobante_id = c.id) AS renglones
       FROM comprobantes c
       WHERE c.cooperativa_id = :cooperativaId AND c.tipo IN ('factura', 'nota_credito', 'nota_debito') AND c.estado <> 'borrador'
         AND c.emitido_el BETWEEN CAST(:desde AS date) AND CAST(:hasta AS date)
       ORDER BY c.emitido_el, c.tipo, c.letra, c.punto_venta, c.numero`,
      { replacements: { cooperativaId: requireCooperativaId(), desde, hasta }, type: QueryTypes.SELECT },
    ),
    configFiscalActual(),
  ]);
  const tratamientos = config?.tratamientosJson ?? {};

  const comprobantes: string[] = [];
  const alicuotas: string[] = [];
  const omitidos: LibroIvaVentas['omitidos'] = [];
  for (const f of filas) {
    const referencia = `${f.tipo} ${f.letra} ${numero(f.punto_venta, 4)}-${numero(f.numero, 8)}`;
    try {
      const venta: VentaLibro = {
        fecha: f.fecha,
        tipo: f.tipo,
        letra: f.letra,
        puntoVenta: f.punto_venta,
        numero: f.numero,
        tipoDoc: f.tipo_doc,
        nroDoc: f.nro_doc,
        nombre: f.nombre,
        venceEl: f.vence_el,
        importes: importesArca(f.renglones ?? [], f.letra, tratamientos),
      };
      comprobantes.push(registroVenta(venta));
      alicuotas.push(...registroAlicuotas(venta));
    } catch (err) {
      if (!(err instanceof ImportesNoCierran)) throw err;
      omitidos.push({ comprobante: referencia, motivo: err.message });
    }
  }
  const archivo = (renglones: string[]) => renglones.map((r) => `${r}\r\n`).join('');
  return { comprobantes: archivo(comprobantes), alicuotas: archivo(alicuotas), cantidad: comprobantes.length, cantidadAlicuotas: alicuotas.length, omitidos };
}
