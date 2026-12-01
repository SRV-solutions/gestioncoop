// Vocabulario del padrón, compartido entre la API y el client.
import { z } from 'zod';
import { normalizarNumero } from './format';
import { cuitValido } from './fiscal';
import type { PlanCuotasDetalle } from './cuotas';
import { formaDeCobro, SERVICIOS_CONEXION, type ServicioConexion } from './servicios';

export const ESTADOS_SERVICIO = ['activo', 'suspendido', 'cortado', 'baja'] as const;
export type EstadoServicio = (typeof ESTADOS_SERVICIO)[number];
export const ESTADO_SERVICIO_ETIQUETA: Record<EstadoServicio, string> = {
  activo: 'Activo',
  suspendido: 'Suspendido',
  cortado: 'Cortado',
  baja: 'De baja',
};

/** Categorías tarifarias (SPEC 6.4). El subsidio va aparte, en `tieneSubsidio`. */
export const CATEGORIAS = ['residencial', 'comercial', 'industrial', 'rural', 'oficial', 'bien_publico'] as const;
export type Categoria = (typeof CATEGORIAS)[number];
export const CATEGORIA_ETIQUETA: Record<Categoria, string> = {
  residencial: 'Residencial',
  comercial: 'Comercial',
  industrial: 'Industrial',
  rural: 'Rural',
  oficial: 'Oficial',
  bien_publico: 'Entidad de bien público',
};

export const CONDICIONES_IVA = ['consumidor_final', 'monotributo', 'responsable_inscripto', 'exento'] as const;
export type CondicionIva = (typeof CONDICIONES_IVA)[number];
export const CONDICION_IVA_ETIQUETA: Record<CondicionIva, string> = {
  consumidor_final: 'Consumidor final',
  monotributo: 'Monotributo',
  responsable_inscripto: 'Responsable inscripto',
  exento: 'Exento',
};

export const TIPOS_ZONA = ['urbana', 'rural'] as const;
export type TipoZona = (typeof TIPOS_ZONA)[number];

/** Para buscar sin importar mayúsculas ni acentos: "Benítez" → "benitez". */
export function normalizeText(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9ñ ]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

/* ───────────────────────── Lo que viaja por la API ───────────────────────── */

export interface ZonaResumen {
  id: number;
  nombre: string;
  tipo: TipoZona;
  conexiones: number;
}

export interface PadronResumen {
  socios: number;
  conexiones: number;
  /** Conexiones con cada servicio (sin contar los dados de baja). */
  porServicio: Record<ServicioConexion, number>;
  zonas: ZonaResumen[];
}

/** Fila de la lista del padrón. */
export interface SocioListado {
  id: number;
  numero: number;
  nombre: string;
  tipoDoc: string;
  nroDoc: string;
  estado: 'activo' | 'baja';
  conexiones: number;
  /** Domicilio y zona de su primera conexión. */
  direccion: string | null;
  zona: string | null;
  servicios: ServicioConexion[];
}

export interface Page<T> {
  items: T[];
  /** Pasarlo como `cursor` para traer la página siguiente; `null` si no hay más. */
  nextCursor: string | null;
  total: number;
}

export interface MedidorDetalle {
  id: number;
  numero: string;
  tipo: string;
  factorMult: string;
  instaladoEl: string;
  retiradoEl: string | null;
  /** Lo que marcaba al colocarlo y al retirarlo; vacío en los medidores cargados antes de guardarlo. */
  lecturaInicial: string | null;
  lecturaFinal: string | null;
}

export interface ServicioDetalle {
  id: number;
  servicio: ServicioConexion;
  categoria: Categoria | null;
  plan: string | null;
  estado: EstadoServicio;
  fechaAlta: string;
  fechaBaja: string | null;
  tieneSubsidio: boolean;
  medidores: MedidorDetalle[];
  /** Planes en cuotas que se cobran en la factura de este servicio. */
  cuotas: PlanCuotasDetalle[];
}

export interface ConexionDetalle {
  id: number;
  numero: number;
  direccion: string;
  zonaId: number | null;
  zona: string | null;
  tipoZona: TipoZona | null;
  rutaId: number | null;
  ruta: string | null;
  ordenRuta: number | null;
  lat: number | null;
  lng: number | null;
  servicios: ServicioDetalle[];
}

export interface BeneficiarioDetalle {
  id: number;
  nombre: string;
  nroDoc: string;
  parentesco: string;
  altaEl: string;
  /** Último día con cobertura; `null` = sigue adherido. */
  bajaEl: string | null;
}

export interface SocioDetalle {
  id: number;
  numero: number;
  nombre: string;
  tipoDoc: string;
  nroDoc: string;
  condicionIva: CondicionIva;
  email: string | null;
  telefono: string | null;
  estado: 'activo' | 'baja';
  conexiones: ConexionDetalle[];
  beneficiarios: BeneficiarioDetalle[];
  /** Servicios sociales: desde cuándo cubren al titular y a cada adherente (carencia). */
  coberturas: import('./carencia').CoberturaSocial[];
}

/** Ficha corta que abre el mapa al tocar una casa. */
export interface ConexionFicha extends ConexionDetalle {
  socio: { id: number; numero: number; nombre: string };
}

/* ───────────────────────── Mapa ───────────────────────── */

/** Estado con el que se pinta una conexión en el mapa (el peor de sus servicios medidos). */
export type EstadoMapa = 'activo' | 'suspendido' | 'cortado' | 'baja';

/**
 * Conexiones para el mapa, en columnas paralelas para que 10.000 puntos pesen poco:
 * la conexión `i` está en `ids[i]`, `lng[i]`, `lat[i]`...
 */
export interface MapaConexiones {
  ids: number[];
  lng: number[];
  lat: number[];
  /** Índice dentro de `zonas`. */
  zona: number[];
  /** Índice dentro de ESTADOS_SERVICIO. */
  estado: number[];
  /** Bits de servicios activos, en el orden de SERVICIOS_CONEXION (energía = 1, agua = 2, internet = 4...). */
  servicios: number[];
  /** Rumbo de la calle (0-179°) para dibujar la casa alineada. */
  orientacion: number[];
  /** Estado de cada servicio, empaquetado (ver `estadoEmpaquetado` en mapa.ts). */
  estados: number[];
  /** Categoría del servicio de energía: índice dentro de CATEGORIAS, o -1 si no tiene. */
  categoria: number[];
  /** Ruta de lectura (índice dentro de `rutas`, -1 si no tiene) y su parada dentro de la ruta. */
  ruta: number[];
  orden: number[];
  zonas: { id: number; nombre: string; tipo: TipoZona; poligono: unknown }[];
  rutas: { id: number; nombre: string }[];
  /** Conexiones de la cooperativa que todavía no tienen ubicación cargada. */
  sinUbicacion: number;
}

/* ───────────────────────── Altas ───────────────────────── */

/** Lectura de un medidor escrita a mano ("1520", "1.520,5" no: sin puntos de miles). Devuelve texto. */
const lecturaSchema = (mensaje: string) =>
  z.preprocess(
    (v) => (typeof v === 'number' ? String(v) : typeof v === 'string' ? normalizarNumero(v) : v),
    z.string({ error: mensaje }).regex(/^\d{1,10}(\.\d{1,2})?$/, mensaje),
  );

/** El medidor que se coloca, con lo que marca en ese momento. */
export const medidorNuevoSchema = z.object({
  numero: z.string({ error: 'Escribí el número del medidor' }).trim().min(1, 'Escribí el número del medidor').max(20, 'Es demasiado largo'),
  tipo: z.string({ error: 'Escribí el tipo de medidor' }).trim().min(2, 'Escribí el tipo de medidor').max(40, 'Es demasiado largo'),
  /** Multiplicador de los medidores con transformador (1 en los comunes). */
  factorMult: z.coerce.number({ error: 'Tiene que ser un número' }).positive('Tiene que ser mayor que cero').max(999_999, 'Es demasiado grande').default(1),
  /** Dígitos del contador, para reconocer la vuelta de contador. */
  digitos: z.int({ error: 'Tiene que ser un número entero' }).min(4, 'Entre 4 y 9').max(9, 'Entre 4 y 9').default(5),
  lecturaInicial: lecturaSchema('Escribí lo que marca el medidor'),
});
export type MedidorNuevoInput = z.input<typeof medidorNuevoSchema>;

/**
 * Sumarle un servicio a una conexión. Lo que hace falta depende de cómo se cobra: el plan, o la
 * categoría y el medidor; el sepelio no pide nada más. Sin fecha, el alta es hoy.
 */
export const altaServicioSchema = z
  .object({
    servicio: z.enum(SERVICIOS_CONEXION, { error: 'Elegí el servicio' }),
    planId: z.int({ error: 'Elegí un plan' }).positive('Elegí un plan').optional(),
    categoria: z.enum(CATEGORIAS, { error: 'Elegí la categoría' }).optional(),
    tieneSubsidio: z.boolean().default(false),
    medidor: medidorNuevoSchema.optional(),
    fechaAlta: z.iso.date('Elegí la fecha').optional(),
  })
  .superRefine((a, ctx) => {
    const marcar = (campo: string, message: string) => ctx.addIssue({ code: 'custom', path: [campo], message });
    const forma = formaDeCobro(a.servicio);
    if (forma === 'plan' && a.planId === undefined) marcar('planId', 'Elegí un plan');
    if (forma === 'medidor' && !a.categoria) marcar('categoria', 'Elegí la categoría');
    if (forma === 'medidor' && !a.medidor) marcar('medidor', 'Faltan los datos del medidor');
    if (a.tieneSubsidio && !(a.servicio === 'energia' && a.categoria === 'residencial')) marcar('tieneSubsidio', 'El subsidio es solo para la luz residencial');
  });
export type AltaServicioInput = z.input<typeof altaServicioSchema>;

/* ───────────────────────── Socios y conexiones ───────────────────────── */

export const TIPOS_DOC = ['DNI', 'CUIT'] as const;
export type TipoDoc = (typeof TIPOS_DOC)[number];

/** Texto opcional: vacío o ausente es `null`. */
const textoOpcional = (max: number) =>
  z
    .string()
    .trim()
    .max(max, 'Es demasiado largo')
    .nullish()
    .transform((v) => (v ? v : null));

/** Datos de un socio, para el alta y para editarlos. El documento se guarda sin puntos ni guiones. */
export const socioSchema = z
  .object({
    nombre: z.string({ error: 'Escribí el nombre' }).trim().min(3, 'Escribí el nombre completo').max(160, 'Es demasiado largo'),
    tipoDoc: z.enum(TIPOS_DOC, { error: 'Elegí el tipo de documento' }),
    nroDoc: z.string({ error: 'Escribí el documento' }).transform((v) => v.replace(/[\s.-]/g, '')),
    condicionIva: z.enum(CONDICIONES_IVA, { error: 'Elegí la condición frente al IVA' }),
    email: textoOpcional(200).refine((v) => v === null || z.email().safeParse(v).success, 'Ese email no parece completo'),
    telefono: textoOpcional(40).refine((v) => v === null || /^[\d\s()+-]{6,}$/.test(v), 'Escribí el número con su característica'),
  })
  .superRefine((s, ctx) => {
    if (s.tipoDoc === 'DNI' && !/^\d{7,8}$/.test(s.nroDoc)) ctx.addIssue({ code: 'custom', path: ['nroDoc'], message: 'El DNI tiene 7 u 8 números' });
    if (s.tipoDoc === 'CUIT' && !cuitValido(s.nroDoc)) ctx.addIssue({ code: 'custom', path: ['nroDoc'], message: 'El CUIT no es válido: revisá los 11 números' });
    if (s.condicionIva !== 'consumidor_final' && s.tipoDoc !== 'CUIT') {
      ctx.addIssue({ code: 'custom', path: ['tipoDoc'], message: 'Con esa condición frente al IVA hace falta el CUIT' });
    }
  });
export type SocioInput = z.input<typeof socioSchema>;
export type SocioDatos = z.output<typeof socioSchema>;

const coordenada = (limite: number) => z.number({ error: 'Tiene que ser un número' }).min(-limite, 'Está fuera del mapa').max(limite, 'Está fuera del mapa').nullable().default(null);
const idOpcional = z.int().positive().nullable().default(null);

/** Domicilio y ubicación de una conexión, para el alta y para editarla. */
export const conexionSchema = z
  .object({
    direccion: z.string({ error: 'Escribí la dirección' }).trim().min(3, 'Escribí la dirección').max(200, 'Es demasiado larga'),
    zonaId: idOpcional,
    rutaId: idOpcional,
    /** Parada dentro de la ruta. Con ruta y sin parada, va al final. */
    ordenRuta: z.int({ error: 'Escribí un número de parada' }).min(1, 'Escribí un número de parada').max(99_999).nullable().default(null),
    lat: coordenada(90),
    lng: coordenada(180),
  })
  .superRefine((c, ctx) => {
    if ((c.lat === null) !== (c.lng === null)) ctx.addIssue({ code: 'custom', path: [c.lat === null ? 'lat' : 'lng'], message: 'Faltan las dos coordenadas' });
    if (c.ordenRuta !== null && c.rutaId === null) ctx.addIssue({ code: 'custom', path: ['ordenRuta'], message: 'Elegí primero la ruta' });
  });
export type ConexionInput = z.input<typeof conexionSchema>;
export type ConexionDatos = z.output<typeof conexionSchema>;

/** Zonas y rutas para los formularios del padrón. */
export interface OpcionesPadron {
  zonas: { id: number; nombre: string; tipo: TipoZona }[];
  rutas: { id: number; nombre: string; zonaId: number }[];
}

/* ───────────────────────── Zonas y rutas ───────────────────────── */

/** Ruta de lectura: un recorrido dentro de una zona, con su operario. */
export interface RutaEnZona {
  id: number;
  nombre: string;
  zonaId: number;
  conexiones: number;
  operario: { id: number; nombre: string } | null;
}

export interface ZonaDetalle {
  id: number;
  nombre: string;
  tipo: TipoZona;
  /** Las de la zona, tengan ruta o no. */
  conexiones: number;
  rutas: RutaEnZona[];
}

export interface ZonasYRutas {
  zonas: ZonaDetalle[];
}

const nombreZonaORuta = z.string({ error: 'Escribí el nombre' }).trim().min(2, 'Escribí el nombre').max(80, 'Es demasiado largo');

export const zonaSchema = z.object({
  nombre: nombreZonaORuta,
  tipo: z.enum(TIPOS_ZONA, { error: 'Elegí si es urbana o rural' }),
});
export type ZonaInput = z.input<typeof zonaSchema>;

export const rutaSchema = z.object({
  nombre: nombreZonaORuta,
  zonaId: z.int({ error: 'Elegí la zona' }).positive('Elegí la zona'),
});
export type RutaInput = z.input<typeof rutaSchema>;

/* ───────────────────────── Cambios y bajas de un servicio ───────────────────────── */

const fechaOpcional = z.iso.date('Elegí la fecha').optional();
const lecturaFinalSchema = lecturaSchema('Escribí lo que marca el medidor al retirarlo').optional();

/** Cambiar el plan (servicios por plan) o la categoría y el subsidio (servicios con medidor). */
export const cambioServicioSchema = z.object({
  planId: z.int({ error: 'Elegí un plan' }).positive('Elegí un plan').optional(),
  categoria: z.enum(CATEGORIAS, { error: 'Elegí la categoría' }).optional(),
  tieneSubsidio: z.boolean().optional(),
});
export type CambioServicioInput = z.input<typeof cambioServicioSchema>;

/** Cambio de medidor: el que se retira (con lo que marca) y el que se coloca. Sin fecha, es hoy. */
export const cambioMedidorSchema = z.object({ fecha: fechaOpcional, lecturaFinal: lecturaFinalSchema, medidor: medidorNuevoSchema });
export type CambioMedidorInput = z.input<typeof cambioMedidorSchema>;

/** Baja: el último día con servicio y, si tiene medidor, lo que marca al retirarlo. Sin fecha, es hoy. */
export const bajaServicioSchema = z.object({ fechaBaja: fechaOpcional, lecturaFinal: lecturaFinalSchema });
export type BajaServicioInput = z.input<typeof bajaServicioSchema>;

/** Corte, suspensión o reconexión. La baja va por su lado (pide fecha y lectura). */
export const ESTADOS_OPERATIVOS = ['activo', 'suspendido', 'cortado'] as const;
export const estadoServicioSchema = z.object({ estado: z.enum(ESTADOS_OPERATIVOS, { error: 'Elegí el estado' }) });
export type EstadoServicioInput = z.input<typeof estadoServicioSchema>;

/* ───────────────────────── Titular y adherentes ───────────────────────── */

export const titularSchema = z.object({ socioId: z.int({ error: 'Elegí el socio' }).positive('Elegí el socio') });
export type TitularInput = z.input<typeof titularSchema>;

/** Un adherente del sepelio del socio. Sin fecha, el alta es hoy. */
export const adherenteSchema = z.object({
  nombre: z.string({ error: 'Escribí el nombre' }).trim().min(3, 'Escribí el nombre completo').max(160, 'Es demasiado largo'),
  nroDoc: z
    .string({ error: 'Escribí el DNI' })
    .transform((v) => v.replace(/[\s.-]/g, ''))
    .pipe(z.string().regex(/^\d{7,8}$/, 'El DNI tiene 7 u 8 números')),
  parentesco: z.string({ error: 'Escribí el parentesco' }).trim().min(2, 'Escribí el parentesco').max(24, 'Es demasiado largo'),
  altaEl: z.iso.date('Elegí la fecha').optional(),
});
export type AdherenteInput = z.input<typeof adherenteSchema>;

/** Baja de un adherente: el último día con cobertura. Sin fecha, es hoy. */
export const bajaAdherenteSchema = z.object({ bajaEl: z.iso.date('Elegí la fecha').optional() });
