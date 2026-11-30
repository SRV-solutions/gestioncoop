// Planes en cuotas que se cobran en la factura de un servicio: ventas a crédito (electrodomésticos,
// materiales), aporte de capital y otros cargos. Cada mes se cobra la cuota que le toca; la última
// ajusta el redondeo para que la suma dé exacto el total.
import { z } from 'zod';
import { normalizarNumero } from './format';

export const TIPOS_PLAN_CUOTAS = ['venta', 'capital', 'otro'] as const;
export type TipoPlanCuotas = (typeof TIPOS_PLAN_CUOTAS)[number];
export const TIPO_PLAN_CUOTAS_ETIQUETA: Record<TipoPlanCuotas, string> = {
  venta: 'Venta en cuotas',
  capital: 'Aporte de capital',
  otro: 'Otro cargo en cuotas',
};
/** Código del renglón en la factura y cuenta del asiento de ventas. */
export const CODIGO_CUOTA: Record<TipoPlanCuotas, string> = { venta: 'CUOTA_VENTA', capital: 'CUOTA_CAPITAL', otro: 'CUOTA_OTRO' };
export const CUENTA_DE_CUOTA: Record<string, string> = {
  CUOTA_VENTA: 'Ventas en cuotas',
  CUOTA_CAPITAL: 'Aporte de capital de los socios',
  CUOTA_OTRO: 'Otros cargos en cuotas',
};
export const MAX_CUOTAS = 60;

/** Un mes como número (año × 12 + mes), para contar meses sin fechas. */
export const indiceDeMes = (anio: number, mes: number) => anio * 12 + mes;
export const mesDeIndice = (indice: number) => {
  const anio = Math.floor((indice - 1) / 12);
  return { anio, mes: indice - anio * 12 };
};
/** «2026-11» */
export const textoDeMes = (indice: number) => {
  const { anio, mes } = mesDeIndice(indice);
  return `${anio}-${String(mes).padStart(2, '0')}`;
};

export interface PlanCuotas {
  importeTotal: string;
  cuotas: number;
  primerMes: number;
  /** Cancelado: último mes que cobra (el último ya facturado al cancelar). `null` = sigue. */
  ultimoMes: number | null;
}

/** La cuota que le toca a un mes, o `null` si ese mes no paga cuota. */
export function cuotaDelMes(plan: PlanCuotas, anio: number, mes: number): { numero: number; importe: string } | null {
  const indice = indiceDeMes(anio, mes);
  const numero = indice - plan.primerMes + 1;
  if (numero < 1 || numero > plan.cuotas) return null;
  if (plan.ultimoMes !== null && indice > plan.ultimoMes) return null;
  const total = Math.round(Number(plan.importeTotal) * 100);
  const comun = Math.round(total / plan.cuotas);
  const centavos = numero < plan.cuotas ? comun : total - comun * (plan.cuotas - 1);
  return { numero, importe: (centavos / 100).toFixed(2) };
}

export interface PlanCuotasDetalle {
  id: number;
  tipo: TipoPlanCuotas;
  descripcion: string;
  importeTotal: string;
  cuotas: number;
  /** «2026-11» */
  primerMes: string;
  canceladoEl: string | null;
  motivoCancelacion: string | null;
  /** La cuota del mes en curso, si le toca. */
  cuotaDelMes: { numero: number; importe: string } | null;
}

/** Importe escrito a mano: «100.000,50» o «100000.50». Mayor que cero; devuelve texto con dos decimales. */
const importePositivo = z.preprocess(
  (v) => {
    if (typeof v === 'number') return String(v);
    if (typeof v !== 'string') return v;
    return normalizarNumero(v);
  },
  z
    .string({ error: 'Escribí el importe' })
    .regex(/^\d{1,10}(\.\d{1,2})?$/, 'Escribí el importe')
    .refine((v) => Number(v) > 0, 'Tiene que ser mayor que cero')
    .transform((v) => Number(v).toFixed(2)),
);

export const planCuotasSchema = z.object({
  /** El servicio en cuya factura se cobran las cuotas. */
  servicioId: z.int({ error: 'Elegí en qué factura va' }).positive('Elegí en qué factura va'),
  tipo: z.enum(TIPOS_PLAN_CUOTAS, { error: 'Elegí qué es' }),
  descripcion: z.string({ error: 'Escribí qué se paga' }).trim().min(3, 'Escribí qué se paga').max(60, 'Es demasiado largo'),
  importeTotal: importePositivo,
  cuotas: z.int({ error: 'Escribí la cantidad de cuotas' }).min(1, 'Al menos una cuota').max(MAX_CUOTAS, `Hasta ${MAX_CUOTAS} cuotas`),
  /** Primer mes que se cobra, «2026-12». */
  primerMes: z.string({ error: 'Elegí el mes' }).regex(/^\d{4}-(0[1-9]|1[0-2])$/, 'Elegí el mes'),
});
export type PlanCuotasInput = z.input<typeof planCuotasSchema>;

export const cancelarPlanSchema = z.object({
  motivo: z.string({ error: 'Contá por qué se cancela' }).trim().min(5, 'Contá por qué se cancela').max(200, 'Es demasiado largo'),
});
