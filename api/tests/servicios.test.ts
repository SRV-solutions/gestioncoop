// El catálogo de servicios: cada servicio se define una sola vez, con su forma de cobro, y de ahí
// salen todas las listas que usa el resto del sistema.
import { describe, expect, it } from 'vitest';
import {
  SERVICIO_ETIQUETA,
  SERVICIO_RECLAMO_ETIQUETA,
  SERVICIOS,
  SERVICIOS_CON_CUADRO,
  SERVICIOS_CONEXION,
  SERVICIOS_CORTE,
  SERVICIOS_MEDIDOS,
  SERVICIOS_POR_PLAN,
  SERVICIOS_RECLAMO,
  UNIDAD_SERVICIO,
  formaDeCobro,
} from '../src/shared';

describe('catálogo de servicios', () => {
  it('cada servicio tiene una forma de cobro', () => {
    expect(formaDeCobro('energia')).toBe('medidor');
    expect(formaDeCobro('agua')).toBe('medidor');
    expect(formaDeCobro('sepelio')).toBe('adherentes');
    expect(formaDeCobro('internet')).toBe('plan');
    expect(formaDeCobro('tv')).toBe('plan');
    expect(formaDeCobro('gas')).toBe('mostrador');
  });

  it('lo que se vende por mostrador no se asocia a una conexión', () => {
    expect(SERVICIOS_CONEXION).not.toContain('gas');
    expect(SERVICIOS.filter((s) => formaDeCobro(s) !== 'mostrador')).toEqual([...SERVICIOS_CONEXION]);
  });

  it('los servicios históricos conservan su lugar: el mapa guarda el estado de cada uno por posición', () => {
    expect(SERVICIOS_CONEXION.slice(0, 5)).toEqual(['energia', 'agua', 'internet', 'tv', 'sepelio']);
  });

  it('con medidor se cobran energía y agua', () => {
    expect([...SERVICIOS_MEDIDOS]).toEqual(['energia', 'agua']);
  });

  it('llevan cuadro tarifario los que tienen medidor y los que se cobran por adherentes', () => {
    expect([...SERVICIOS_CON_CUADRO]).toEqual(SERVICIOS_CONEXION.filter((s) => ['medidor', 'adherentes'].includes(formaDeCobro(s))));
    expect(SERVICIOS_CON_CUADRO).toContain('sepelio');
  });

  it('por plan se cobran los servicios de conexión que no llevan cuadro', () => {
    expect([...SERVICIOS_POR_PLAN]).toEqual(SERVICIOS_CONEXION.filter((s) => !(SERVICIOS_CON_CUADRO as readonly string[]).includes(s)));
    expect(SERVICIOS_POR_PLAN).toEqual(expect.arrayContaining(['internet', 'tv']));
  });

  it('los servicios de red (con medidor o por plan) admiten cortes programados', () => {
    expect([...SERVICIOS_CORTE]).toEqual(SERVICIOS_CONEXION.filter((s) => formaDeCobro(s) !== 'adherentes'));
  });

  it('se reclama por un servicio de red o por algo administrativo, con el nombre que usa la gente', () => {
    expect([...SERVICIOS_RECLAMO]).toEqual([...SERVICIOS_CORTE, 'administrativo']);
    expect(SERVICIO_RECLAMO_ETIQUETA).toMatchObject({ energia: 'Luz', agua: 'Agua', internet: 'Internet', tv: 'TV', administrativo: 'Factura o pagos' });
  });

  it('cloacas y telefonía fija se cobran con un plan y son servicios de red', () => {
    expect(formaDeCobro('cloacas')).toBe('plan');
    expect(formaDeCobro('telefonia')).toBe('plan');
    expect(SERVICIOS_CONEXION.slice(5, 7)).toEqual(['cloacas', 'telefonia']);
    expect(SERVICIOS_CORTE).toEqual(expect.arrayContaining(['cloacas', 'telefonia']));
    expect(SERVICIO_ETIQUETA).toMatchObject({ cloacas: 'Cloacas', telefonia: 'Telefonía fija' });
    expect(SERVICIO_RECLAMO_ETIQUETA).toMatchObject({ cloacas: 'Cloacas', telefonia: 'Teléfono' });
  });

  it('los servicios sociales se cobran por grupo familiar, como el sepelio, y no son de red', () => {
    const SOCIALES = ['emergencias', 'banco_sangre', 'nichos'] as const;
    for (const s of SOCIALES) expect(formaDeCobro(s)).toBe('adherentes');
    expect(SERVICIOS_CONEXION.slice(7)).toEqual([...SOCIALES]);
    expect(SERVICIOS_CON_CUADRO).toEqual(expect.arrayContaining([...SOCIALES]));
    expect(SERVICIOS_CORTE).not.toEqual(expect.arrayContaining(['emergencias']));
    expect(SERVICIO_ETIQUETA).toMatchObject({ emergencias: 'Ambulancia y enfermería', banco_sangre: 'Banco de sangre', nichos: 'Nichos y cementerio' });
    // El nombre entra en la columna de la base (12 letras).
    for (const s of SERVICIOS) expect(s.length).toBeLessThanOrEqual(12);
  });

  it('cada servicio con cuadro dice en qué se mide', () => {
    expect(UNIDAD_SERVICIO).toMatchObject({ energia: 'kWh', agua: 'm³', sepelio: 'adherentes' });
    expect(Object.keys(UNIDAD_SERVICIO)).toEqual([...SERVICIOS_CON_CUADRO]);
  });

  it('todos tienen un nombre para mostrar', () => {
    for (const servicio of SERVICIOS) expect(SERVICIO_ETIQUETA[servicio]).toBeTruthy();
    expect(SERVICIO_ETIQUETA.energia).toBe('Energía eléctrica');
  });
});
