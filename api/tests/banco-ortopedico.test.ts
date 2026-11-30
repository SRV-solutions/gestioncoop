// Banco ortopédico: elementos que la cooperativa presta a sus socios (camas, sillas de ruedas, muletas).
// No se factura: es el registro de qué tiene cada uno y desde cuándo.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { BancoOrtopedico, ElementoPrestamo } from '../src/shared';
import { sequelize } from '../src/db';
import { runInCooperativa } from '../src/lib/context';
import { hoy } from '../src/lib/tarifas';
import { Auditoria, Socio } from '../src/models';
import { sumarDias } from '../src/motor';
import { callesInventadas } from '../src/seed/calles-inventadas';
import { cargarPadron } from '../src/seed/cargar-padron';
import { generarPadron } from '../src/seed/generar-padron';
import { loginAs, resetWorld } from './helpers';

const api = '/api/v1/banco-ortopedico';
const HOY = hoy();
let w: Awaited<ReturnType<typeof resetWorld>>;
let caja: Awaited<ReturnType<typeof loginAs>>;
let socioId: number;
let cama: ElementoPrestamo;

const estado = async (): Promise<BancoOrtopedico> => (await caja.get(api)).body.data;
const ultimaAuditoria = (accion: string) => runInCooperativa(w.a.id, () => Auditoria.findOne({ where: { accion }, order: [['id', 'DESC']] }));

beforeAll(async () => {
  w = await resetWorld();
  await cargarPadron(generarPadron(callesInventadas(), { hogares: 10, semilla: 3 }), { cooperativaId: w.a.id, planes: [] });
  socioId = (await runInCooperativa(w.a.id, () => Socio.findOne({ where: { estado: 'activo' }, order: [['numero', 'ASC']] })))!.id;
  caja = await loginAs('caja@a.test');
});
afterAll(() => sequelize.close());

describe('banco ortopédico', () => {
  it('se cargan los elementos con un código de inventario que no se repite', async () => {
    const res = await caja.post(`${api}/elementos`).send({ nombre: 'Cama ortopédica', codigo: ' bo-001 ' });
    expect(res.status).toBe(201);
    cama = res.body.data;
    expect(cama).toMatchObject({ nombre: 'Cama ortopédica', codigo: 'BO-001', activo: true, prestamo: null });
    expect((await caja.post(`${api}/elementos`).send({ nombre: 'Silla de ruedas', codigo: 'BO-002' })).status).toBe(201);
    const repetido = await caja.post(`${api}/elementos`).send({ nombre: 'Otra cama', codigo: 'bo-001' });
    expect(repetido.status).toBe(400);
    expect(repetido.body.error.fields.codigo).toMatch(/ya/i);
    expect((await estado()).elementos.map((e) => e.codigo)).toEqual(['BO-001', 'BO-002']);
  });

  it('se presta a un socio y queda registrado quién lo tiene y hasta cuándo', async () => {
    const hasta = sumarDias(HOY, 30);
    const res = await caja.post(`${api}/elementos/${cama.id}/prestar`).send({ socioId, hastaPrevisto: hasta, nota: 'Después de la operación de cadera' });
    expect(res.status).toBe(200);
    expect((res.body.data as ElementoPrestamo).prestamo).toMatchObject({ socio: { id: socioId }, desde: HOY, hastaPrevisto: hasta, nota: 'Después de la operación de cadera', vencido: false });
    expect(await ultimaAuditoria('prestar_elemento')).toMatchObject({ entidad: 'elemento_prestamo', entidadId: String(cama.id) });
    // Prestado, no se presta de nuevo.
    expect((await caja.post(`${api}/elementos/${cama.id}/prestar`).send({ socioId })).status).toBe(409);
  });

  it('un préstamo pasado de fecha figura como vencido', async () => {
    const silla = (await estado()).elementos.find((e) => e.codigo === 'BO-002')!;
    await caja.post(`${api}/elementos/${silla.id}/prestar`).send({ socioId, desde: sumarDias(HOY, -40), hastaPrevisto: sumarDias(HOY, -10) });
    const b = await estado();
    expect(b.elementos.find((e) => e.id === silla.id)!.prestamo!.vencido).toBe(true);
    expect(b.vencidos).toBe(1);
  });

  it('se devuelve y queda disponible; el préstamo queda en el historial del elemento', async () => {
    const res = await caja.post(`${api}/elementos/${cama.id}/devolver`).send({ nota: 'Vuelve en buen estado' });
    expect(res.status).toBe(200);
    expect((res.body.data as ElementoPrestamo).prestamo).toBeNull();
    expect((res.body.data as ElementoPrestamo).historial).toEqual([expect.objectContaining({ socio: expect.objectContaining({ id: socioId }), desde: HOY, devueltoEl: HOY })]);
    expect((await caja.post(`${api}/elementos/${cama.id}/devolver`).send({})).status).toBe(409);
  });

  it('un elemento fuera de uso no se presta', async () => {
    expect((await caja.put(`${api}/elementos/${cama.id}`).send({ nombre: 'Cama ortopédica', codigo: 'BO-001', activo: false })).status).toBe(200);
    expect((await caja.post(`${api}/elementos/${cama.id}/prestar`).send({ socioId })).status).toBe(409);
  });

  it('valida el préstamo: socio de la cooperativa y fechas en orden', async () => {
    const silla = (await estado()).elementos.find((e) => e.codigo === 'BO-002')!;
    await caja.post(`${api}/elementos/${silla.id}/devolver`).send({});
    const prestar = (cuerpo: Record<string, unknown>) => caja.post(`${api}/elementos/${silla.id}/prestar`).send(cuerpo);
    expect(Object.keys((await prestar({ socioId: 999999 })).body.error.fields)).toEqual(['socioId']);
    expect(Object.keys((await prestar({ socioId, desde: HOY, hastaPrevisto: sumarDias(HOY, -1) })).body.error.fields)).toEqual(['hastaPrevisto']);
  });

  it('lo usan caja, facturación y administración; no los operarios ni otra cooperativa', async () => {
    expect((await (await loginAs('admin@a.test')).get(api)).status).toBe(200);
    expect((await (await loginAs('socio@b.test')).get(api)).status).toBe(403);
    expect((await (await loginAs('admin@b.test')).get(api)).body.data.elementos).toEqual([]);
    expect((await (await loginAs('admin@b.test')).post(`${api}/elementos/${cama.id}/prestar`).send({ socioId })).status).toBe(404);
  });
});
