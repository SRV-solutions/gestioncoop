// Lo que SRV le cobra a cada cooperativa por cada factura que emite: un porcentaje del total y un monto
// fijo, que puede ser distinto para cada servicio (energía, agua, internet…). Cada factura paga lo que
// regía el día en que se emitió.
//
// Qué cuenta:
// - Facturas y notas de débito emitidas (no los borradores ni los recibos): porcentaje del total + fijo.
// - El fijo es el del servicio de la factura, si ese servicio tiene precio propio (0 = bonificado); si
//   no, el fijo general.
// - Notas de crédito: descuentan el porcentaje de lo que acreditan (el fijo no se devuelve). Así una
//   factura anulada no termina cobrándose.
// - Una factura emitida antes de la primera comisión cargada no paga nada.
// El cálculo es por factura y se redondea el total del mes, a dos decimales.
import { QueryTypes } from 'sequelize';
import { SERVICIOS_CONEXION, type ComisionCooperativa, type ComisionVigencia, type LiquidacionMes, type Precios, type PreciosServicio } from '../shared';
import { sequelize } from '../db';
import type { ComisionSrv } from '../models';

/**
 * Lo que cuenta para la liquidación: los comprobantes de servicios (lo vendido en el mostrador no paga
 * comisión). Texto fijo: los únicos datos que entran son por `replacements`.
 */
const EMITIDOS = `c.tipo IN ('factura', 'nota_debito', 'nota_credito') AND c.estado <> 'borrador' AND c.emitido_el IS NOT NULL AND c.servicio IS NOT NULL`;

const LIQUIDACION = `
  FROM comprobantes c
  LEFT JOIN LATERAL (
    SELECT s.porcentaje, COALESCE((s.precios_servicio ->> c.servicio)::numeric, s.fijo_por_factura) AS fijo FROM comisiones_srv s
    WHERE s.cooperativa_id = c.cooperativa_id AND s.desde <= c.emitido_el
    ORDER BY s.desde DESC LIMIT 1
  ) v ON true
  WHERE ${EMITIDOS}`;

const COLUMNAS = `
  EXTRACT(YEAR FROM c.emitido_el)::int AS anio, EXTRACT(MONTH FROM c.emitido_el)::int AS mes,
  count(*) FILTER (WHERE c.tipo <> 'nota_credito') AS facturas,
  count(*) FILTER (WHERE c.tipo = 'nota_credito') AS notas_credito,
  COALESCE(sum(c.total) FILTER (WHERE c.tipo <> 'nota_credito'), 0) AS facturado,
  COALESCE(sum(c.total) FILTER (WHERE c.tipo = 'nota_credito'), 0) AS acreditado,
  COALESCE(sum(CASE WHEN c.tipo = 'nota_credito' THEN -c.total ELSE c.total END), 0) AS neto,
  round(COALESCE(sum(CASE WHEN c.tipo = 'nota_credito' THEN -c.total * COALESCE(v.porcentaje, 0) / 100
                          ELSE c.total * COALESCE(v.porcentaje, 0) / 100 + COALESCE(v.fijo, 0) END), 0), 2) AS comision`;

interface FilaLiquidacion {
  cooperativa_id: number;
  anio: number;
  mes: number;
  facturas: string;
  notas_credito: string;
  facturado: string;
  acreditado: string;
  neto: string;
  comision: string;
}

/** Decimal de Postgres → texto con dos decimales, sin pasar por números de coma flotante. */
function dosDecimales(v: string | number): string {
  const s = String(v);
  const negativo = s.startsWith('-');
  const [entero = '0', fraccion = ''] = (negativo ? s.slice(1) : s).split('.');
  const t = `${entero}.${(fraccion + '00').slice(0, 2)}`;
  return negativo && Number(t) !== 0 ? `-${t}` : t;
}

const aMes = (f: FilaLiquidacion): LiquidacionMes => ({
  anio: f.anio,
  mes: f.mes,
  facturas: Number(f.facturas),
  notasCredito: Number(f.notas_credito),
  facturado: dosDecimales(f.facturado),
  acreditado: dosDecimales(f.acreditado),
  neto: dosDecimales(f.neto),
  comision: dosDecimales(f.comision),
});

/** Los meses de una cooperativa, del más nuevo al más viejo (12 como mucho). */
export async function liquidacionDeCooperativa(cooperativaId: number): Promise<LiquidacionMes[]> {
  const filas = await sequelize.query<FilaLiquidacion>(
    `SELECT c.cooperativa_id, ${COLUMNAS} ${LIQUIDACION} AND c.cooperativa_id = :cooperativaId
     GROUP BY c.cooperativa_id, 2, 3 ORDER BY 2 DESC, 3 DESC LIMIT 12`,
    { replacements: { cooperativaId }, type: QueryTypes.SELECT },
  );
  return filas.map(aMes);
}

/** Un mes, cooperativa por cooperativa. */
export async function liquidacionDelMes(anio: number, mes: number): Promise<(LiquidacionMes & { cooperativaId: number })[]> {
  const filas = await sequelize.query<FilaLiquidacion>(
    `SELECT c.cooperativa_id, ${COLUMNAS} ${LIQUIDACION}
       AND c.emitido_el >= make_date(:anio, :mes, 1) AND c.emitido_el < make_date(:anio, :mes, 1) + interval '1 month'
     GROUP BY c.cooperativa_id, 2, 3`,
    { replacements: { anio, mes }, type: QueryTypes.SELECT },
  );
  return filas.map((f) => ({ ...aMes(f), cooperativaId: f.cooperativa_id }));
}

/** Los meses que tienen facturas en alguna cooperativa, del más nuevo al más viejo. */
export async function mesesConFacturas(): Promise<{ anio: number; mes: number }[]> {
  return sequelize.query<{ anio: number; mes: number }>(
    `SELECT DISTINCT EXTRACT(YEAR FROM c.emitido_el)::int AS anio, EXTRACT(MONTH FROM c.emitido_el)::int AS mes ${LIQUIDACION}
     ORDER BY 1 DESC, 2 DESC LIMIT 24`,
    { type: QueryTypes.SELECT },
  );
}

/**
 * El último mes completo con facturas (o el mes en curso, si es el único), servicio por servicio:
 * con eso la pantalla estima cuánto daría un precio antes de cargarlo.
 */
export async function referenciaDeCooperativa(cooperativaId: number, dia: string): Promise<ComisionCooperativa['referencia']> {
  const filas = await sequelize.query<{ anio: number; mes: number; servicio: string; facturas: string; neto: string }>(
    `WITH elegido AS (
       SELECT date_trunc('month', COALESCE(max(c.emitido_el) FILTER (WHERE c.emitido_el < date_trunc('month', CAST(:dia AS date))), max(c.emitido_el))) AS inicio
       FROM comprobantes c WHERE c.cooperativa_id = :cooperativaId AND ${EMITIDOS}
     )
     SELECT EXTRACT(YEAR FROM e.inicio)::int AS anio, EXTRACT(MONTH FROM e.inicio)::int AS mes, c.servicio,
       count(*) FILTER (WHERE c.tipo <> 'nota_credito') AS facturas,
       COALESCE(sum(CASE WHEN c.tipo = 'nota_credito' THEN -c.total ELSE c.total END), 0) AS neto
     FROM comprobantes c JOIN elegido e ON c.emitido_el >= e.inicio AND c.emitido_el < e.inicio + interval '1 month'
     WHERE c.cooperativa_id = :cooperativaId AND ${EMITIDOS}
     GROUP BY 1, 2, 3`,
    { replacements: { cooperativaId, dia }, type: QueryTypes.SELECT },
  );
  const primera = filas[0];
  if (!primera) return null;
  return {
    anio: primera.anio,
    mes: primera.mes,
    servicios: SERVICIOS_CONEXION.flatMap((s) => filas.filter((f) => f.servicio === s).map((f) => ({ servicio: s, facturas: Number(f.facturas), neto: dosDecimales(f.neto) }))),
  };
}

/** Los precios propios, en el orden de siempre y con dos decimales (la base los guarda como texto). */
function preciosServicioDe(guardado: PreciosServicio | null | undefined): PreciosServicio {
  const salida: PreciosServicio = {};
  for (const s of SERVICIOS_CONEXION) {
    const v = guardado?.[s];
    if (v !== undefined && v !== null) salida[s] = dosDecimales(v);
  }
  return salida;
}

/** Lo que cobra una vigencia, sin fechas. */
export const aPrecios = (c: ComisionSrv): Precios => ({
  porcentaje: String(Number(c.porcentaje)),
  fijoPorFactura: dosDecimales(c.fijoPorFactura),
  preciosServicio: preciosServicioDe(c.preciosServicio),
});

export const aVigencia = (c: ComisionSrv & { cargador?: { nombre: string } | null }): ComisionVigencia => ({
  id: c.id,
  desde: c.desde,
  ...aPrecios(c),
  nota: c.nota,
  cargadoPor: c.cargador?.nombre ?? null,
  creadoEl: c.creadoEl.toISOString(),
});

/** La que rige un día dado (las vigencias vienen ordenadas de la más nueva a la más vieja). */
export const vigenteEl = <T extends { desde: string }>(vigencias: T[], dia: string): T | null => vigencias.find((v) => v.desde <= dia) ?? null;
