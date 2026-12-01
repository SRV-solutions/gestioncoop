// Zonas y rutas desde la pantalla del padrón: altas, cambios y bajas, sin dejar conexiones colgadas.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { RutaEnZona, SocioDetalle, ZonaDetalle, ZonasYRutas } from '../src/shared';
import { sequelize } from '../src/db';
import { runInCooperativa } from '../src/lib/context';
import { Auditoria } from '../src/models';
import { createUser, loginAs, resetWorld } from './helpers';

const api = '/api/v1/padron';
type Agente = Awaited<ReturnType<typeof loginAs>>;
let w: Awaited<ReturnType<typeof resetWorld>>;
let oficina: Agente;
let centro: ZonaDetalle;
let ruta: RutaEnZona;
let socio: SocioDetalle;
let conexionId: number;

const listado = async (agente: Agente = oficina): Promise<ZonasYRutas> => (await agente.get(`${api}/zonas`)).body.data;
const camposConError = async (pedido: Promise<{ status: number; body: { error: { fields?: Record<string, string> } } }>) => {
  const res = await pedido;
  expect(res.status).toBe(400);
  return res.body.error.fields ?? {};
};

beforeAll(async () => {
  w = await resetWorld();
  await createUser({ cooperativaId: w.a.id, email: 'facturacion@a.test', roles: ['facturacion'] });
  oficina = await loginAs('facturacion@a.test');
  socio = (await oficina.post(`${api}/socios`).send({ nombre: 'Benítez, Rosa', tipoDoc: 'DNI', nroDoc: '30123456', condicionIva: 'consumidor_final' })).body.data;
});
afterAll(() => sequelize.close());

describe('zonas', () => {
  it('se crean con su nombre y si son urbanas o rurales; el nombre no se repite', async () => {
    const res = await oficina.post(`${api}/zonas`).send({ nombre: ' Centro ', tipo: 'urbana' });
    expect(res.status).toBe(201);
    centro = res.body.data;
    expect(centro).toMatchObject({ nombre: 'Centro', tipo: 'urbana', conexiones: 0, rutas: [] });
    expect(await camposConError(oficina.post(`${api}/zonas`).send({ nombre: 'CENTRO', tipo: 'rural' }))).toEqual({ nombre: 'Ya hay una zona con ese nombre' });
    expect(Object.keys(await camposConError(oficina.post(`${api}/zonas`).send({ nombre: 'Chacras', tipo: 'otra' })))).toEqual(['tipo']);
  });

  it('se renombran, y el cambio queda en la auditoría', async () => {
    const res = await oficina.put(`${api}/zonas/${centro.id}`).send({ nombre: 'Centro histórico', tipo: 'urbana' });
    expect(res.body.data).toMatchObject({ id: centro.id, nombre: 'Centro histórico' });
    const fila = await runInCooperativa(w.a.id, () => Auditoria.findOne({ where: { entidad: 'zona', accion: 'editar' } }));
    expect(fila).toMatchObject({ antesJson: { nombre: 'Centro' }, despuesJson: { nombre: 'Centro histórico' } });
  });
});

describe('rutas', () => {
  it('cada ruta es de una zona; dentro de la zona el nombre no se repite', async () => {
    const res = await oficina.post(`${api}/rutas`).send({ nombre: 'Ruta 1', zonaId: centro.id });
    expect(res.status).toBe(201);
    ruta = res.body.data;
    expect(ruta).toMatchObject({ nombre: 'Ruta 1', zonaId: centro.id, conexiones: 0, operario: null });
    expect(await camposConError(oficina.post(`${api}/rutas`).send({ nombre: 'ruta 1', zonaId: centro.id }))).toEqual({ nombre: 'Esa zona ya tiene una ruta con ese nombre' });
    expect(await camposConError(oficina.post(`${api}/rutas`).send({ nombre: 'Ruta 2', zonaId: 999999 }))).toEqual({ zonaId: 'Elegí una zona de la lista' });
  });

  it('el listado cuenta las conexiones de cada zona y de cada ruta', async () => {
    const res = await oficina.post(`${api}/socios/${socio.id}/conexiones`).send({ direccion: 'Belgrano 120', rutaId: ruta.id });
    expect(res.status).toBe(201);
    conexionId = res.body.data.id;
    const { zonas } = await listado();
    expect(zonas).toEqual([expect.objectContaining({ id: centro.id, conexiones: 1, rutas: [expect.objectContaining({ id: ruta.id, conexiones: 1 })] })]);
  });

  it('una ruta con conexiones no cambia de zona (quedarían en dos zonas a la vez)', async () => {
    const chacras: ZonaDetalle = (await oficina.post(`${api}/zonas`).send({ nombre: 'Chacras', tipo: 'rural' })).body.data;
    expect(await camposConError(oficina.put(`${api}/rutas/${ruta.id}`).send({ nombre: 'Ruta 1', zonaId: chacras.id }))).toEqual({
      zonaId: 'Tiene 1 conexión de Centro histórico: pasala a otra ruta antes de cambiarle la zona',
    });
    const res = await oficina.put(`${api}/rutas/${ruta.id}`).send({ nombre: 'Ruta 1 · Norte', zonaId: centro.id });
    expect(res.body.data).toMatchObject({ nombre: 'Ruta 1 · Norte' });
  });
});

describe('bajas', () => {
  it('no se borra una ruta con conexiones, ni una zona con rutas o conexiones', async () => {
    const r = await oficina.delete(`${api}/rutas/${ruta.id}`);
    expect(r.status).toBe(409);
    expect(r.body.error.message).toBe('La ruta tiene 1 conexión: pasala a otra ruta antes de borrarla');
    const z = await oficina.delete(`${api}/zonas/${centro.id}`);
    expect(z.status).toBe(409);
    expect(z.body.error.message).toBe('La zona tiene 1 ruta y 1 conexión: pasalas a otra zona antes de borrarla');
  });

  it('una zona con un corte programado tampoco se borra', async () => {
    const admin = await loginAs('admin@a.test');
    const vacia: ZonaDetalle = (await oficina.post(`${api}/zonas`).send({ nombre: 'Barrio Nuevo', tipo: 'urbana' })).body.data;
    const manana = new Date(Date.now() + 86_400_000);
    const corte = await admin.post('/api/v1/cortes').send({ zonaId: vacia.id, servicio: 'energia', desde: manana.toISOString(), hasta: new Date(manana.getTime() + 3_600_000).toISOString(), motivo: 'Cambio de transformador' });
    expect(corte.status).toBe(201);
    const z = await oficina.delete(`${api}/zonas/${vacia.id}`);
    expect(z.status).toBe(409);
    expect(z.body.error.message).toBe('La zona tiene cortes programados: no se puede borrar');
  });

  it('vacías, se borran y queda en la auditoría', async () => {
    expect((await oficina.put(`${api}/conexiones/${conexionId}`).send({ direccion: 'Belgrano 120', zonaId: null, rutaId: null })).status).toBe(200);
    expect((await oficina.delete(`${api}/rutas/${ruta.id}`)).status).toBe(200);
    expect((await oficina.delete(`${api}/zonas/${centro.id}`)).status).toBe(200);
    expect((await listado()).zonas.map((z) => z.nombre)).toEqual(['Barrio Nuevo', 'Chacras']);
    const fila = await runInCooperativa(w.a.id, () => Auditoria.findOne({ where: { entidad: 'zona', accion: 'borrar' } }));
    expect(fila).toMatchObject({ antesJson: { nombre: 'Centro histórico', tipo: 'urbana' } });
  });
});

describe('permisos', () => {
  it('administración y facturación las manejan; gerencia y caja no; otra cooperativa no las ve', async () => {
    const [chacras] = (await listado()).zonas.filter((z) => z.nombre === 'Chacras');
    expect((await (await loginAs('demo@a.test')).post(`${api}/zonas`).send({ nombre: 'X', tipo: 'urbana' })).status).toBe(403);
    expect((await (await loginAs('caja@a.test')).get(`${api}/zonas`)).status).toBe(403);
    const b = await loginAs('admin@b.test');
    expect((await listado(b)).zonas).toEqual([]);
    expect((await b.put(`${api}/zonas/${chacras!.id}`).send({ nombre: 'Mía', tipo: 'rural' })).status).toBe(404);
    expect((await b.delete(`${api}/zonas/${chacras!.id}`)).status).toBe(404);
  });
});
