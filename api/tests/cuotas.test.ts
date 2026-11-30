// Planes en cuotas que se cobran en la factura de un servicio (ventas a crédito, aporte de capital).
import { describe, expect, it } from 'vitest';
import { cuotaDelMes, indiceDeMes, planCuotasSchema, type PlanCuotas } from '../src/shared';

const HELADERA: PlanCuotas = { importeTotal: '100000.00', cuotas: 3, primerMes: indiceDeMes(2026, 11), ultimoMes: null };

describe('la cuota de cada mes', () => {
  it('reparte el total en cuotas iguales y la última ajusta el redondeo', () => {
    expect(cuotaDelMes(HELADERA, 2026, 11)).toEqual({ numero: 1, importe: '33333.33' });
    expect(cuotaDelMes(HELADERA, 2026, 12)).toEqual({ numero: 2, importe: '33333.33' });
    expect(cuotaDelMes(HELADERA, 2027, 1)).toEqual({ numero: 3, importe: '33333.34' });
  });

  it('antes del primer mes y después de la última cuota, no hay cuota', () => {
    expect(cuotaDelMes(HELADERA, 2026, 10)).toBeNull();
    expect(cuotaDelMes(HELADERA, 2027, 2)).toBeNull();
  });

  it('cancelado, no cobra los meses que siguen al último facturado', () => {
    const cancelado = { ...HELADERA, ultimoMes: indiceDeMes(2026, 11) };
    expect(cuotaDelMes(cancelado, 2026, 11)).toEqual({ numero: 1, importe: '33333.33' });
    expect(cuotaDelMes(cancelado, 2026, 12)).toBeNull();
  });

  it('en una sola cuota va el total', () => {
    expect(cuotaDelMes({ ...HELADERA, cuotas: 1 }, 2026, 11)).toEqual({ numero: 1, importe: '100000.00' });
  });
});

describe('datos de un plan', () => {
  const valido = { servicioId: 1, tipo: 'venta', descripcion: 'Heladera Gafa', importeTotal: '100.000,50', cuotas: 12, primerMes: '2026-12' };

  it('acepta el importe con coma y normaliza', () => {
    expect(planCuotasSchema.parse(valido)).toMatchObject({ importeTotal: '100000.50', cuotas: 12, primerMes: '2026-12' });
  });

  it('pide entre 1 y 60 cuotas, un importe mayor que cero, una descripción y el mes', () => {
    const errores = (cambios: Record<string, unknown>) => Object.keys(planCuotasSchema.safeParse({ ...valido, ...cambios }).error?.flatten().fieldErrors ?? {});
    expect(errores({ cuotas: 0 })).toEqual(['cuotas']);
    expect(errores({ cuotas: 61 })).toEqual(['cuotas']);
    expect(errores({ importeTotal: '0' })).toEqual(['importeTotal']);
    expect(errores({ descripcion: ' ' })).toEqual(['descripcion']);
    expect(errores({ primerMes: '2026-13' })).toEqual(['primerMes']);
    expect(errores({ tipo: 'regalo' })).toEqual(['tipo']);
  });
});
