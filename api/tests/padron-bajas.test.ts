// Fase 0: cambios de un servicio (plan, categoría, estado), cambio de medidor y baja, y cómo se
// factura el mes en que pasan.
import { randomUUID } from 'node:crypto';
import { QueryTypes } from 'sequelize';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { ComprobanteDetalle, ConexionFicha, SocioDetalle } from '../src/shared';
import { sequelize } from '../src/db';
import { runInCooperativa } from '../src/lib/context';
import { esperarProcesos } from '../src/lib/facturacion';
import { sellarPendientes } from '../src/lib/integridad';
import { hoy } from '../src/lib/tarifas';
import { Auditoria, Plan } from '../src/models';
import { diasEntre } from '../src/motor/fechas';
import { callesInventadas } from '../src/seed/calles-inventadas';
import { cargarFacturas } from '../src/seed/cargar-facturas';
import { cargarLecturas } from '../src/seed/cargar-lecturas';
import { cargarPadron } from '../src/seed/cargar-padron';
import { cargarTarifas } from '../src/seed/cargar-tarifas';
import { generarPadron, PLANES } from '../src/seed/generar-padron';
import { TARIFAS_ARROYO_DEL_MONTE } from '../src/seed/tarifas';
import { createUser, loginAs, resetWorld } from './helpers';

const api = '/api/v1/padron';
const HOY = hoy();
const [ANIO, MES] = HOY.split('-').map(Number) as [number, number];
const PRIMERO = `${HOY.slice(0, 8)}01`;
const PLANES_PRUEBA = [
  { servicio: 'internet' as const, nombre: PLANES.internet50, precio: '20000.00' },
  { servicio: 'internet' as const, nombre: PLANES.internet100, precio: '30000.00' },
  { servicio: 'tv' as const, nombre: PLANES.tv, precio: '15000.00' },
];

let w: Awaited<ReturnType<typeof resetWorld>>;
type Agente = Awaited<ReturnType<typeof loginAs>>;
let oficina: Agente;
let admin: Agente;

const sql = <T extends object>(texto: string, replacements: Record<string, unknown> = {}) =>
  sequelize.query<T>(texto, { replacements: { a: w.a.id, anio: ANIO, mes: MES, ...replacements }, type: QueryTypes.SELECT });
const ultimaAuditoria = (accion: string) => runInCooperativa(w.a.id, () => Auditoria.findOne({ where: { accion }, order: [['id', 'DESC']] }));
const camposConError = async (pedido: Promise<{ status: number; body: { error: { fields?: Record<string, string> } } }>) => {
  const res = await pedido;
  expect(res.status).toBe(400);
  return Object.keys(res.body.error.fields ?? {}).sort();
};

interface MedidorSinLeer {
  servicio_id: number;
  conexion_id: number;
  medidor_id: number;
  numero: string;
  factor: string;
  ultima: string;
}
/** Medidores de luz colocados que todavía no se leyeron este mes y tienen una lectura anterior. */
const medidoresSinLeer = () =>
  sql<MedidorSinLeer>(
    `SELECT sc.id AS servicio_id, sc.conexion_id, m.id AS medidor_id, m.numero, m.factor_mult AS factor, ult.valor AS ultima
     FROM medidores m JOIN servicios_conexion sc ON sc.id = m.servicio_conexion_id AND sc.servicio = 'energia' AND sc.estado = 'activo'
     JOIN LATERAL (SELECT a.valor FROM lecturas a JOIN periodos pa ON pa.id = a.periodo_id WHERE a.medidor_id = m.id AND a.valor IS NOT NULL ORDER BY pa.anio DESC, pa.mes DESC LIMIT 1) ult ON true
     WHERE m.cooperativa_id = :a AND m.retirado_el IS NULL AND NOT EXISTS (
       SELECT 1 FROM lecturas l JOIN periodos p ON p.id = l.periodo_id WHERE l.medidor_id = m.id AND p.anio = :anio AND p.mes = :mes)
     ORDER BY m.id`,
  );
/** El servicio de una conexión. */
const servicioDe = async (conexion: number, servicio: string) =>
  (await sql<{ id: number }>(`SELECT id FROM servicios_conexion WHERE conexion_id = :c AND servicio = :s`, { c: conexion, s: servicio }))[0]?.id;
/** La pre-factura de este mes de un servicio. */
async function prefacturaDe(servicioId: number): Promise<ComprobanteDetalle> {
  const [fila] = await sql<{ id: number }>(`SELECT id FROM comprobantes WHERE cooperativa_id = :a AND servicio_conexion_id = :s AND anio = :anio AND mes = :mes`, { s: servicioId });
  expect(fila).toBeDefined();
  return (await oficina.get(`/api/v1/facturacion/comprobantes/${fila!.id}`)).body.data;
}
/** "1" si cubre el período entero; si no, la fracción con 4 decimales (como la imprime el motor). */
const fraccionDelMes = (desde: string, hasta: string) => {
  const dias = diasEntre(desde, hasta);
  const total = diasEntre(PRIMERO, `${HOY.slice(0, 8)}${new Date(Date.UTC(ANIO, MES, 0)).getUTCDate()}`);
  return dias === total ? '1' : (dias / total).toFixed(4).replace(/0+$/, '');
};

let cambio: MedidorSinLeer;
let bajaConMedidor: MedidorSinLeer;
let internetDeBaja: number;
let nuevoMedidorId: number;
/** Socio con sepelio y al menos dos adherentes, y cuántos tiene antes de dar de baja a uno. */
let conSepelio: { socio_id: number; conexion_id: number; n: number };
const AYER = new Date(Date.parse(`${HOY}T12:00:00Z`) - 86_400_000).toISOString().slice(0, 10);

beforeAll(async () => {
  w = await resetWorld();
  await cargarPadron(generarPadron(callesInventadas(), { hogares: 40, semilla: 7 }), { cooperativaId: w.a.id, planes: PLANES_PRUEBA });
  await cargarTarifas(w.a.id, TARIFAS_ARROYO_DEL_MONTE);
  await cargarLecturas(w.a.id, { hoy: HOY, semilla: 7, avance: [0.5, 0] });
  await cargarFacturas(w.a.id, { semilla: 7 });
  await sellarPendientes(w.a.id);
  await createUser({ cooperativaId: w.a.id, email: 'facturacion@a.test', roles: ['facturacion'] });
  oficina = await loginAs('facturacion@a.test');
  admin = await loginAs('admin@a.test');
  [cambio, bajaConMedidor] = (await medidoresSinLeer()) as [MedidorSinLeer, MedidorSinLeer];
});
afterAll(() => sequelize.close());

describe('cambio de medidor', () => {
  it('retira el viejo con su lectura final y coloca el nuevo con la suya', async () => {
    const final = (Number(cambio.ultima) + 100).toFixed(2);
    const res = await oficina.post(`${api}/servicios/${cambio.servicio_id}/medidor`).send({ lecturaFinal: final, medidor: { numero: 'NUEVO-1', tipo: 'Monofásico', lecturaInicial: '5' } });
    expect(res.status).toBe(200);
    const energia = (res.body.data as ConexionFicha).servicios.find((s) => s.id === cambio.servicio_id)!;
    expect(energia.medidores).toEqual([
      expect.objectContaining({ numero: 'NUEVO-1', instaladoEl: HOY, retiradoEl: null, lecturaInicial: '5.00' }),
      expect.objectContaining({ numero: cambio.numero, retiradoEl: HOY, lecturaFinal: final }),
    ]);
    nuevoMedidorId = energia.medidores[0]!.id;
    expect((await ultimaAuditoria('cambio_medidor'))!.despuesJson).toMatchObject({ retirado: cambio.numero, lecturaFinal: final, colocado: 'NUEVO-1', lecturaInicial: '5.00' });
  });

  it('el operario lee el medidor nuevo: el consumo cuenta desde la lectura de colocación', async () => {
    const [periodo] = await sql<{ id: number }>(`SELECT id FROM periodos WHERE cooperativa_id = :a AND servicio = 'energia' AND anio = :anio AND mes = :mes`);
    const envio = await admin.post('/api/v1/lecturas/sync').send({ lecturas: [{ uuid: randomUUID(), periodoId: periodo!.id, medidorId: nuevoMedidorId, valor: 25, tomadaEl: new Date().toISOString() }] });
    expect(envio.body.data.resultados[0]).toMatchObject({ estado: 'guardada' });
    const [lectura] = await sql<{ anterior: string; consumo: string }>(`SELECT anterior, consumo FROM lecturas WHERE medidor_id = :m`, { m: nuevoMedidorId });
    expect(lectura).toEqual({ anterior: '5.00', consumo: '20.00' });
  });

  it('la lectura final no puede ser menor a la última, y el número nuevo no puede estar colocado', async () => {
    const otro = (await medidoresSinLeer()).find((m) => m.servicio_id !== bajaConMedidor.servicio_id && m.servicio_id !== cambio.servicio_id)!;
    const cambiar = (cuerpo: Record<string, unknown>) => oficina.post(`${api}/servicios/${otro.servicio_id}/medidor`).send(cuerpo);
    const nuevo = { numero: 'NUEVO-2', tipo: 'Monofásico', lecturaInicial: '0' };
    expect(await camposConError(cambiar({ lecturaFinal: (Number(otro.ultima) - 1).toFixed(2), medidor: nuevo }))).toEqual(['lecturaFinal']);
    expect(await camposConError(cambiar({ medidor: nuevo }))).toEqual(['lecturaFinal']);
    expect(await camposConError(cambiar({ lecturaFinal: otro.ultima, medidor: { ...nuevo, numero: 'NUEVO-1' } }))).toEqual(['medidor.numero']);
  });
});

describe('baja de un servicio', () => {
  it('con medidor, pide la lectura final y retira el medidor', async () => {
    const baja = (cuerpo: Record<string, unknown>) => oficina.post(`${api}/servicios/${bajaConMedidor.servicio_id}/baja`).send(cuerpo);
    expect(await camposConError(baja({}))).toEqual(['lecturaFinal']);
    const final = (Number(bajaConMedidor.ultima) + 40).toFixed(2);
    const res = await baja({ lecturaFinal: final });
    expect(res.status).toBe(200);
    const energia = (res.body.data as ConexionFicha).servicios.find((s) => s.id === bajaConMedidor.servicio_id)!;
    expect(energia).toMatchObject({ estado: 'baja', fechaBaja: HOY });
    expect(energia.medidores[0]).toMatchObject({ retiradoEl: HOY, lecturaFinal: final });
    expect((await ultimaAuditoria('baja_servicio'))!.despuesJson).toMatchObject({ servicio: 'energia', fechaBaja: HOY, lecturaFinal: final });
    // Ya no está en la ruta del operario.
    expect((await sql(`SELECT 1 FROM medidores WHERE id = :m AND retirado_el IS NULL`, { m: bajaConMedidor.medidor_id })).length).toBe(0);
  });

  it('por plan, queda de baja desde la fecha', async () => {
    const [internet] = await sql<{ id: number }>(`SELECT id FROM servicios_conexion WHERE cooperativa_id = :a AND servicio = 'internet' AND estado = 'activo' ORDER BY id LIMIT 1`);
    internetDeBaja = internet!.id;
    const res = await oficina.post(`${api}/servicios/${internetDeBaja}/baja`).send({ fechaBaja: HOY });
    expect(res.status).toBe(200);
    expect((res.body.data as ConexionFicha).servicios.find((s) => s.id === internetDeBaja)).toMatchObject({ estado: 'baja', fechaBaja: HOY });
  });

  it('no se da de baja dos veces, ni con fecha futura', async () => {
    expect((await oficina.post(`${api}/servicios/${internetDeBaja}/baja`).send({})).status).toBe(409);
    const [tv] = await sql<{ id: number }>(`SELECT id FROM servicios_conexion WHERE cooperativa_id = :a AND servicio = 'tv' AND estado = 'activo' ORDER BY id LIMIT 1`);
    const manana = new Date(Date.parse(`${HOY}T12:00:00Z`) + 86_400_000).toISOString().slice(0, 10);
    expect(await camposConError(oficina.post(`${api}/servicios/${tv!.id}/baja`).send({ fechaBaja: manana }))).toEqual(['fechaBaja']);
  });
});

describe('cambios de plan, categoría y estado', () => {
  it('cambia el plan de internet y la categoría de la luz, con la auditoría de lo que cambió', async () => {
    const [internet] = await sql<{ id: number; plan_id: number }>(`SELECT id, plan_id FROM servicios_conexion WHERE cooperativa_id = :a AND servicio = 'internet' AND estado = 'activo' ORDER BY id DESC LIMIT 1`);
    const otroPlan = await runInCooperativa(w.a.id, () => Plan.findOne({ where: { servicio: 'internet' }, order: [['precio', 'DESC']] }));
    const destino = otroPlan!.id === internet!.plan_id ? (await runInCooperativa(w.a.id, () => Plan.findOne({ where: { servicio: 'internet' }, order: [['precio', 'ASC']] })))! : otroPlan!;
    const res = await oficina.put(`${api}/servicios/${internet!.id}`).send({ planId: destino.id });
    expect(res.status).toBe(200);
    expect((res.body.data as ConexionFicha).servicios.find((s) => s.id === internet!.id)!.plan).toBe(destino.nombre);
    expect((await ultimaAuditoria('cambiar_servicio'))!.despuesJson).toEqual({ plan: destino.nombre });

    const [luz] = await sql<{ id: number }>(`SELECT id FROM servicios_conexion WHERE cooperativa_id = :a AND servicio = 'energia' AND estado = 'activo' AND categoria = 'residencial' ORDER BY id DESC LIMIT 1`);
    const cambiada = await oficina.put(`${api}/servicios/${luz!.id}`).send({ categoria: 'comercial', tieneSubsidio: false });
    expect((cambiada.body.data as ConexionFicha).servicios.find((s) => s.id === luz!.id)).toMatchObject({ categoria: 'comercial', tieneSubsidio: false });
    expect(await camposConError(oficina.put(`${api}/servicios/${luz!.id}`).send({ tieneSubsidio: true }))).toEqual(['tieneSubsidio']);
  });

  it('se corta y se reconecta, y queda registrado', async () => {
    const [agua] = await sql<{ id: number }>(`SELECT id FROM servicios_conexion WHERE cooperativa_id = :a AND servicio = 'agua' AND estado = 'activo' ORDER BY id LIMIT 1`);
    const cortar = await oficina.post(`${api}/servicios/${agua!.id}/estado`).send({ estado: 'cortado' });
    expect((cortar.body.data as ConexionFicha).servicios.find((s) => s.id === agua!.id)!.estado).toBe('cortado');
    expect(await ultimaAuditoria('cortar_servicio')).toMatchObject({ antesJson: { estado: 'activo' }, despuesJson: { estado: 'cortado' } });
    const reconectar = await oficina.post(`${api}/servicios/${agua!.id}/estado`).send({ estado: 'activo' });
    expect((reconectar.body.data as ConexionFicha).servicios.find((s) => s.id === agua!.id)!.estado).toBe('activo');
    expect(await ultimaAuditoria('reconectar_servicio')).toBeTruthy();
    // Un servicio de baja no se corta ni se cambia.
    expect((await oficina.post(`${api}/servicios/${internetDeBaja}/estado`).send({ estado: 'cortado' })).status).toBe(409);
    expect((await oficina.put(`${api}/servicios/${internetDeBaja}`).send({ planId: 1 })).status).toBe(409);
  });

  it('caja y gerencia no cambian servicios', async () => {
    expect((await (await loginAs('caja@a.test')).post(`${api}/servicios/${internetDeBaja}/baja`).send({})).status).toBe(403);
    expect((await (await loginAs('demo@a.test')).post(`${api}/servicios/${cambio.servicio_id}/estado`).send({ estado: 'cortado' })).status).toBe(403);
  });
});

describe('cambio de titular y baja del socio', () => {
  const deudaDe = (conexion: number) =>
    sql<{ deuda: string }>(`SELECT COALESCE(sum(saldo), 0) AS deuda FROM comprobantes WHERE conexion_id = :c AND tipo IN ('factura', 'nota_debito') AND estado = 'emitido'`, { c: conexion });

  it('con deuda no se cambia el titular', async () => {
    const [conDeuda] = await sql<{ conexion_id: number }>(
      `SELECT conexion_id FROM comprobantes WHERE cooperativa_id = :a AND tipo = 'factura' AND estado = 'emitido' AND saldo > 0 ORDER BY conexion_id LIMIT 1`,
    );
    const [otro] = await sql<{ id: number }>(`SELECT id FROM socios WHERE cooperativa_id = :a AND estado = 'activo' ORDER BY numero DESC LIMIT 1`);
    const res = await oficina.post(`${api}/conexiones/${conDeuda!.conexion_id}/titular`).send({ socioId: otro!.id });
    expect(res.status).toBe(409);
    expect(res.body.error.message).toMatch(/debe/);
  });

  it('sin deuda, la conexión pasa al socio nuevo con sus servicios', async () => {
    const [libre] = await sql<{ conexion_id: number; socio_id: number }>(
      `SELECT c.id AS conexion_id, c.socio_id FROM conexiones c WHERE c.cooperativa_id = :a AND c.id NOT IN (:usadas)
         AND NOT EXISTS (SELECT 1 FROM comprobantes x WHERE x.conexion_id = c.id AND x.estado = 'emitido' AND x.saldo > 0)
       ORDER BY c.id LIMIT 1`,
      { usadas: [cambio.conexion_id, bajaConMedidor.conexion_id] },
    );
    expect(Number((await deudaDe(libre!.conexion_id))[0]!.deuda)).toBe(0);
    const nuevo: SocioDetalle = (await oficina.post(`${api}/socios`).send({ nombre: 'Titular, Nueva', tipoDoc: 'DNI', nroDoc: '38123123', condicionIva: 'consumidor_final' })).body.data;
    const res = await oficina.post(`${api}/conexiones/${libre!.conexion_id}/titular`).send({ socioId: nuevo.id });
    expect(res.status).toBe(200);
    expect((res.body.data as ConexionFicha).socio.id).toBe(nuevo.id);
    expect(((await oficina.get(`${api}/socios/${nuevo.id}`)).body.data as SocioDetalle).conexiones.map((c) => c.id)).toEqual([libre!.conexion_id]);
    const audit = await ultimaAuditoria('cambiar_titular');
    expect(audit).toMatchObject({ entidad: 'conexion', entidadId: String(libre!.conexion_id), despuesJson: { socio: nuevo.numero } });
    // El mismo socio, o uno de baja, no.
    expect(await camposConError(oficina.post(`${api}/conexiones/${libre!.conexion_id}/titular`).send({ socioId: nuevo.id }))).toEqual(['socioId']);
  });

  it('un socio se da de baja cuando no le queda ningún servicio', async () => {
    const [conServicios] = await sql<{ socio_id: number }>(
      `SELECT c.socio_id FROM conexiones c JOIN servicios_conexion sc ON sc.conexion_id = c.id AND sc.estado <> 'baja' WHERE c.cooperativa_id = :a ORDER BY c.id LIMIT 1`,
    );
    const rechazo = await oficina.post(`${api}/socios/${conServicios!.socio_id}/baja`).send({});
    expect(rechazo.status).toBe(409);
    expect(rechazo.body.error.message).toMatch(/servicios/);

    const solo: SocioDetalle = (await oficina.post(`${api}/socios`).send({ nombre: 'Sinservicios, Ana', tipoDoc: 'DNI', nroDoc: '38999000', condicionIva: 'consumidor_final' })).body.data;
    const res = await oficina.post(`${api}/socios/${solo.id}/baja`).send({});
    expect(res.status).toBe(200);
    expect(res.body.data.estado).toBe('baja');
    expect(await ultimaAuditoria('baja_socio')).toMatchObject({ entidadId: String(solo.id) });
    // De baja: no recibe conexiones.
    expect(await camposConError(oficina.post(`${api}/conexiones/${cambio.conexion_id}/titular`).send({ socioId: solo.id }))).toEqual(['socioId']);
  });
});

describe('adherentes de sepelio', () => {
  beforeAll(async () => {
    const [fila] = await sql<{ socio_id: number; conexion_id: number; n: string }>(
      `SELECT c.socio_id, min(c.id) AS conexion_id, (SELECT count(*) FROM beneficiarios_sepelio b WHERE b.socio_id = c.socio_id) AS n
       FROM conexiones c JOIN servicios_conexion sc ON sc.conexion_id = c.id AND sc.servicio = 'sepelio' AND sc.estado = 'activo'
       WHERE c.cooperativa_id = :a AND c.id NOT IN (:usadas)
       GROUP BY c.socio_id HAVING (SELECT count(*) FROM beneficiarios_sepelio b WHERE b.socio_id = c.socio_id) >= 2
       ORDER BY c.socio_id LIMIT 1`,
      { usadas: [cambio.conexion_id, bajaConMedidor.conexion_id] },
    );
    conSepelio = { socio_id: fila!.socio_id, conexion_id: fila!.conexion_id, n: Number(fila!.n) };
  });

  it('se suma un adherente con su documento y su parentesco', async () => {
    const res = await oficina.post(`${api}/socios/${conSepelio.socio_id}/adherentes`).send({ nombre: 'Adherente, Nuevo', nroDoc: '45.111.222', parentesco: 'Hijo/a' });
    expect(res.status).toBe(201);
    expect((res.body.data as SocioDetalle).beneficiarios).toContainEqual(expect.objectContaining({ nombre: 'Adherente, Nuevo', nroDoc: '45111222', parentesco: 'Hijo/a', altaEl: HOY, bajaEl: null }));
    expect(await camposConError(oficina.post(`${api}/socios/${conSepelio.socio_id}/adherentes`).send({ nombre: 'Otro', nroDoc: '45111222', parentesco: 'Hijo/a' }))).toEqual(['nroDoc']);
    expect(await camposConError(oficina.post(`${api}/socios/${conSepelio.socio_id}/adherentes`).send({ nombre: '', nroDoc: '12', parentesco: '' }))).toEqual(['nombre', 'nroDoc', 'parentesco']);
    // No se puede dar de baja antes de su alta.
    const nuevo = (res.body.data as SocioDetalle).beneficiarios.find((b) => b.nroDoc === '45111222')!;
    expect(await camposConError(oficina.post(`${api}/adherentes/${nuevo.id}/baja`).send({ bajaEl: AYER }))).toEqual(['bajaEl']);
  });

  it('se da de baja un adherente: queda en la ficha con su fecha de baja', async () => {
    const socio: SocioDetalle = (await oficina.get(`${api}/socios/${conSepelio.socio_id}`)).body.data;
    const adherente = socio.beneficiarios.find((b) => b.bajaEl === null)!;
    const res = await oficina.post(`${api}/adherentes/${adherente.id}/baja`).send({ bajaEl: AYER });
    expect(res.status).toBe(200);
    expect((res.body.data as SocioDetalle).beneficiarios.find((b) => b.id === adherente.id)).toMatchObject({ bajaEl: AYER });
    expect(await ultimaAuditoria('baja_adherente')).toMatchObject({ despuesJson: { nombre: adherente.nombre, bajaEl: AYER } });
    expect((await oficina.post(`${api}/adherentes/${adherente.id}/baja`).send({})).status).toBe(409);
  });
});

describe('planes en cuotas', () => {
  it('se carga una venta en cuotas en la factura de un servicio, y se ve en la ficha', async () => {
    const res = await oficina.post(`${api}/conexiones/${conSepelio.conexion_id}/cuotas`).send({
      servicioId: (await servicioDe(conSepelio.conexion_id, 'energia'))!,
      tipo: 'venta',
      descripcion: 'Heladera Gafa',
      importeTotal: '100000',
      cuotas: 3,
      primerMes: HOY.slice(0, 7),
    });
    expect(res.status).toBe(201);
    const energia = (res.body.data as ConexionFicha).servicios.find((s) => s.servicio === 'energia')!;
    expect(energia.cuotas).toEqual([
      expect.objectContaining({ tipo: 'venta', descripcion: 'Heladera Gafa', importeTotal: '100000.00', cuotas: 3, primerMes: HOY.slice(0, 7), cuotaDelMes: { numero: 1, importe: '33333.33' } }),
    ]);
    expect((await ultimaAuditoria('crear_plan_cuotas'))!.despuesJson).toMatchObject({ descripcion: 'Heladera Gafa', cuotas: 3, importeTotal: '100000.00' });
  });

  it('no arranca en un mes ya facturado, ni en un servicio de otra conexión', async () => {
    const plan = { tipo: 'capital', descripcion: 'Aporte de capital', importeTotal: '12000', cuotas: 12 };
    const servicioId = (await servicioDe(conSepelio.conexion_id, 'energia'))!;
    const [anterior] = await sql<{ m: string }>(`SELECT to_char(max(emitido_el) - interval '1 month', 'YYYY-MM') AS m FROM comprobantes WHERE cooperativa_id = :a AND estado <> 'borrador'`);
    expect(await camposConError(oficina.post(`${api}/conexiones/${conSepelio.conexion_id}/cuotas`).send({ ...plan, servicioId, primerMes: anterior!.m }))).toEqual(['primerMes']);
    const ajeno = (await servicioDe(cambio.conexion_id, 'energia'))!;
    expect(await camposConError(oficina.post(`${api}/conexiones/${conSepelio.conexion_id}/cuotas`).send({ ...plan, servicioId: ajeno, primerMes: HOY.slice(0, 7) }))).toEqual(['servicioId']);
  });

  it('se cancela: deja de cobrar las cuotas que no se facturaron', async () => {
    const servicioId = (await servicioDe(conSepelio.conexion_id, 'energia'))!;
    const creado: ConexionFicha = (
      await oficina.post(`${api}/conexiones/${conSepelio.conexion_id}/cuotas`).send({ servicioId, tipo: 'otro', descripcion: 'Conexión de cloacas', importeTotal: '5000', cuotas: 2, primerMes: HOY.slice(0, 7) })
    ).body.data;
    const plan = creado.servicios.find((s) => s.id === servicioId)!.cuotas.find((c) => c.descripcion === 'Conexión de cloacas')!;
    const res = await oficina.post(`${api}/cuotas/${plan.id}/cancelar`).send({ motivo: 'Lo pagó de contado' });
    expect(res.status).toBe(200);
    const cancelado = (res.body.data as ConexionFicha).servicios.find((s) => s.id === servicioId)!.cuotas.find((c) => c.id === plan.id)!;
    expect(cancelado).toMatchObject({ canceladoEl: HOY, cuotaDelMes: null });
    expect((await oficina.post(`${api}/cuotas/${plan.id}/cancelar`).send({ motivo: 'Otra vez' })).status).toBe(409);
  });
});

describe('servicios sociales', () => {
  it('con su cuadro cargado, se suma la ambulancia a una conexión', async () => {
    const cuadro = await admin.post('/api/v1/tarifas/cuadros').send({
      servicio: 'emergencias',
      categoria: null,
      conSubsidio: false,
      vigenteDesde: PRIMERO,
      cargoFijo: '6000',
      escalones: [{ desde: '0', hasta: null, precio: '1500' }],
    });
    expect(cuadro.status).toBe(201);
    const res = await oficina.post(`${api}/conexiones/${conSepelio.conexion_id}/servicios`).send({ servicio: 'emergencias' });
    expect(res.status).toBe(201);
    expect((res.body.data as ConexionFicha).servicios.find((s) => s.servicio === 'emergencias')).toMatchObject({ estado: 'activo', categoria: null, plan: null });
  });
});

describe('la factura del mes', () => {
  beforeAll(async () => {
    expect((await oficina.post('/api/v1/lecturas/estimar-pendientes')).status).toBe(200);
    expect((await oficina.post('/api/v1/facturacion/prefacturar')).status).toBe(202);
    await esperarProcesos();
  });

  it('con cambio de medidor cobra los dos tramos: el viejo hasta su lectura final y el nuevo desde la de colocación', async () => {
    const f = await prefacturaDe(cambio.servicio_id);
    expect(f.error).toBeNull();
    expect(Number(f.consumo)).toBeCloseTo(100 * Number(cambio.factor) + 20, 2);
  });

  it('dado de baja, cobra hasta la lectura final y la cuota fija hasta el día de la baja', async () => {
    const f = await prefacturaDe(bajaConMedidor.servicio_id);
    expect(f.error).toBeNull();
    expect(Number(f.consumo)).toBeCloseTo(40 * Number(bajaConMedidor.factor), 2);
    expect(f.calculo!.renglones.find((r) => r.codigo === 'CARGO_FIJO')!.cantidad).toBe(fraccionDelMes(PRIMERO, HOY));
  });

  it('la cuota de sepelio cuenta los adherentes que siguen: suma el nuevo y no el dado de baja', async () => {
    const facturas = await sql<{ id: number }>(
      `SELECT id FROM comprobantes WHERE cooperativa_id = :a AND conexion_id = :c AND anio = :anio AND mes = :mes AND servicio IN ('energia', 'sepelio')`,
      { c: conSepelio.conexion_id },
    );
    const renglones = (await Promise.all(facturas.map(async (f) => (await oficina.get(`/api/v1/facturacion/comprobantes/${f.id}`)).body.data as ComprobanteDetalle))).flatMap(
      (f) => f.calculo?.renglones ?? [],
    );
    const adherentes = renglones.filter((r) => r.codigo === 'SEPELIO_ADHERENTES').reduce((n, r) => n + Number(r.cantidad), 0);
    expect(adherentes).toBe(conSepelio.n + 1 - 1);
  });

  it('la cuota del mes va en la factura del servicio, aparte del consumo', async () => {
    const [fila] = await sql<{ id: number }>(
      `SELECT id FROM comprobantes WHERE cooperativa_id = :a AND conexion_id = :c AND anio = :anio AND mes = :mes AND servicio = 'energia'`,
      { c: conSepelio.conexion_id },
    );
    const f: ComprobanteDetalle = (await oficina.get(`/api/v1/facturacion/comprobantes/${fila!.id}`)).body.data;
    expect(f.error).toBeNull();
    const cuotas = f.calculo!.renglones.filter((r) => r.codigo.startsWith('CUOTA_'));
    // La cancelada no cobra nada: solo queda la heladera.
    expect(cuotas).toEqual([expect.objectContaining({ codigo: 'CUOTA_VENTA', grupo: 'adicional', descripcion: 'Heladera Gafa · cuota 1 de 3', importe: '33333.33' })]);
  });

  it('la ambulancia sale en su propia factura: cuota del titular y de cada adherente del grupo familiar', async () => {
    const [fila] = await sql<{ id: number }>(
      `SELECT id FROM comprobantes WHERE cooperativa_id = :a AND conexion_id = :c AND anio = :anio AND mes = :mes AND servicio = 'emergencias'`,
      { c: conSepelio.conexion_id },
    );
    const f: ComprobanteDetalle = (await oficina.get(`/api/v1/facturacion/comprobantes/${fila!.id}`)).body.data;
    expect(f.error).toBeNull();
    expect(f.calculo!.renglones.find((r) => r.codigo === 'EMERGENCIAS_TITULAR')).toMatchObject({ descripcion: 'Ambulancia y enfermería · cuota del titular' });
    expect(f.calculo!.renglones.find((r) => r.codigo === 'EMERGENCIAS_ADHERENTES')).toMatchObject({ cantidad: String(conSepelio.n) });
  });

  it('el internet dado de baja paga el abono hasta el día de la baja', async () => {
    const f = await prefacturaDe(internetDeBaja);
    expect(f.calculo!.renglones.find((r) => r.codigo === 'ABONO')!.cantidad).toBe(fraccionDelMes(PRIMERO, HOY));
  });
});
