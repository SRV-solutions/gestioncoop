// Panel de SRV: lo que se le cobra a cada cooperativa y el diseño de su factura.
import { z } from 'zod';
import { SERVICIO_ETIQUETA } from './constants';
import { formatMoney, formatPorcentaje } from './format';
import { SERVICIOS_CONEXION, type ServicioConexion } from './padron';

/* ───────────────────────── Lo que cobra SRV por factura ───────────────────────── */

/** Lo que propone SRV al arrancar: 0,8 % de cada factura emitida, sin monto fijo. */
export const COMISION_INICIAL = { porcentaje: '0.8', fijoPorFactura: '0' } as const;

const fecha = z.string({ error: 'Elegí desde cuándo rige' }).regex(/^\d{4}-\d{2}-\d{2}$/, 'Elegí desde cuándo rige');
const decimales = (max: number) => (v: number) => Number.isInteger(Math.round(v * 10 ** max * 1e6) / 1e6);

const monto = z.coerce.number({ error: 'Escribí el monto' }).min(0, 'No puede ser negativo').max(100_000, 'Es demasiado').refine(decimales(2), 'Hasta dos decimales');
/** Vacío = ese servicio no tiene precio propio (paga el fijo general). Un 0 es un servicio bonificado. */
const montoOpcional = z.preprocess((v) => (v === '' || v === null ? undefined : v), monto.optional());

/**
 * Precio fijo por factura de cada servicio, con dos decimales. El servicio que no figura paga el fijo
 * general; el que figura con 0 no paga fijo (bonificado).
 */
export type PreciosServicio = Partial<Record<ServicioConexion, string>>;

const preciosServicioSchema = z
  .strictObject(Object.fromEntries(SERVICIOS_CONEXION.map((s) => [s, montoOpcional])) as Record<ServicioConexion, typeof montoOpcional>, { error: 'Ese servicio no existe' })
  .default({})
  .transform((precios) => {
    const salida: PreciosServicio = {};
    for (const s of SERVICIOS_CONEXION) {
      const v = precios[s];
      if (v !== undefined) salida[s] = v.toFixed(2);
    }
    return salida;
  });

export const comisionSchema = z.object({
  porcentaje: z.coerce
    .number({ error: 'Escribí el porcentaje' })
    .min(0, 'No puede ser negativo')
    .max(10, 'Como mucho 10 %')
    .refine(decimales(3), 'Hasta tres decimales'),
  fijoPorFactura: monto.default(0),
  preciosServicio: preciosServicioSchema,
  desde: fecha,
  nota: z.string().trim().max(200, 'Es demasiado largo').nullish().transform((v) => v || null),
});
export type ComisionInput = z.input<typeof comisionSchema>;

/** Lo que paga cada factura: un porcentaje de su total más un fijo, que puede depender del servicio. */
export interface Precios {
  porcentaje: string;
  /** El fijo de las facturas cuyo servicio no tiene precio propio. */
  fijoPorFactura: string;
  preciosServicio: PreciosServicio;
}

export interface ComisionVigencia extends Precios {
  id: number;
  desde: string;
  nota: string | null;
  cargadoPor: string | null;
  creadoEl: string;
}

/** El fijo que paga una factura de ese servicio. */
export const fijoDe = (p: Pick<Precios, 'fijoPorFactura' | 'preciosServicio'>, servicio: ServicioConexion): number => Number(p.preciosServicio[servicio] ?? p.fijoPorFactura);

/**
 * Los precios en una línea, para listas y tablas: «0,8 % de cada factura», «$ 1.000 por factura»,
 * «Energía eléctrica $ 1.000 · Internet $ 400 · Sepelio sin cargo»…
 * Con `corto`, los precios por servicio se resumen en «fijo por servicio».
 */
export function describirPrecios(p: Precios, opciones: { corto?: boolean } = {}): string {
  const pesos = (v: string | number) => formatMoney(v, { cents: !Number.isInteger(Number(v)) });
  const partes: string[] = [];
  if (Number(p.porcentaje) > 0) partes.push(opciones.corto ? formatPorcentaje(p.porcentaje) : `${formatPorcentaje(p.porcentaje)} de cada factura`);
  const propios = SERVICIOS_CONEXION.filter((s) => p.preciosServicio[s] !== undefined);
  if (propios.length === 0) {
    if (Number(p.fijoPorFactura) > 0) partes.push(opciones.corto ? pesos(p.fijoPorFactura) : `${pesos(p.fijoPorFactura)} por factura`);
    return partes.join(' + ') || 'Sin cargo';
  }
  if (opciones.corto) return [...partes, 'fijo por servicio'].join(' + ');
  const detalle = propios.map((s) => `${SERVICIO_ETIQUETA[s]} ${Number(p.preciosServicio[s]) > 0 ? pesos(p.preciosServicio[s]!) : 'sin cargo'}`);
  if (Number(p.fijoPorFactura) > 0) detalle.push(`los demás ${pesos(p.fijoPorFactura)}`);
  return [...partes, detalle.join(' · ')].join(' + ');
}

/** Un mes de lo que emitió una cooperativa y lo que le corresponde a SRV. */
export interface LiquidacionMes {
  anio: number;
  mes: number;
  /** Facturas y notas de débito emitidas. */
  facturas: number;
  notasCredito: number;
  facturado: string;
  acreditado: string;
  /** Facturado menos acreditado. */
  neto: string;
  comision: string;
}

/** Lo que emitió una cooperativa en un mes, de un servicio. */
export interface FacturasDeServicio {
  servicio: ServicioConexion;
  /** Facturas y notas de débito emitidas. */
  facturas: number;
  /** Facturado menos acreditado. */
  neto: string;
}

export interface ComisionCooperativa {
  vigente: ComisionVigencia | null;
  /** Un cambio ya cargado que todavía no rige. */
  proxima: ComisionVigencia | null;
  historial: ComisionVigencia[];
  /** Últimos 12 meses con facturas, del más nuevo al más viejo. */
  meses: LiquidacionMes[];
  /**
   * El último mes completo con facturas, servicio por servicio: sirve para ver cuánto daría un precio
   * antes de cargarlo. `null` si todavía no emitió nada.
   */
  referencia: { anio: number; mes: number; servicios: FacturasDeServicio[] } | null;
}

/** Lo que SRV le cobra a cada cooperativa en un mes. */
export interface LiquidacionPlataforma {
  anio: number;
  mes: number;
  /** Meses con facturas, para elegir. */
  meses: { anio: number; mes: number }[];
  /** `precios` es lo que regía el último día del mes; `null` = sin cargar. */
  filas: (LiquidacionMes & { cooperativa: { id: number; nombreCorto: string }; precios: Precios | null })[];
  total: string;
}

/**
 * Cuánto le habría tocado a SRV en un mes con estos precios (para mostrar en pantalla mientras se
 * eligen, no para liquidar: la liquidación la hace el servidor, factura por factura).
 */
export function estimarMes(servicios: FacturasDeServicio[], porcentaje: number, fijo: number, propios: Partial<Record<ServicioConexion, number>>): number {
  let centavos = 0;
  for (const s of servicios) centavos += Number(s.neto) * porcentaje + s.facturas * (propios[s.servicio] ?? fijo) * 100;
  return Math.round(centavos) / 100;
}

/* ───────────────────────── Diseño de la factura ───────────────────────── */

export interface ModeloFactura {
  /** Color de la franja y del gráfico; `null` = el de la marca de la cooperativa. */
  color: string | null;
  /** Logo en el encabezado (el de la factura; si no hay, el isotipo). */
  conLogo: boolean;
  /** Renglones extra del encabezado: ingresos brutos, inicio de actividades, sitio web… */
  membrete: string[];
  /** Aviso destacado para todos los socios, debajo del encabezado. */
  mensaje: string | null;
  /** Texto al pie: ente regulador, defensa del consumidor, leyendas legales. */
  pie: string | null;
}

export const MODELO_FACTURA_BASE: ModeloFactura = { color: null, conLogo: true, membrete: [], mensaje: null, pie: null };

const textoOpcional = (max: number) =>
  z
    .string()
    .trim()
    .max(max, `Hasta ${max} letras`)
    .nullish()
    .transform((v) => v || null);

export const modeloFacturaSchema = z.object({
  color: z
    .string()
    .regex(/^#[0-9a-fA-F]{6}$/, 'Elegí un color')
    .nullish()
    .transform((v) => (v ? v.toLowerCase() : null)),
  conLogo: z.boolean().default(true),
  membrete: z
    .array(z.string().trim().max(90, 'Hasta 90 letras por renglón'))
    .max(3, 'Hasta 3 renglones')
    .default([])
    .transform((l) => l.filter(Boolean)),
  mensaje: textoOpcional(160),
  pie: textoOpcional(300),
});
export type ModeloFacturaInput = z.input<typeof modeloFacturaSchema>;

/** Logo de la factura: PNG o JPEG (los que puede dibujar el PDF), ya achicado por la pantalla. */
export const logoFacturaSchema = z.object({
  imagen: z
    .string({ error: 'Elegí una imagen' })
    .max(900_000, 'La imagen es demasiado grande')
    .regex(/^data:image\/(?:jpeg|png);base64,[A-Za-z0-9+/=]+$/, 'Usá una imagen PNG o JPG'),
});

export interface DisenoFactura {
  modelo: ModeloFactura;
  /** Hay un logo propio para la factura (si no, se usa el isotipo, si hay). */
  logoFactura: boolean;
  isotipo: boolean;
  /** Color de la marca, el que se usa si el modelo no elige otro. */
  colorMarca: string;
  /** Hay al menos una factura emitida para mostrar de muestra. */
  hayMuestra: boolean;
}

export interface CooperativaSrv {
  id: number;
  nombre: string;
  nombreCorto: string;
  subdominio: string;
  /** Los servicios que factura la cooperativa (los que pueden tener precio propio). */
  servicios: ServicioConexion[];
  comision: ComisionCooperativa;
  factura: DisenoFactura;
}
