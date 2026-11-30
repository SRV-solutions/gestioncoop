// Cuánto dura cada sesión y el bloqueo de pantalla del personal de oficina.
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { Rol } from '../src/shared';
import { sequelize } from '../src/db';
import { ACCESS_COOKIE, REFRESH_COOKIE, vigenciaDeSesion } from '../src/lib/session';
import { Sesion } from '../src/models';
import { app, createUser, loginAs, PASSWORD, request, resetWorld } from './helpers';

const MINUTO = 60_000;
const HORA = 60 * MINUTO;
const DIA = 24 * HORA;

let w: Awaited<ReturnType<typeof resetWorld>>;

beforeAll(async () => {
  w = await resetWorld();
  await createUser({ cooperativaId: w.a.id, email: 'operario@a.test', roles: ['operario'] });
});
afterAll(() => sequelize.close());

const cookiesOf = (res: { headers: Record<string, unknown> }) => (res.headers['set-cookie'] as string[] | undefined) ?? [];
const cookie = (res: { headers: Record<string, unknown> }, nombre: string) => cookiesOf(res).find((c) => c.startsWith(`${nombre}=`));
const par = (res: { headers: Record<string, unknown> }, nombre: string) => cookie(res, nombre)!.split(';')[0]!;
const maxAge = (res: { headers: Record<string, unknown> }) => Number(/Max-Age=(\d+)/.exec(cookie(res, REFRESH_COOKIE)!)![1]);

async function ingresar(email: string) {
  const res = await request(app).post('/api/v1/auth/login').send({ email, password: PASSWORD });
  expect(res.status).toBe(200);
  const sesion = (await Sesion.findOne({ where: { usuarioId: res.body.data.user.id }, order: [['creadoEl', 'DESC']] }))!;
  return { res, sesion, access: par(res, ACCESS_COOKIE), refresh: par(res, REFRESH_COOKIE) };
}
const renovar = (refresh: string) => request(app).post('/api/v1/auth/refresh').set('Cookie', refresh);
/** Mueve el ingreso de la sesión hacia atrás, como si hubiera pasado ese tiempo. */
const ingresoHace = (sesion: Sesion, ms: number) =>
  sequelize.query('UPDATE sesiones SET creado_el = :cuando WHERE id = :id', { replacements: { cuando: new Date(Date.now() - ms), id: sesion.id } });
const cerca = (fecha: Date, esperado: number) => expect(Math.abs(fecha.getTime() - esperado)).toBeLessThan(10_000);

describe('cuánto dura la sesión', () => {
  it('el socio, 90 días; el operario, 30; el personal de oficina, 2 horas sin uso y 12 como máximo', () => {
    expect(vigenciaDeSesion(['socio'])).toEqual({ inactividadMs: 90 * DIA, maximoMs: null, bloqueoMinutos: null });
    expect(vigenciaDeSesion(['operario'])).toEqual({ inactividadMs: 30 * DIA, maximoMs: null, bloqueoMinutos: null });
    for (const rol of ['cajero', 'facturacion', 'admin', 'gerencia', 'superadmin'] as Rol[]) {
      expect(vigenciaDeSesion([rol])).toEqual({ inactividadMs: 2 * HORA, maximoMs: 12 * HORA, bloqueoMinutos: 15 });
    }
    // Con un rol de oficina manda la regla más estricta.
    expect(vigenciaDeSesion(['operario', 'cajero']).inactividadMs).toBe(2 * HORA);
  });

  it('la caja recibe una sesión de 2 horas, y cada uso vuelve a contar las 2 horas', async () => {
    const { res, sesion, refresh } = await ingresar('caja@a.test');
    expect(maxAge(res)).toBe(2 * 3600);
    cerca(sesion.expiraEl, Date.now() + 2 * HORA);
    // Pasó 1 h 50 sin uso: le quedan 10 minutos. Al usarla vuelve a tener 2 horas.
    await sesion.update({ expiraEl: new Date(Date.now() + 10 * MINUTO) });
    expect((await renovar(refresh)).status).toBe(200);
    cerca((await sesion.reload()).expiraEl, Date.now() + 2 * HORA);
  });

  it('pasadas 2 horas sin uso, la sesión vence', async () => {
    const { sesion, refresh } = await ingresar('caja@a.test');
    await sesion.update({ expiraEl: new Date(Date.now() - 1000) });
    expect((await renovar(refresh)).status).toBe(401);
  });

  it('a las 12 horas del ingreso vence aunque se la siga usando', async () => {
    const { sesion, refresh } = await ingresar('admin@a.test');
    await ingresoHace(sesion, 11.5 * HORA);
    const res = await renovar(refresh);
    expect(res.status).toBe(200);
    // Le queda media hora, no dos.
    cerca((await sesion.reload()).expiraEl, Date.now() + 30 * MINUTO);
    expect(Math.abs(maxAge(res) - 30 * 60)).toBeLessThan(10);
  });

  it('el operario conserva sus 30 días', async () => {
    const { res, sesion } = await ingresar('operario@a.test');
    expect(maxAge(res)).toBe(30 * 86_400);
    cerca(sesion.expiraEl, Date.now() + 30 * DIA);
  });
});

describe('bloqueo de pantalla', () => {
  it('la pantalla sabe cuándo bloquearse: a los 15 minutos en la oficina, nunca en el operario', async () => {
    expect((await (await loginAs('caja@a.test')).get('/api/v1/auth/me')).body.data.sesion).toEqual({ bloqueoMinutos: 15, bloqueada: false });
    expect((await (await loginAs('operario@a.test')).get('/api/v1/auth/me')).body.data.sesion).toEqual({ bloqueoMinutos: null, bloqueada: false });
  });

  it('bloqueada, la sesión no se renueva; con la contraseña vuelve a andar', async () => {
    const { sesion, access, refresh } = await ingresar('caja@a.test');
    expect((await request(app).post('/api/v1/auth/bloquear').set('Cookie', refresh)).status).toBe(200);
    expect((await sesion.reload()).bloqueadaEl).not.toBeNull();

    // Aunque el token de acceso siga vivo unos minutos, la sesión figura bloqueada.
    expect((await request(app).get('/api/v1/auth/me').set('Cookie', access)).body.data.sesion.bloqueada).toBe(true);
    // No se renueva, pero tampoco se pierde: la cookie sigue para poder desbloquear.
    const renovacion = await renovar(refresh);
    expect(renovacion.status).toBe(401);
    expect(renovacion.body.error.code).toBe('sesion_bloqueada');
    expect(cookie(renovacion, REFRESH_COOKIE)).toBeUndefined();

    const mal = await request(app).post('/api/v1/auth/desbloquear').set('Cookie', refresh).send({ password: 'otra-clave' });
    expect(mal.status).toBe(400);
    expect(mal.body.error.fields.password).toMatch(/contraseña/);

    const bien = await request(app).post('/api/v1/auth/desbloquear').set('Cookie', refresh).send({ password: PASSWORD });
    expect(bien.status).toBe(200);
    expect(bien.body.data).toMatchObject({ user: { email: 'caja@a.test' }, sesion: { bloqueada: false } });
    expect(cookie(bien, ACCESS_COOKIE)).toBeDefined();
    expect((await sesion.reload()).bloqueadaEl).toBeNull();
    expect((await renovar(refresh)).status).toBe(200);
  });

  it('si la sesión venció mientras estaba bloqueada, hay que volver a ingresar', async () => {
    const { sesion, refresh } = await ingresar('caja@a.test');
    await request(app).post('/api/v1/auth/bloquear').set('Cookie', refresh);
    await sesion.update({ expiraEl: new Date(Date.now() - 1000) });
    const res = await request(app).post('/api/v1/auth/desbloquear').set('Cookie', refresh).send({ password: PASSWORD });
    expect(res.status).toBe(401);
    expect(res.body.error.code).toBe('sesion_vencida');
  });

  it('sin sesión no hay nada que bloquear ni desbloquear', async () => {
    expect((await request(app).post('/api/v1/auth/desbloquear').send({ password: PASSWORD })).status).toBe(401);
    expect((await request(app).post('/api/v1/auth/bloquear')).status).toBe(200);
  });
});
