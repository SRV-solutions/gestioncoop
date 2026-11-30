// Compras y depósito (fase 3): proveedores, compras que suman stock, materiales que no se venden y el
// historial de cada movimiento de stock.
import { z } from 'zod';
import { cuitValido } from './fiscal';
import { CONDICIONES_IVA, type CondicionIva } from './padron';
import { decimalSchema, fechaSchema, type ProductoDetalle } from './tarifas';

/* ───────────────────────── Movimientos de stock ───────────────────────── */

export const TIPOS_MOVIMIENTO_STOCK = ['inicial', 'compra', 'venta', 'anulacion', 'ajuste', 'consumo'] as const;
export type TipoMovimientoStock = (typeof TIPOS_MOVIMIENTO_STOCK)[number];
export const TIPO_MOVIMIENTO_ETIQUETA: Record<TipoMovimientoStock, string> = {
  inicial: 'Stock inicial',
  compra: 'Compra',
  venta: 'Venta en la caja',
  anulacion: 'Venta anulada',
  ajuste: 'Ajuste',
  consumo: 'Usado en un reclamo',
};

export interface MovimientoStock {
  id: number;
  /** Fecha y hora (ISO). */
  fecha: string;
  tipo: TipoMovimientoStock;
  /** Positiva entra, negativa sale. */
  cantidad: number;
  stockDespues: number;
  referencia: string;
  usuario: string | null;
}

/** Las unidades que se ofrecen; se puede escribir otra. «u» es por unidad. */
export const UNIDADES_SUGERIDAS = ['u', 'm', 'kg', 'l', 'm³', 'rollo', 'caja'] as const;

/** «450 m de Cable preensamblado» o «3 × Fusible NH 63 A». */
export function cantidadDe(cantidad: number, unidad: string, nombre: string): string {
  return unidad === 'u' ? `${cantidad} × ${nombre}` : `${cantidad} ${unidad} de ${nombre}`;
}

/* ───────────────────────── Proveedores ───────────────────────── */

export interface ProveedorDetalle {
  id: number;
  razonSocial: string;
  /** Solo los 11 números. */
  cuit: string;
  condicionIva: CondicionIva;
  telefono: string | null;
  email: string | null;
  direccion: string | null;
  activo: boolean;
}

const textoOpcional = (max: number) =>
  z
    .string()
    .trim()
    .max(max, 'Es demasiado largo')
    .nullish()
    .transform((v) => (v ? v : null));

export const proveedorSchema = z.object({
  razonSocial: z.string({ error: 'Escribí la razón social' }).trim().min(2, 'Escribí la razón social').max(120, 'Es demasiado largo'),
  cuit: z
    .string({ error: 'Escribí el CUIT' })
    .transform((v) => v.replace(/\D/g, ''))
    .refine(cuitValido, 'Ese CUIT no es válido: revisá los 11 números'),
  condicionIva: z.enum(CONDICIONES_IVA, { error: 'Elegí la condición frente al IVA' }),
  telefono: textoOpcional(40).refine((v) => v === null || /^[\d\s()+-]{6,}$/.test(v), 'Escribí el número con su característica'),
  email: textoOpcional(200).refine((v) => v === null || z.email().safeParse(v).success, 'Ese email no parece completo'),
  direccion: textoOpcional(200),
});
export type ProveedorInput = z.input<typeof proveedorSchema>;

export const proveedorCambioSchema = proveedorSchema.extend({ activo: z.boolean() });
export type ProveedorCambioInput = z.input<typeof proveedorCambioSchema>;

/* ───────────────────────── Compras ───────────────────────── */

export const MAX_RENGLONES_COMPRA = 50;

export interface RenglonCompra {
  productoId: number;
  producto: string;
  unidad: string;
  cantidad: number;
  costoUnitario: string;
  importe: string;
}

export interface CompraDetalle {
  id: number;
  fecha: string;
  proveedor: { id: number; razonSocial: string };
  comprobante: string;
  neto: string;
  iva: string;
  total: string;
  nota: string | null;
  renglones: RenglonCompra[];
  registradaPor: string | null;
}

const cantidadSchema = z.int({ error: 'Escribí un número entero' }).min(1, 'Tiene que ser al menos 1').max(1_000_000, 'Es demasiado');

export const compraSchema = z.object({
  proveedorId: z.int({ error: 'Elegí el proveedor' }).positive('Elegí el proveedor'),
  comprobante: z.string({ error: 'Escribí el comprobante' }).trim().min(3, 'Escribí el comprobante (por ejemplo, «Factura A 0003-00012345»)').max(60, 'Es demasiado largo'),
  /** Por defecto, hoy. No puede ser posterior a hoy (lo controla la API). */
  fecha: fechaSchema.optional(),
  /** IVA de la factura del proveedor (crédito fiscal). Los costos van sin IVA. */
  iva: decimalSchema(2, 'Escribí el IVA o dejalo en 0').default('0'),
  nota: textoOpcional(200),
  renglones: z
    .array(
      z.object({
        productoId: z.int({ error: 'Elegí el producto' }).positive('Elegí el producto'),
        cantidad: cantidadSchema,
        costoUnitario: decimalSchema(2, 'Escribí el costo sin IVA'),
      }),
      { error: 'Cargá al menos un renglón' },
    )
    .min(1, 'Cargá al menos un renglón')
    .max(MAX_RENGLONES_COMPRA, `Hasta ${MAX_RENGLONES_COMPRA} renglones por compra`),
});
export type CompraInput = z.input<typeof compraSchema>;

/* ───────────────────────── Materiales en un reclamo ───────────────────────── */

export const materialesReclamoSchema = z.object({
  items: z
    .array(z.object({ productoId: z.int({ error: 'Elegí el material' }).positive('Elegí el material'), cantidad: cantidadSchema }), { error: 'Elegí al menos un material' })
    .min(1, 'Elegí al menos un material')
    .max(20, 'Hasta 20 materiales por vez'),
  nota: textoOpcional(200),
});
export type MaterialesReclamoInput = z.input<typeof materialesReclamoSchema>;

/* ───────────────────────── Pantalla ───────────────────────── */

/** Todo lo que muestra la página Depósito. */
export interface Deposito {
  productos: ProductoDetalle[];
  proveedores: ProveedorDetalle[];
  /** Las últimas, la más nueva primero. */
  compras: CompraDetalle[];
  bajoMinimo: number;
}
