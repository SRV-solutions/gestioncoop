// Fase 0: gestión del padrón desde la oficina (altas, cambios y bajas de socios y conexiones).
import { Op } from 'sequelize';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { ConexionFicha, OpcionesPadron, Page, SocioDetalle, SocioListado } from '../src/shared';
import { sequelize } from '../src/db';
import { runInCooperativa } from '../src/lib/context';
import { hoy } from '../src/lib/tarifas';
import { puntosDeLectura } from '../src/lib/lecturas';
import { Auditoria, Conexion, Medidor, Periodo, Ruta, ServicioConexionModel, Socio, Zona } from '../src/models';
import { callesInventadas } from '../src/seed/calles-inventadas';
import { cargarPadron } from '../src/seed/cargar-padron';
import { generarPadron } from '../src/seed/generar-padron';
import { createUser, loginAs, resetWorld } from './helpers';

const api = '/api/v1/padron';
type Agente = Awaited<ReturnType<typeof loginAs>>;

let w: Awaited<ReturnType<typeof resetWorld>>;
let oficina: Agente;

const ROSA = { nombre: '  Benítez, Rosa Inés ', tipoDoc: 'DNI', nroDoc: '30.123.456', condicionIva: 'consumidor_final', email: 'rosa@example.com', telefono: '3755 412233' };
const camposConError = async (pedido: Promise<{ status: number; body: { error: { fields?: Record<string, string> } } }>) => {
  const res = await pedido;
  expect(res.status).toBe(400);
  return Object.keys(res.body.error.fields ?? {}).sort();
};
const ultimaAuditoria = (accion: string) => runInCooperativa(w.a.id, () => Auditoria.findOne({ where: { accion }, order: [['id', 'DESC']] }));
const maxNumero = () => runInCooperativa(w.a.id, () => Socio.max<number, Socio>('numero', { paranoid: false }));

beforeAll(async () => {
  w = await resetWorld();
  await createUser({ cooperativaId: w.a.id, email: 'facturacion@a.test', roles: ['facturacion'] });
  await cargarPadron(generarPadron(callesInventadas(), { hogares: 30, semilla: 5, proporcionUrbana: 0.8 }), { cooperativaId: w.a.id, planes: [] });
  await cargarPadron(generarPadron(callesInventadas(), { hogares: 10, semilla: 6 }), { cooperativaId: w.b.id, planes: [] });
  oficina = await loginAs('facturacion@a.test');
});
afterAll(() => sequelize.close());

describe('socios', () => {
  let rosa: SocioDetalle;

  it('el alta le da el número siguiente y lo deja buscable en el padrón', async () => {
    const antes = await maxNumero();
    const res = await oficina.post(`${api}/socios`).send(ROSA);
    expect(res.status).toBe(201);
    rosa = res.body.data;
    expect(rosa).toMatchObject({
      numero: antes + 1,
      nombre: 'Benítez, Rosa Inés',
      tipoDoc: 'DNI',
      nroDoc: '30123456',
      condicionIva: 'consumidor_final',
      email: 'rosa@example.com',
      telefono: '3755 412233',
      estado: 'activo',
      conexiones: [],
      beneficiarios: [],
    });
    const lista: Page<SocioListado> = (await oficina.get(`${api}/socios?q=benitez`)).body.data;
    expect(lista.items.map((s) => s.id)).toContain(rosa.id);
    expect(await ultimaAuditoria('crear')).toMatchObject({ entidad: 'socio', entidadId: String(rosa.id), despuesJson: { numero: rosa.numero, nroDoc: '30123456' } });
  });

  it('sin email ni teléfono también se puede', async () => {
    const res = await oficina.post(`${api}/socios`).send({ nombre: 'Ruiz, Pedro', tipoDoc: 'DNI', nroDoc: '29111222', condicionIva: 'consumidor_final' });
    expect(res.status).toBe(201);
    expect(res.body.data).toMatchObject({ email: null, telefono: null, numero: rosa.numero + 1 });
  });

  it('revisa el nombre, el documento, el email y la condición frente al IVA', async () => {
    const alta = (cambios: Record<string, unknown>) => oficina.post(`${api}/socios`).send({ ...ROSA, nroDoc: '31222333', ...cambios });
    expect(await camposConError(alta({ nombre: ' ' }))).toEqual(['nombre']);
    expect(await camposConError(alta({ nroDoc: '123' }))).toEqual(['nroDoc']);
    expect(await camposConError(alta({ nroDoc: '30A12345' }))).toEqual(['nroDoc']);
    expect(await camposConError(alta({ tipoDoc: 'CUIT', nroDoc: '20-30123456-0' }))).toEqual(['nroDoc']); // dígito verificador mal
    expect(await camposConError(alta({ email: 'rosa@' }))).toEqual(['email']);
    expect(await camposConError(alta({ telefono: 'llamar a la tarde' }))).toEqual(['telefono']);
    expect(await camposConError(alta({ condicionIva: 'responsable_inscripto' }))).toEqual(['tipoDoc']);
    // Con CUIT válido, cualquier condición.
    expect((await alta({ tipoDoc: 'CUIT', nroDoc: '20-31222333-4', condicionIva: 'monotributo' })).status).toBe(201);
  });

  it('un documento que ya es de otro socio no se repite', async () => {
    const res = await oficina.post(`${api}/socios`).send({ ...ROSA, nombre: 'Otra Persona' });
    expect(res.status).toBe(400);
    expect(res.body.error.fields.nroDoc).toMatch(new RegExp(`socio ${rosa.numero}`));
  });

  it('se editan los datos y la auditoría guarda solo lo que cambió', async () => {
    const res = await oficina.put(`${api}/socios/${rosa.id}`).send({ ...ROSA, telefono: '3755 400000', email: '' });
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ id: rosa.id, numero: rosa.numero, telefono: '3755 400000', email: null, nroDoc: '30123456' });
    const audit = await ultimaAuditoria('editar');
    expect(audit).toMatchObject({ entidad: 'socio', entidadId: String(rosa.id) });
    expect(audit!.antesJson).toEqual({ telefono: '3755 412233', email: 'rosa@example.com' });
    expect(audit!.despuesJson).toEqual({ telefono: '3755 400000', email: null });
  });

  it('al editar, el documento tampoco puede ser el de otro socio', async () => {
    const otro = await runInCooperativa(w.a.id, () => Socio.findOne({ where: { tipoDoc: 'DNI' }, order: [['numero', 'ASC']] }));
    expect(await camposConError(oficina.put(`${api}/socios/${rosa.id}`).send({ ...ROSA, nroDoc: otro!.nroDoc }))).toEqual(['nroDoc']);
  });

  it('caja y gerencia no dan de alta ni editan; otra cooperativa no ve el socio', async () => {
    expect((await (await loginAs('caja@a.test')).post(`${api}/socios`).send(ROSA)).status).toBe(403);
    expect((await (await loginAs('demo@a.test')).put(`${api}/socios/${rosa.id}`).send(ROSA)).status).toBe(403);
    expect((await (await loginAs('admin@b.test')).put(`${api}/socios/${rosa.id}`).send(ROSA)).status).toBe(404);
    expect((await (await loginAs('admin@a.test')).put(`${api}/socios/${rosa.id}`).send(ROSA)).status).toBe(200);
  });
});

describe('conexiones', () => {
  let socio: SocioDetalle;
  let opciones: OpcionesPadron;

  beforeAll(async () => {
    socio = (await oficina.post(`${api}/socios`).send({ nombre: 'Kowalski, Ana', tipoDoc: 'DNI', nroDoc: '35444555', condicionIva: 'consumidor_final' })).body.data;
    opciones = (await oficina.get(`${api}/opciones`)).body.data;
  });

  it('las opciones traen las zonas y las rutas de la cooperativa', async () => {
    const [zonas, rutas] = await runInCooperativa(w.a.id, () => Promise.all([Zona.count(), Ruta.count()]));
    expect(opciones.zonas).toHaveLength(zonas);
    expect(opciones.rutas).toHaveLength(rutas);
    expect(opciones.rutas[0]).toEqual({ id: expect.any(Number), nombre: expect.any(String), zonaId: expect.any(Number) });
  });

  it('el alta le da el número siguiente y la pone al final de su ruta', async () => {
    const ruta = opciones.rutas[0]!;
    const ultimaParada = await runInCooperativa(w.a.id, () => Conexion.max<number, Conexion>('ordenRuta', { where: { rutaId: ruta.id } }));
    const maxConexion = await runInCooperativa(w.a.id, () => Conexion.max<number, Conexion>('numero', { paranoid: false }));
    const res = await oficina.post(`${api}/socios/${socio.id}/conexiones`).send({ direccion: ' Av. San Martín 1500 ', zonaId: ruta.zonaId, rutaId: ruta.id });
    expect(res.status).toBe(201);
    const c: ConexionFicha = res.body.data;
    expect(c).toMatchObject({ numero: maxConexion + 1, direccion: 'Av. San Martín 1500', ordenRuta: ultimaParada + 1, lat: null, lng: null, servicios: [], socio: { id: socio.id } });
    expect(c.zona).toBe(opciones.zonas.find((z) => z.id === ruta.zonaId)!.nombre);
    expect(await ultimaAuditoria('crear')).toMatchObject({ entidad: 'conexion', entidadId: String(c.id), despuesJson: { socio: socio.numero, numero: c.numero } });
    // Aparece en la ficha del socio.
    expect(((await oficina.get(`${api}/socios/${socio.id}`)).body.data as SocioDetalle).conexiones.map((x) => x.id)).toEqual([c.id]);
  });

  it('con la ruta sola, la zona sale de la ruta; sin ruta ni zona también se puede', async () => {
    const ruta = opciones.rutas[0]!;
    const conRuta: ConexionFicha = (await oficina.post(`${api}/socios/${socio.id}/conexiones`).send({ direccion: 'Calle 9 120', rutaId: ruta.id })).body.data;
    expect(conRuta.zona).toBe(opciones.zonas.find((z) => z.id === ruta.zonaId)!.nombre);
    const suelta: ConexionFicha = (await oficina.post(`${api}/socios/${socio.id}/conexiones`).send({ direccion: 'Chacra 14', lat: -27.02, lng: -54.98 })).body.data;
    expect(suelta).toMatchObject({ zona: null, ruta: null, ordenRuta: null, lat: -27.02, lng: -54.98 });
  });

  it('revisa la dirección, que la ruta sea de la zona elegida y la ubicación', async () => {
    const alta = (datos: Record<string, unknown>) => oficina.post(`${api}/socios/${socio.id}/conexiones`).send({ direccion: 'Calle 1 100', ...datos });
    const ruta = opciones.rutas[0]!;
    const otraZona = opciones.zonas.find((z) => z.id !== ruta.zonaId)!;
    expect(await camposConError(alta({ direccion: '' }))).toEqual(['direccion']);
    expect(await camposConError(alta({ zonaId: otraZona.id, rutaId: ruta.id }))).toEqual(['rutaId']);
    expect(await camposConError(alta({ zonaId: 999999 }))).toEqual(['zonaId']);
    expect(await camposConError(alta({ lat: -27.02 }))).toEqual(['lng']);
    expect(await camposConError(alta({ lat: -127, lng: -54 }))).toEqual(['lat']);
    expect(await camposConError(alta({ ordenRuta: 3 }))).toEqual(['ordenRuta']);
  });

  it('se editan la dirección, la ruta y la ubicación', async () => {
    const c: ConexionFicha = (await oficina.post(`${api}/socios/${socio.id}/conexiones`).send({ direccion: 'Calle 2 200' })).body.data;
    const ruta = opciones.rutas[1] ?? opciones.rutas[0]!;
    const res = await oficina.put(`${api}/conexiones/${c.id}`).send({ direccion: 'Calle 2 210', rutaId: ruta.id, ordenRuta: 7, lat: -27.1, lng: -54.9 });
    expect(res.status).toBe(200);
    expect(res.body.data).toMatchObject({ id: c.id, numero: c.numero, direccion: 'Calle 2 210', ordenRuta: 7, lat: -27.1, lng: -54.9 });
    const audit = await ultimaAuditoria('editar');
    expect(audit).toMatchObject({ entidad: 'conexion', entidadId: String(c.id) });
    expect(audit!.antesJson).toMatchObject({ direccion: 'Calle 2 200', rutaId: null, lat: null });
    expect(audit!.despuesJson).toMatchObject({ direccion: 'Calle 2 210', rutaId: ruta.id, ordenRuta: 7 });
  });

  it('un socio de baja no suma conexiones', async () => {
    await runInCooperativa(w.a.id, () => Socio.update({ estado: 'baja' }, { where: { id: socio.id } }));
    const res = await oficina.post(`${api}/socios/${socio.id}/conexiones`).send({ direccion: 'Calle 3 300' });
    expect(res.status).toBe(409);
    await runInCooperativa(w.a.id, () => Socio.update({ estado: 'activo' }, { where: { id: socio.id } }));
  });

  it('otra cooperativa no la ve ni le suma conexiones a sus socios', async () => {
    const b = await loginAs('admin@b.test');
    expect((await b.post(`${api}/socios/${socio.id}/conexiones`).send({ direccion: 'Calle 1' })).status).toBe(404);
    const opcionesB: OpcionesPadron = (await b.get(`${api}/opciones`)).body.data;
    expect(opcionesB.rutas.map((r) => r.id)).not.toContain(opciones.rutas[0]!.id);
  });
});

describe('servicios con medidor y sepelio', () => {
  const HOY = hoy();
  let conexion: ConexionFicha;
  const sumar = (cuerpo: Record<string, unknown>, id = conexion.id) => oficina.post(`${api}/conexiones/${id}/servicios`).send(cuerpo);
  const ENERGIA = { servicio: 'energia', categoria: 'residencial', tieneSubsidio: true, medidor: { numero: ' A-778899 ', tipo: 'Monofásico', lecturaInicial: '1520' } };

  beforeAll(async () => {
    const socio: SocioDetalle = (await oficina.post(`${api}/socios`).send({ nombre: 'Medina, Lucas', tipoDoc: 'DNI', nroDoc: '36777888', condicionIva: 'consumidor_final' })).body.data;
    conexion = (await oficina.post(`${api}/socios/${socio.id}/conexiones`).send({ direccion: 'Calle 5 500' })).body.data;
  });

  it('la luz entra con su categoría, el subsidio y el medidor con la lectura de colocación', async () => {
    const res = await sumar(ENERGIA);
    expect(res.status).toBe(201);
    const energia = (res.body.data as ConexionFicha).servicios.find((s) => s.servicio === 'energia')!;
    expect(energia).toMatchObject({ estado: 'activo', categoria: 'residencial', tieneSubsidio: true, fechaAlta: HOY, plan: null });
    expect(energia.medidores).toEqual([expect.objectContaining({ numero: 'A-778899', tipo: 'Monofásico', factorMult: '1.00', instaladoEl: HOY, retiradoEl: null, lecturaInicial: '1520.00' })]);
    const audit = await ultimaAuditoria('alta_servicio');
    expect(audit!.despuesJson).toMatchObject({ servicio: 'energia', categoria: 'residencial', medidor: 'A-778899', lecturaInicial: '1520.00' });
  });

  it('la primera lectura del medidor nuevo cuenta desde la lectura de colocación', async () => {
    const [anio, mes] = HOY.split('-').map(Number) as [number, number];
    const medidor = await runInCooperativa(w.a.id, () => Medidor.findOne({ where: { numero: 'A-778899' } }));
    await runInCooperativa(w.a.id, () => Periodo.create({ servicio: 'energia', anio, mes, estado: 'en_lectura' }));
    const [punto] = await runInCooperativa(w.a.id, () => puntosDeLectura({ medidorId: medidor!.id }));
    expect(punto).toMatchObject({ anterior: '1520.00' });
    expect(punto!.anterior_el!.toISOString().slice(0, 10)).toBe(HOY);
  });

  it('el agua no tiene subsidio, y la categoría y el medidor son obligatorios', async () => {
    const campos = async (cuerpo: Record<string, unknown>) => camposConError(sumar(cuerpo));
    expect(await campos({ servicio: 'agua' })).toEqual(['categoria', 'medidor']);
    expect(await campos({ ...ENERGIA, servicio: 'agua' })).toEqual(['tieneSubsidio']);
    expect(await campos({ ...ENERGIA, categoria: 'comercial', servicio: 'agua', tieneSubsidio: false, medidor: { ...ENERGIA.medidor, lecturaInicial: '-1' } })).toEqual(['medidor.lecturaInicial']);
    expect(await campos({ ...ENERGIA, servicio: 'agua', tieneSubsidio: false, medidor: { numero: '', tipo: '', lecturaInicial: '' } })).toEqual(['medidor.lecturaInicial', 'medidor.numero', 'medidor.tipo']);
  });

  it('el subsidio es solo para la luz residencial', async () => {
    const otra: ConexionFicha = (await oficina.post(`${api}/socios/${conexion.socio.id}/conexiones`).send({ direccion: 'Calle 5 502' })).body.data;
    expect(await camposConError(sumar({ ...ENERGIA, categoria: 'comercial', medidor: { ...ENERGIA.medidor, numero: 'B-1' } }, otra.id))).toEqual(['tieneSubsidio']);
  });

  it('un medidor que ya está colocado en otra conexión no se repite', async () => {
    const colocado = await runInCooperativa(w.a.id, async () => {
      const servicio = await ServicioConexionModel.findOne({ where: { servicio: 'agua', conexionId: { [Op.ne]: conexion.id } } });
      return Medidor.findOne({ where: { servicioConexionId: servicio!.id, retiradoEl: null } });
    });
    const res = await sumar({ servicio: 'agua', categoria: 'residencial', medidor: { numero: colocado!.numero, tipo: 'Chorro múltiple', lecturaInicial: '0' } });
    expect(res.status).toBe(400);
    expect(res.body.error.fields['medidor.numero']).toMatch(/conexión/);
  });

  it('el sepelio entra sin plan ni medidor', async () => {
    const res = await sumar({ servicio: 'sepelio' });
    expect(res.status).toBe(201);
    expect((res.body.data as ConexionFicha).servicios.find((s) => s.servicio === 'sepelio')).toMatchObject({ estado: 'activo', plan: null, categoria: null, medidores: [] });
  });
});
