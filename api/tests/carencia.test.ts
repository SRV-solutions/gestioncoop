// Carencia de los servicios sociales: cada cooperativa dice cuántos meses espera cada servicio, y la ficha
// del socio muestra desde cuándo cubre al titular y a cada adherente.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { coberturaDesde, type SocioDetalle, type TarifasResumen } from '../src/shared';
import { sequelize } from '../src/db';
import { runInCooperativa } from '../src/lib/context';
import { hoy } from '../src/lib/tarifas';
import { Auditoria } from '../src/models';
import { createUser, loginAs, resetWorld } from './helpers';

type Agente = Awaited<ReturnType<typeof loginAs>>;
let w: Awaited<ReturnType<typeof resetWorld>>;
let admin: Agente;

beforeAll(async () => {
  w = await resetWorld();
  await createUser({ cooperativaId: w.a.id, email: 'facturacion@a.test', roles: ['facturacion'] });
  admin = await loginAs('admin@a.test');
});
afterAll(() => sequelize.close());

describe('coberturaDesde', () => {
  it('suma los meses de carencia a la fecha de alta', () => {
    expect(coberturaDesde('2026-01-15', 6)).toBe('2026-07-15');
    expect(coberturaDesde('2026-11-20', 3)).toBe('2027-02-20');
    expect(coberturaDesde('2026-03-10', 0)).toBe('2026-03-10');
  });

  it('si ese mes no tiene el día, cubre desde el último', () => {
    expect(coberturaDesde('2026-08-31', 6)).toBe('2027-02-28');
  });
});

describe('configuración', () => {
  it('administración carga los meses de cada servicio social y quedan en las tarifas', async () => {
    const res = await admin.put('/api/v1/tarifas/carencias').send({ carencias: { sepelio: 6, emergencias: 1 } });
    expect(res.status).toBe(200);
    const tarifas: TarifasResumen = (await admin.get('/api/v1/tarifas')).body.data;
    expect(tarifas.carencias).toEqual({ sepelio: 6, emergencias: 1 });
    const fila = await runInCooperativa(w.a.id, () => Auditoria.findOne({ where: { entidad: 'carencias' } }));
    expect(fila).toMatchObject({ accion: 'cambiar', antesJson: {}, despuesJson: { sepelio: 6, emergencias: 1 } });
  });

  it('hasta 24 meses y solo para los servicios por grupo familiar; solo administración', async () => {
    const mucho = await admin.put('/api/v1/tarifas/carencias').send({ carencias: { sepelio: 30 } });
    expect(mucho.status).toBe(400);
    expect(Object.keys(mucho.body.error.fields)).toEqual(['carencias.sepelio']);
    expect((await admin.put('/api/v1/tarifas/carencias').send({ carencias: { energia: 2 } })).status).toBe(400);
    expect((await (await loginAs('facturacion@a.test')).put('/api/v1/tarifas/carencias').send({ carencias: {} })).status).toBe(403);
  });
});

describe('la ficha del socio', () => {
  it('dice desde cuándo cubre cada servicio social al titular y a cada adherente', async () => {
    const oficina = await loginAs('facturacion@a.test');
    const socio: SocioDetalle = (await oficina.post('/api/v1/padron/socios').send({ nombre: 'Benítez, Rosa', tipoDoc: 'DNI', nroDoc: '30123456', condicionIva: 'consumidor_final' })).body.data;
    const conexion = (await oficina.post(`/api/v1/padron/socios/${socio.id}/conexiones`).send({ direccion: 'Belgrano 120' })).body.data;
    expect((await oficina.post(`/api/v1/padron/conexiones/${conexion.id}/servicios`).send({ servicio: 'sepelio', fechaAlta: '2026-01-10' })).status).toBe(201);
    expect((await oficina.post(`/api/v1/padron/conexiones/${conexion.id}/servicios`).send({ servicio: 'nichos', fechaAlta: '2026-01-10' })).status).toBe(201);
    // Un adherente anterior al servicio espera desde el alta del servicio; uno nuevo, desde el suyo.
    await oficina.post(`/api/v1/padron/socios/${socio.id}/adherentes`).send({ nombre: 'Benítez, Juan', nroDoc: '40111222', parentesco: 'Hijo', altaEl: '2025-05-01' });
    const ficha: SocioDetalle = (await oficina.post(`/api/v1/padron/socios/${socio.id}/adherentes`).send({ nombre: 'López, Ana', nroDoc: '41222333', parentesco: 'Nuera' })).body.data;
    const [juan, ana] = ficha.beneficiarios;

    expect(ficha.coberturas).toEqual([
      { servicio: 'sepelio', carenciaMeses: 6, titularDesde: '2026-07-10', adherentes: [{ id: juan!.id, desde: '2026-07-10' }, { id: ana!.id, desde: coberturaDesde(hoy(), 6) }] },
      // Sin carencia cargada, cubre desde el alta.
      { servicio: 'nichos', carenciaMeses: 0, titularDesde: '2026-01-10', adherentes: [{ id: juan!.id, desde: '2026-01-10' }, { id: ana!.id, desde: hoy() }] },
    ]);
  });
});
