// Carencia de los servicios sociales (sepelio, ambulancia, banco de sangre, nichos): los meses que pasan
// desde que alguien se adhiere hasta que el servicio lo cubre. La paga desde el alta; la cobertura espera.
import { z } from 'zod';
import { SERVICIOS_POR_ADHERENTES, type ServicioConexion } from './servicios';

export const CARENCIA_MAXIMA_MESES = 24;

/** Meses de carencia de cada servicio social de la cooperativa. Si falta, no tiene carencia. */
export type Carencias = Partial<Record<ServicioConexion, number>>;

export const carenciasSchema = z.object({
  carencias: z.partialRecord(
    z.enum(SERVICIOS_POR_ADHERENTES),
    z
      .int({ error: 'Escribí los meses (un número entero)' })
      .min(0, 'No puede ser negativo')
      .max(CARENCIA_MAXIMA_MESES, `Hasta ${CARENCIA_MAXIMA_MESES} meses`),
  ),
});
export type CarenciasInput = z.input<typeof carenciasSchema>;

const dos = (n: number) => String(n).padStart(2, '0');

/** Desde qué día cubre una adhesión que empezó en `inicio` (AAAA-MM-DD), con `meses` de carencia. */
export function coberturaDesde(inicio: string, meses: number): string {
  if (!meses) return inicio;
  const [anio, mes, dia] = inicio.split('-').map(Number) as [number, number, number];
  const total = anio * 12 + (mes - 1) + meses;
  const a = Math.floor(total / 12);
  const m = (total % 12) + 1;
  // El 31 de agosto + 6 meses es el 28 de febrero: el último día que tenga ese mes.
  const ultimo = new Date(Date.UTC(a, m, 0)).getUTCDate();
  return `${a}-${dos(m)}-${dos(Math.min(dia, ultimo))}`;
}

/** Un servicio social del socio, con desde cuándo cubre a cada uno. */
export interface CoberturaSocial {
  servicio: ServicioConexion;
  carenciaMeses: number;
  /** Desde cuándo cubre al titular: el alta del servicio más la carencia. */
  titularDesde: string;
  /** Los adherentes que siguen adheridos: desde su alta (o la del servicio, si es posterior) más la carencia. */
  adherentes: { id: number; desde: string }[];
}
