// Banco ortopédico: elementos que la cooperativa presta a sus socios. No se factura.
import { z } from 'zod';

export interface PrestamoDetalle {
  id: number;
  socio: { id: number; numero: number; nombre: string };
  desde: string;
  hastaPrevisto: string | null;
  devueltoEl: string | null;
  nota: string | null;
  /** Sigue prestado y ya pasó la fecha prevista de devolución. */
  vencido: boolean;
}

export interface ElementoPrestamo {
  id: number;
  nombre: string;
  /** Código de inventario (en mayúsculas). */
  codigo: string;
  /** Fuera de uso: no se presta. */
  activo: boolean;
  /** El préstamo en curso, si está prestado. */
  prestamo: PrestamoDetalle | null;
  /** Los últimos préstamos ya devueltos, del más nuevo al más viejo. */
  historial: PrestamoDetalle[];
}

export interface BancoOrtopedico {
  elementos: ElementoPrestamo[];
  /** Préstamos pasados de la fecha prevista. */
  vencidos: number;
}

const nombre = z.string({ error: 'Escribí qué es' }).trim().min(3, 'Escribí qué es').max(80, 'Es demasiado largo');
const codigo = z
  .string({ error: 'Escribí el código de inventario' })
  .trim()
  .min(1, 'Escribí el código de inventario')
  .max(20, 'Es demasiado largo')
  .transform((v) => v.toUpperCase());
const fecha = z.iso.date('Elegí la fecha');
const nota = z
  .string()
  .trim()
  .max(200, 'Es demasiado largo')
  .nullish()
  .transform((v) => (v ? v : null));

export const elementoNuevoSchema = z.object({ nombre, codigo });
export type ElementoNuevoInput = z.input<typeof elementoNuevoSchema>;
export const elementoCambioSchema = z.object({ nombre, codigo, activo: z.boolean() });
export type ElementoCambioInput = z.input<typeof elementoCambioSchema>;

/** Prestar: a qué socio, desde cuándo (hoy, si no se dice) y hasta cuándo se piensa usar. */
export const prestarSchema = z.object({
  socioId: z.int({ error: 'Elegí el socio' }).positive('Elegí el socio'),
  desde: fecha.optional(),
  hastaPrevisto: fecha.nullish().transform((v) => v ?? null),
  nota,
});
export type PrestarInput = z.input<typeof prestarSchema>;

export const devolverSchema = z.object({ devueltoEl: fecha.optional(), nota });
export type DevolverInput = z.input<typeof devolverSchema>;
