// Gestión del padrón desde la oficina: altas, cambios y bajas. Cada cambio queda en la auditoría.
import { Router } from 'express';
import { Op, QueryTypes, type Transaction } from 'sequelize';
import {
  adherenteSchema,
  altaServicioSchema,
  bajaAdherenteSchema,
  bajaServicioSchema,
  cancelarPlanSchema,
  CATEGORIA_ETIQUETA,
  cambioMedidorSchema,
  cambioServicioSchema,
  conexionSchema,
  estadoServicioSchema,
  formaDeCobro,
  formatMoney,
  indiceDeMes,
  nombreDeMes,
  planCuotasSchema,
  rutaSchema,
  socioSchema,
  titularSchema,
  zonaSchema,
  type Categoria,
  type ConexionDatos,
  type OpcionesPadron,
  type SocioDatos,
  type ZonaDetalle,
  type ZonasYRutas,
} from '../shared';
import { sequelize } from '../db';
import { BeneficiarioSepelio, Conexion, CorteProgramadoModel, Medidor, Plan, PlanCuotasModel, Ruta, ServicioConexionModel, Socio, Usuario, Zona } from '../models';
import { writeAudit } from '../lib/audit';
import { badRequest, conflict, idParam, notFound, ok, parse } from '../lib/errors';
import { ultimoDiaFacturado } from '../lib/facturacion';
import { detalleSocio, fichaDeConexion } from '../lib/padron';
import { hoy } from '../lib/tarifas';
import { requireCooperativaId } from '../lib/tenant';
import { requireRole } from '../middlewares/auth';

/** Se monta en /padron, junto a las consultas: solo administración y facturación cambian el padrón. */
export const padronGestionRouter = Router();
padronGestionRouter.use(requireRole('admin', 'facturacion'));

const datosMarcados = (campos: Record<string, string>) => badRequest('Revisá los datos marcados', campos);

/** Los campos que cambiaron, con su valor de antes y de después (para la auditoría). */
function cambios<T extends Record<string, unknown>>(antes: T, despues: T): { antes: Partial<T>; despues: Partial<T> } | null {
  const claves = (Object.keys(despues) as (keyof T)[]).filter((k) => antes[k] !== despues[k]);
  if (claves.length === 0) return null;
  return { antes: Object.fromEntries(claves.map((k) => [k, antes[k]])) as Partial<T>, despues: Object.fromEntries(claves.map((k) => [k, despues[k]])) as Partial<T> };
}

/** El número siguiente de socio o de conexión. Cuenta también los borrados: el número no se reutiliza. */
async function siguienteNumero(tabla: 'socios' | 'conexiones', transaction: Transaction): Promise<number> {
  const cooperativaId = requireCooperativaId();
  // Dos altas a la vez no pueden tomar el mismo número.
  await sequelize.query('SELECT pg_advisory_xact_lock(hashtext(:clave))', { replacements: { clave: `${tabla}:${cooperativaId}` }, transaction });
  const [fila] = await sequelize.query<{ n: string }>(`SELECT COALESCE(max(numero), 0) + 1 AS n FROM ${tabla} WHERE cooperativa_id = :cooperativaId`, {
    replacements: { cooperativaId },
    type: QueryTypes.SELECT,
    transaction,
  });
  return Number(fila!.n);
}

/* ───────────────────────── Opciones de los formularios ───────────────────────── */

padronGestionRouter.get('/opciones', async (_req, res) => {
  const [zonas, rutas] = await Promise.all([Zona.findAll({ order: [['nombre', 'ASC']] }), Ruta.findAll({ order: [['nombre', 'ASC']] })]);
  const body: OpcionesPadron = {
    zonas: zonas.map((z) => ({ id: z.id, nombre: z.nombre, tipo: z.tipo })),
    rutas: rutas.map((r) => ({ id: r.id, nombre: r.nombre, zonaId: r.zonaId })),
  };
  ok(res, body);
});

/* ───────────────────────── Zonas y rutas ───────────────────────── */

/** «1 conexión», «3 conexiones». */
const cuantas = (n: number, una: string, varias: string) => `${n} ${n === 1 ? una : varias}`;
const conexionesDe = (n: number) => cuantas(n, 'conexión', 'conexiones');
const pasala = (n: number) => (n === 1 ? 'pasala' : 'pasalas');

async function listarZonas(): Promise<ZonaDetalle[]> {
  const [zonas, rutas, porZona, porRuta] = await Promise.all([
    Zona.findAll({ order: [['nombre', 'ASC']] }),
    Ruta.findAll({ order: [['nombre', 'ASC']] }),
    Conexion.count({ group: ['zonaId'] }) as unknown as Promise<{ zonaId: number | null; count: number }[]>,
    Conexion.count({ group: ['rutaId'] }) as unknown as Promise<{ rutaId: number | null; count: number }[]>,
  ]);
  const enZona = new Map(porZona.map((f) => [f.zonaId, Number(f.count)]));
  const enRuta = new Map(porRuta.map((f) => [f.rutaId, Number(f.count)]));
  const ids = [...new Set(rutas.flatMap((r) => (r.operarioId ? [r.operarioId] : [])))];
  const operarios = new Map((ids.length ? await Usuario.findAll({ where: { id: ids }, attributes: ['id', 'nombre'] }) : []).map((u) => [u.id, u.nombre]));
  return zonas.map((z) => ({
    id: z.id,
    nombre: z.nombre,
    tipo: z.tipo,
    conexiones: enZona.get(z.id) ?? 0,
    rutas: rutas
      .filter((r) => r.zonaId === z.id)
      .map((r) => ({
        id: r.id,
        nombre: r.nombre,
        zonaId: r.zonaId,
        conexiones: enRuta.get(r.id) ?? 0,
        operario: r.operarioId && operarios.has(r.operarioId) ? { id: r.operarioId, nombre: operarios.get(r.operarioId)! } : null,
      })),
  }));
}
const zonaDetalle = async (id: number) => (await listarZonas()).find((z) => z.id === id)!;
const rutaDetalle = async (id: number) => (await listarZonas()).flatMap((z) => z.rutas).find((r) => r.id === id)!;

/** El mismo nombre sin importar mayúsculas, salvo el de la fila que se está editando. */
const mismoNombre = (nombre: string, id?: number) => [
  sequelize.where(sequelize.fn('lower', sequelize.col('nombre')), nombre.toLowerCase()),
  id ? { id: { [Op.ne]: id } } : {},
];

async function zonaLibre(nombre: string, id?: number): Promise<void> {
  if (await Zona.findOne({ where: { [Op.and]: mismoNombre(nombre, id) } })) throw datosMarcados({ nombre: 'Ya hay una zona con ese nombre' });
}
async function rutaLibre(nombre: string, zonaId: number, id?: number): Promise<void> {
  if (await Ruta.findOne({ where: { [Op.and]: [...mismoNombre(nombre, id), { zonaId }] } })) throw datosMarcados({ nombre: 'Esa zona ya tiene una ruta con ese nombre' });
}
async function zonaDeLaLista(zonaId: number): Promise<Zona> {
  const zona = await Zona.findByPk(zonaId);
  if (!zona) throw datosMarcados({ zonaId: 'Elegí una zona de la lista' });
  return zona;
}

padronGestionRouter.get('/zonas', async (_req, res) => {
  const body: ZonasYRutas = { zonas: await listarZonas() };
  ok(res, body);
});

padronGestionRouter.post('/zonas', async (req, res) => {
  const input = parse(zonaSchema, req.body);
  await zonaLibre(input.nombre);
  const zona = await sequelize.transaction(async (transaction) => {
    const creada = await Zona.create(input, { transaction });
    await writeAudit({ accion: 'crear', entidad: 'zona', entidadId: creada.id, antes: null, despues: input, transaction });
    return creada;
  });
  ok(res, await zonaDetalle(zona.id), 201);
});

padronGestionRouter.put('/zonas/:id', async (req, res) => {
  const zona = await Zona.findByPk(idParam(req));
  if (!zona) throw notFound('No encontramos esa zona');
  const input = parse(zonaSchema, req.body);
  await zonaLibre(input.nombre, zona.id);
  const cambio = cambios({ nombre: zona.nombre, tipo: zona.tipo }, input);
  if (cambio) {
    await sequelize.transaction(async (transaction) => {
      await zona.update(input, { transaction });
      await writeAudit({ accion: 'editar', entidad: 'zona', entidadId: zona.id, ...cambio, transaction });
    });
  }
  ok(res, await zonaDetalle(zona.id));
});

/** Solo una zona vacía: sin rutas, sin conexiones y sin cortes cargados. */
padronGestionRouter.delete('/zonas/:id', async (req, res) => {
  const zona = await Zona.findByPk(idParam(req));
  if (!zona) throw notFound('No encontramos esa zona');
  const [rutas, conexiones, cortes] = await Promise.all([
    Ruta.count({ where: { zonaId: zona.id } }),
    Conexion.count({ where: { zonaId: zona.id } }),
    CorteProgramadoModel.count({ where: { zonaId: zona.id } }),
  ]);
  if (rutas + conexiones > 0) {
    const tiene = [rutas ? cuantas(rutas, 'ruta', 'rutas') : '', conexiones ? conexionesDe(conexiones) : ''].filter(Boolean).join(' y ');
    throw conflict(`La zona tiene ${tiene}: ${pasala(rutas + conexiones)} a otra zona antes de borrarla`);
  }
  if (cortes > 0) throw conflict('La zona tiene cortes programados: no se puede borrar');
  await sequelize.transaction(async (transaction) => {
    await zona.destroy({ transaction });
    await writeAudit({ accion: 'borrar', entidad: 'zona', entidadId: zona.id, antes: { nombre: zona.nombre, tipo: zona.tipo }, despues: null, transaction });
  });
  ok(res, { id: zona.id });
});

padronGestionRouter.post('/rutas', async (req, res) => {
  const input = parse(rutaSchema, req.body);
  await zonaDeLaLista(input.zonaId);
  await rutaLibre(input.nombre, input.zonaId);
  const ruta = await sequelize.transaction(async (transaction) => {
    const creada = await Ruta.create(input, { transaction });
    await writeAudit({ accion: 'crear', entidad: 'ruta', entidadId: creada.id, antes: null, despues: input, transaction });
    return creada;
  });
  ok(res, await rutaDetalle(ruta.id), 201);
});

/** Nombre y zona. Una ruta con conexiones no cambia de zona: sus conexiones quedarían en otra. */
padronGestionRouter.put('/rutas/:id', async (req, res) => {
  const ruta = await Ruta.findByPk(idParam(req));
  if (!ruta) throw notFound('No encontramos esa ruta');
  const input = parse(rutaSchema, req.body);
  await zonaDeLaLista(input.zonaId);
  if (input.zonaId !== ruta.zonaId) {
    const conexiones = await Conexion.count({ where: { rutaId: ruta.id } });
    if (conexiones > 0) {
      const zona = await Zona.findByPk(ruta.zonaId);
      throw datosMarcados({ zonaId: `Tiene ${conexionesDe(conexiones)} de ${zona!.nombre}: ${pasala(conexiones)} a otra ruta antes de cambiarle la zona` });
    }
  }
  await rutaLibre(input.nombre, input.zonaId, ruta.id);
  const cambio = cambios({ nombre: ruta.nombre, zonaId: ruta.zonaId }, input);
  if (cambio) {
    await sequelize.transaction(async (transaction) => {
      await ruta.update(input, { transaction });
      await writeAudit({ accion: 'editar', entidad: 'ruta', entidadId: ruta.id, ...cambio, transaction });
    });
  }
  ok(res, await rutaDetalle(ruta.id));
});

padronGestionRouter.delete('/rutas/:id', async (req, res) => {
  const ruta = await Ruta.findByPk(idParam(req));
  if (!ruta) throw notFound('No encontramos esa ruta');
  const conexiones = await Conexion.count({ where: { rutaId: ruta.id } });
  if (conexiones > 0) throw conflict(`La ruta tiene ${conexionesDe(conexiones)}: ${pasala(conexiones)} a otra ruta antes de borrarla`);
  await sequelize.transaction(async (transaction) => {
    await ruta.destroy({ transaction });
    await writeAudit({ accion: 'borrar', entidad: 'ruta', entidadId: ruta.id, antes: { nombre: ruta.nombre, zonaId: ruta.zonaId }, despues: null, transaction });
  });
  ok(res, { id: ruta.id });
});

/* ───────────────────────── Socios ───────────────────────── */

const datosDeSocio = (s: Socio): SocioDatos => ({ nombre: s.nombre, tipoDoc: s.tipoDoc, nroDoc: s.nroDoc, condicionIva: s.condicionIva, email: s.email, telefono: s.telefono });

/** Un documento identifica a un solo socio. */
async function documentoLibre(nroDoc: string, excepto?: number): Promise<void> {
  const otro = await Socio.findOne({ where: { nroDoc, ...(excepto ? { id: { [Op.ne]: excepto } } : {}) } });
  if (otro) throw datosMarcados({ nroDoc: `Ese documento ya es del socio ${otro.numero} (${otro.nombre})` });
}

padronGestionRouter.post('/socios', async (req, res) => {
  const datos = parse(socioSchema, req.body);
  await documentoLibre(datos.nroDoc);
  const id = await sequelize.transaction(async (transaction) => {
    const numero = await siguienteNumero('socios', transaction);
    const socio = await Socio.create({ numero, ...datos }, { transaction });
    await writeAudit({ accion: 'crear', entidad: 'socio', entidadId: socio.id, antes: null, despues: { numero, ...datosDeSocio(socio) }, transaction });
    return socio.id;
  });
  ok(res, await detalleSocio(id), 201);
});

padronGestionRouter.put('/socios/:id', async (req, res) => {
  const socio = await Socio.findByPk(idParam(req));
  if (!socio) throw notFound('No encontramos ese socio');
  const datos = parse(socioSchema, req.body);
  await documentoLibre(datos.nroDoc, socio.id);
  const diferencia = cambios(datosDeSocio(socio), datos);
  if (diferencia) {
    await sequelize.transaction(async (transaction) => {
      await socio.update(datos, { transaction });
      await writeAudit({ accion: 'editar', entidad: 'socio', entidadId: socio.id, ...diferencia, transaction });
    });
  }
  ok(res, await detalleSocio(socio.id));
});

/* ───────────────────────── Conexiones ───────────────────────── */

type Ubicacion = Pick<ConexionDatos, 'direccion' | 'zonaId' | 'rutaId' | 'ordenRuta' | 'lat' | 'lng'>;

const ubicacionDe = (c: Conexion): Ubicacion => ({
  direccion: c.direccion,
  zonaId: c.zonaId ?? null,
  rutaId: c.rutaId ?? null,
  ordenRuta: c.ordenRuta ?? null,
  lat: c.lat === null || c.lat === undefined ? null : Number(c.lat),
  lng: c.lng === null || c.lng === undefined ? null : Number(c.lng),
});

/**
 * Revisa la zona y la ruta elegidas. La zona sale de la ruta si no vino; sin parada, la conexión va
 * al final de la ruta (o conserva su parada si ya estaba en esa ruta).
 */
async function ubicacionValida(d: ConexionDatos, actual?: Conexion): Promise<Ubicacion> {
  const base = { direccion: d.direccion, lat: d.lat, lng: d.lng };
  if (d.zonaId !== null && !(await Zona.findByPk(d.zonaId))) throw datosMarcados({ zonaId: 'Elegí una zona de la lista' });
  if (d.rutaId === null) return { ...base, zonaId: d.zonaId, rutaId: null, ordenRuta: null };

  const ruta = await Ruta.findByPk(d.rutaId);
  if (!ruta) throw datosMarcados({ rutaId: 'Elegí una ruta de la lista' });
  if (d.zonaId !== null && ruta.zonaId !== d.zonaId) throw datosMarcados({ rutaId: 'Esa ruta es de otra zona' });
  const sigueEnLaRuta = actual?.rutaId === ruta.id && actual.ordenRuta != null;
  const ordenRuta = d.ordenRuta ?? (sigueEnLaRuta ? actual.ordenRuta! : ((await Conexion.max<number | null, Conexion>('ordenRuta', { where: { rutaId: ruta.id } })) ?? 0) + 1);
  return { ...base, zonaId: ruta.zonaId, rutaId: ruta.id, ordenRuta };
}

padronGestionRouter.post('/socios/:id/conexiones', async (req, res) => {
  const socio = await Socio.findByPk(idParam(req));
  if (!socio) throw notFound('No encontramos ese socio');
  if (socio.estado === 'baja') throw conflict('El socio está dado de baja: no se le pueden sumar conexiones');
  const ubicacion = await ubicacionValida(parse(conexionSchema, req.body));
  const id = await sequelize.transaction(async (transaction) => {
    const numero = await siguienteNumero('conexiones', transaction);
    const conexion = await Conexion.create({ socioId: socio.id, numero, ...ubicacion, lat: ubicacion.lat?.toString() ?? null, lng: ubicacion.lng?.toString() ?? null }, { transaction });
    await writeAudit({ accion: 'crear', entidad: 'conexion', entidadId: conexion.id, antes: null, despues: { socio: socio.numero, numero, ...ubicacion }, transaction });
    return conexion.id;
  });
  ok(res, await fichaDeConexion(id), 201);
});

padronGestionRouter.put('/conexiones/:id', async (req, res) => {
  const conexion = await Conexion.findByPk(idParam(req));
  if (!conexion) throw notFound('No encontramos esa conexión');
  const ubicacion = await ubicacionValida(parse(conexionSchema, req.body), conexion);
  const diferencia = cambios(ubicacionDe(conexion), ubicacion);
  if (diferencia) {
    await sequelize.transaction(async (transaction) => {
      await conexion.update({ ...ubicacion, lat: ubicacion.lat?.toString() ?? null, lng: ubicacion.lng?.toString() ?? null }, { transaction });
      await writeAudit({ accion: 'editar', entidad: 'conexion', entidadId: conexion.id, ...diferencia, transaction });
    });
  }
  ok(res, await fichaDeConexion(conexion.id));
});

/* ───────────────────────── Servicios ───────────────────────── */

/** Un plan activo del servicio elegido. */
async function planActivo(servicio: string, planId: number): Promise<Plan> {
  const plan = await Plan.findOne({ where: { id: planId, servicio, activo: true } });
  if (!plan) throw datosMarcados({ planId: 'Elegí un plan activo de ese servicio' });
  return plan;
}

/** Un medidor colocado está en una sola conexión. */
async function medidorLibre(servicio: string, numero: string): Promise<void> {
  const [otro] = await sequelize.query<{ conexion: number }>(
    `SELECT c.numero AS conexion FROM medidores m
       JOIN servicios_conexion sc ON sc.id = m.servicio_conexion_id
       JOIN conexiones c ON c.id = sc.conexion_id
     WHERE m.cooperativa_id = :cooperativaId AND m.retirado_el IS NULL AND sc.servicio = :servicio AND m.numero = :numero
     LIMIT 1`,
    { replacements: { cooperativaId: requireCooperativaId(), servicio, numero }, type: QueryTypes.SELECT },
  );
  if (otro) throw datosMarcados({ 'medidor.numero': `Ese medidor está colocado en la conexión ${otro.conexion}` });
}

/**
 * Le suma un servicio a una conexión (o lo vuelve a dar de alta si estaba de baja): con su plan, o con
 * su categoría y el medidor que se coloca, según cómo se cobra.
 */
padronGestionRouter.post('/conexiones/:id/servicios', async (req, res) => {
  const input = parse(altaServicioSchema, req.body);
  const fechaAlta = input.fechaAlta ?? hoy();
  if (fechaAlta > hoy()) throw datosMarcados({ fechaAlta: 'No puede ser una fecha futura' });
  const conexion = await Conexion.findByPk(idParam(req));
  if (!conexion) throw notFound('No encontramos esa conexión');

  const anterior = await ServicioConexionModel.findOne({ where: { conexionId: conexion.id, servicio: input.servicio } });
  if (anterior && anterior.estado !== 'baja') throw datosMarcados({ servicio: 'Esta conexión ya tiene ese servicio' });
  const forma = formaDeCobro(input.servicio);
  const plan = forma === 'plan' ? await planActivo(input.servicio, input.planId!) : null;
  const medidor = forma === 'medidor' ? input.medidor! : null;
  if (medidor) await medidorLibre(input.servicio, medidor.numero);
  const lecturaInicial = medidor ? Number(medidor.lecturaInicial).toFixed(2) : null;

  await sequelize.transaction(async (transaction) => {
    const antes = anterior ? { estado: anterior.estado, fechaAlta: anterior.fechaAlta, fechaBaja: anterior.fechaBaja } : null;
    const alta = {
      planId: plan?.id ?? null,
      categoria: forma === 'medidor' ? input.categoria! : null,
      tieneSubsidio: input.tieneSubsidio,
      estado: 'activo' as const,
      fechaAlta,
      fechaBaja: null,
    };
    const servicio = anterior
      ? await anterior.update(alta, { transaction })
      : await ServicioConexionModel.create({ conexionId: conexion.id, servicio: input.servicio, ...alta }, { transaction });
    if (medidor) {
      const { numero, tipo, factorMult, digitos } = medidor;
      await Medidor.create({ servicioConexionId: servicio.id, numero, tipo, factorMult: String(factorMult), digitos, instaladoEl: fechaAlta, lecturaInicial }, { transaction });
    }
    const despues = {
      servicio: input.servicio,
      fechaAlta,
      ...(plan ? { plan: plan.nombre } : {}),
      ...(medidor ? { categoria: alta.categoria, tieneSubsidio: alta.tieneSubsidio, medidor: medidor.numero, lecturaInicial } : {}),
    };
    await writeAudit({ accion: 'alta_servicio', entidad: 'conexion', entidadId: conexion.id, antes, despues, transaction });
  });
  ok(res, await fichaDeConexion(conexion.id), 201);
});

/* ───────────────────────── Cambios, medidor y baja de un servicio ───────────────────────── */

async function servicioDeLaRuta(req: Parameters<typeof idParam>[0]): Promise<ServicioConexionModel> {
  const servicio = await ServicioConexionModel.findByPk(idParam(req), { include: [{ model: Medidor, as: 'medidores' }, { model: Plan, as: 'plan' }] });
  if (!servicio) throw notFound('No encontramos ese servicio');
  return servicio;
}
function noDeBaja(servicio: ServicioConexionModel): void {
  if (servicio.estado === 'baja') throw conflict('Ese servicio está dado de baja');
}
const colocadoDe = (servicio: ServicioConexionModel) => servicio.medidores?.find((m) => m.retiradoEl === null) ?? null;

/** Lo último que marcó un medidor: su última lectura o, si no tiene, la de colocación. */
async function ultimaLectura(medidor: Medidor): Promise<number | null> {
  const [fila] = await sequelize.query<{ valor: string }>(
    `SELECT l.valor FROM lecturas l JOIN periodos p ON p.id = l.periodo_id
     WHERE l.medidor_id = :id AND l.valor IS NOT NULL ORDER BY p.anio DESC, p.mes DESC LIMIT 1`,
    { replacements: { id: medidor.id }, type: QueryTypes.SELECT },
  );
  const valor = fila?.valor ?? medidor.lecturaInicial;
  return valor == null ? null : Number(valor);
}

/** Revisa la lectura y la fecha de retiro de un medidor. Devuelve la lectura con dos decimales. */
async function retiroValido(medidor: Medidor, fecha: string, lecturaFinal: string | undefined): Promise<string> {
  if (lecturaFinal === undefined) throw datosMarcados({ lecturaFinal: 'Escribí lo que marca el medidor al retirarlo' });
  const ultima = await ultimaLectura(medidor);
  if (ultima !== null && Number(lecturaFinal) < ultima) throw datosMarcados({ lecturaFinal: `No puede ser menor a la última lectura (${ultima})` });
  if (fecha < medidor.instaladoEl) throw datosMarcados({ fecha: 'Es anterior a la colocación del medidor', fechaBaja: 'Es anterior a la colocación del medidor' });
  return Number(lecturaFinal).toFixed(2);
}

function fechaHastaHoy(fecha: string | undefined, campo: string): string {
  const elegida = fecha ?? hoy();
  if (elegida > hoy()) throw datosMarcados({ [campo]: 'No puede ser una fecha futura' });
  return elegida;
}

/** Cambia el plan, o la categoría y el subsidio. Rige desde la próxima facturación. */
padronGestionRouter.put('/servicios/:id', async (req, res) => {
  const servicio = await servicioDeLaRuta(req);
  noDeBaja(servicio);
  const input = parse(cambioServicioSchema, req.body);
  const forma = formaDeCobro(servicio.servicio);
  let antes: Record<string, unknown>;
  let despues: Record<string, unknown>;
  let cambio: Partial<Pick<ServicioConexionModel, 'planId' | 'categoria' | 'tieneSubsidio'>>;

  if (forma === 'plan') {
    if (input.planId === undefined) throw datosMarcados({ planId: 'Elegí un plan' });
    const plan = await planActivo(servicio.servicio, input.planId);
    cambio = { planId: plan.id };
    antes = { plan: servicio.plan?.nombre ?? null };
    despues = { plan: plan.nombre };
  } else if (forma === 'medidor') {
    const categoria = input.categoria ?? servicio.categoria!;
    const tieneSubsidio = input.tieneSubsidio ?? servicio.tieneSubsidio;
    if (tieneSubsidio && !(servicio.servicio === 'energia' && categoria === 'residencial')) throw datosMarcados({ tieneSubsidio: 'El subsidio es solo para la luz residencial' });
    cambio = { categoria, tieneSubsidio };
    antes = { categoria: servicio.categoria ? CATEGORIA_ETIQUETA[servicio.categoria as Categoria] : null, tieneSubsidio: servicio.tieneSubsidio };
    despues = { categoria: CATEGORIA_ETIQUETA[categoria], tieneSubsidio };
  } else {
    throw conflict('El sepelio no tiene plan ni categoría para cambiar');
  }

  const diferencia = cambios(antes, despues);
  if (diferencia) {
    await sequelize.transaction(async (transaction) => {
      await servicio.update(cambio, { transaction });
      await writeAudit({ accion: 'cambiar_servicio', entidad: 'conexion', entidadId: servicio.conexionId, ...diferencia, transaction });
    });
  }
  ok(res, await fichaDeConexion(servicio.conexionId));
});

/** Cambio de medidor: se retira el colocado con lo que marca y se coloca el nuevo con lo suyo. */
padronGestionRouter.post('/servicios/:id/medidor', async (req, res) => {
  const servicio = await servicioDeLaRuta(req);
  noDeBaja(servicio);
  if (formaDeCobro(servicio.servicio) !== 'medidor') throw conflict('Ese servicio no lleva medidor');
  const input = parse(cambioMedidorSchema, req.body);
  const fecha = fechaHastaHoy(input.fecha, 'fecha');
  const viejo = colocadoDe(servicio);
  const lecturaFinal = viejo ? await retiroValido(viejo, fecha, input.lecturaFinal) : null;
  await medidorLibre(servicio.servicio, input.medidor.numero);
  const lecturaInicial = Number(input.medidor.lecturaInicial).toFixed(2);

  await sequelize.transaction(async (transaction) => {
    if (viejo) await viejo.update({ retiradoEl: fecha, lecturaFinal }, { transaction });
    const { numero, tipo, factorMult, digitos } = input.medidor;
    await Medidor.create({ servicioConexionId: servicio.id, numero, tipo, factorMult: String(factorMult), digitos, instaladoEl: fecha, lecturaInicial }, { transaction });
    const despues = { servicio: servicio.servicio, fecha, retirado: viejo?.numero ?? null, lecturaFinal, colocado: numero, lecturaInicial };
    await writeAudit({ accion: 'cambio_medidor', entidad: 'conexion', entidadId: servicio.conexionId, antes: null, despues, transaction });
  });
  ok(res, await fichaDeConexion(servicio.conexionId));
});

/** Baja: deja de prestarse desde el día siguiente a la fecha. Si tiene medidor, se retira con su lectura final. */
padronGestionRouter.post('/servicios/:id/baja', async (req, res) => {
  const servicio = await servicioDeLaRuta(req);
  noDeBaja(servicio);
  const input = parse(bajaServicioSchema, req.body);
  const fechaBaja = fechaHastaHoy(input.fechaBaja, 'fechaBaja');
  if (fechaBaja < servicio.fechaAlta) throw datosMarcados({ fechaBaja: 'Es anterior al alta del servicio' });
  const medidor = colocadoDe(servicio);
  const lecturaFinal = medidor ? await retiroValido(medidor, fechaBaja, input.lecturaFinal) : null;

  await sequelize.transaction(async (transaction) => {
    const antes = { estado: servicio.estado, fechaBaja: servicio.fechaBaja };
    await servicio.update({ estado: 'baja', fechaBaja }, { transaction });
    if (medidor) await medidor.update({ retiradoEl: fechaBaja, lecturaFinal }, { transaction });
    const despues = { servicio: servicio.servicio, estado: 'baja', fechaBaja, ...(medidor ? { medidor: medidor.numero, lecturaFinal } : {}) };
    await writeAudit({ accion: 'baja_servicio', entidad: 'conexion', entidadId: servicio.conexionId, antes, despues, transaction });
  });
  ok(res, await fichaDeConexion(servicio.conexionId));
});

const ACCION_DE_ESTADO = { activo: 'reconectar_servicio', suspendido: 'suspender_servicio', cortado: 'cortar_servicio' } as const;

/** Corte, suspensión o reconexión. Lo que lleva cuadro tarifario sigue pagando la cuota fija cortado. */
padronGestionRouter.post('/servicios/:id/estado', async (req, res) => {
  const servicio = await servicioDeLaRuta(req);
  noDeBaja(servicio);
  const { estado } = parse(estadoServicioSchema, req.body);
  if (estado !== servicio.estado) {
    await sequelize.transaction(async (transaction) => {
      const antes = { estado: servicio.estado };
      await servicio.update({ estado }, { transaction });
      await writeAudit({ accion: ACCION_DE_ESTADO[estado], entidad: 'conexion', entidadId: servicio.conexionId, antes, despues: { servicio: servicio.servicio, estado }, transaction });
    });
  }
  ok(res, await fichaDeConexion(servicio.conexionId));
});

/* ───────────────────────── Titular, baja del socio y adherentes ───────────────────────── */

/** Lo que debe una conexión o un socio (facturas emitidas sin pagar) y si hay pre-facturas del mes sin emitir. */
async function cuentasPendientes(donde: 'conexion_id' | 'socio_id', id: number): Promise<{ deuda: number; borradores: number }> {
  const [fila] = await sequelize.query<{ deuda: string; borradores: string }>(
    `SELECT COALESCE(sum(saldo) FILTER (WHERE tipo IN ('factura', 'nota_debito') AND estado = 'emitido'), 0) AS deuda,
            count(*) FILTER (WHERE estado = 'borrador') AS borradores
     FROM comprobantes WHERE cooperativa_id = :cooperativaId AND ${donde} = :id`,
    { replacements: { cooperativaId: requireCooperativaId(), id }, type: QueryTypes.SELECT },
  );
  return { deuda: Number(fila!.deuda), borradores: Number(fila!.borradores) };
}

/** Pasa la conexión a otro socio. Solo sin deuda: lo facturado sigue a nombre de quien era titular. */
padronGestionRouter.post('/conexiones/:id/titular', async (req, res) => {
  const { socioId } = parse(titularSchema, req.body);
  const conexion = await Conexion.findByPk(idParam(req), { include: [{ model: Socio, as: 'socio' }] });
  if (!conexion) throw notFound('No encontramos esa conexión');
  if (socioId === conexion.socioId) throw datosMarcados({ socioId: 'Ya es el titular de esta conexión' });
  const nuevo = await Socio.findByPk(socioId);
  if (!nuevo) throw datosMarcados({ socioId: 'Elegí un socio del padrón' });
  if (nuevo.estado === 'baja') throw datosMarcados({ socioId: 'Ese socio está dado de baja' });
  const { deuda, borradores } = await cuentasPendientes('conexion_id', conexion.id);
  if (deuda > 0) throw conflict(`La conexión debe ${formatMoney(deuda.toFixed(2))}: para cambiar el titular, primero hay que cobrarlo`);
  if (borradores > 0) throw conflict('La conexión tiene pre-facturas de este mes: cambiá el titular después de emitirlas');

  await sequelize.transaction(async (transaction) => {
    await conexion.update({ socioId: nuevo.id }, { transaction });
    const antes = { socio: conexion.socio!.numero, nombre: conexion.socio!.nombre };
    await writeAudit({ accion: 'cambiar_titular', entidad: 'conexion', entidadId: conexion.id, antes, despues: { socio: nuevo.numero, nombre: nuevo.nombre }, transaction });
  });
  ok(res, await fichaDeConexion(conexion.id));
});

/** Baja del socio: sin servicios que sigan y sin deuda. Su historia queda. */
padronGestionRouter.post('/socios/:id/baja', async (req, res) => {
  const socio = await Socio.findByPk(idParam(req));
  if (!socio) throw notFound('No encontramos ese socio');
  if (socio.estado === 'baja') throw conflict('El socio ya está dado de baja');
  const [{ activos }] = (await sequelize.query<{ activos: string }>(
    `SELECT count(*) AS activos FROM servicios_conexion sc JOIN conexiones c ON c.id = sc.conexion_id AND c.eliminado_el IS NULL
     WHERE c.socio_id = :id AND sc.estado <> 'baja'`,
    { replacements: { id: socio.id }, type: QueryTypes.SELECT },
  )) as [{ activos: string }];
  if (Number(activos) > 0) throw conflict('El socio tiene servicios que siguen: primero hay que darlos de baja');
  const { deuda } = await cuentasPendientes('socio_id', socio.id);
  if (deuda > 0) throw conflict(`El socio debe ${formatMoney(deuda.toFixed(2))}: primero hay que cobrarlo`);

  await sequelize.transaction(async (transaction) => {
    await socio.update({ estado: 'baja' }, { transaction });
    await writeAudit({ accion: 'baja_socio', entidad: 'socio', entidadId: socio.id, antes: { estado: 'activo' }, despues: { estado: 'baja' }, transaction });
  });
  ok(res, await detalleSocio(socio.id));
});

padronGestionRouter.post('/socios/:id/adherentes', async (req, res) => {
  const socio = await Socio.findByPk(idParam(req));
  if (!socio) throw notFound('No encontramos ese socio');
  if (socio.estado === 'baja') throw conflict('El socio está dado de baja');
  const datos = parse(adherenteSchema, req.body);
  const altaEl = fechaHastaHoy(datos.altaEl, 'altaEl');
  const repetido = await BeneficiarioSepelio.findOne({ where: { socioId: socio.id, nroDoc: datos.nroDoc, bajaEl: null } });
  if (repetido) throw datosMarcados({ nroDoc: 'Ya es adherente de este socio' });

  await sequelize.transaction(async (transaction) => {
    const { nombre, nroDoc, parentesco } = datos;
    await BeneficiarioSepelio.create({ socioId: socio.id, nombre, nroDoc, parentesco, altaEl }, { transaction });
    await writeAudit({ accion: 'alta_adherente', entidad: 'socio', entidadId: socio.id, antes: null, despues: { nombre, nroDoc, parentesco, altaEl }, transaction });
  });
  ok(res, await detalleSocio(socio.id), 201);
});

/** Baja de un adherente. Sigue contando en la cuota del mes si su baja es el último día. */
padronGestionRouter.post('/adherentes/:id/baja', async (req, res) => {
  const adherente = await BeneficiarioSepelio.findByPk(idParam(req));
  if (!adherente) throw notFound('No encontramos ese adherente');
  if (adherente.bajaEl) throw conflict('Ese adherente ya está dado de baja');
  const bajaEl = fechaHastaHoy(parse(bajaAdherenteSchema, req.body).bajaEl, 'bajaEl');
  if (bajaEl < adherente.altaEl) throw datosMarcados({ bajaEl: 'Es anterior al alta del adherente' });

  await sequelize.transaction(async (transaction) => {
    await adherente.update({ bajaEl }, { transaction });
    await writeAudit({ accion: 'baja_adherente', entidad: 'socio', entidadId: adherente.socioId, antes: null, despues: { nombre: adherente.nombre, bajaEl }, transaction });
  });
  ok(res, await detalleSocio(adherente.socioId));
});

/* ───────────────────────── Planes en cuotas ───────────────────────── */

/** Un plan en cuotas en la factura de un servicio de la conexión. Arranca en un mes que todavía no se facturó. */
padronGestionRouter.post('/conexiones/:id/cuotas', async (req, res) => {
  const conexion = await Conexion.findByPk(idParam(req));
  if (!conexion) throw notFound('No encontramos esa conexión');
  const input = parse(planCuotasSchema, req.body);
  const servicio = await ServicioConexionModel.findOne({ where: { id: input.servicioId, conexionId: conexion.id } });
  if (!servicio) throw datosMarcados({ servicioId: 'Elegí un servicio de esta conexión' });
  if (servicio.estado === 'baja') throw datosMarcados({ servicioId: 'Ese servicio está dado de baja' });
  const [anio, mes] = input.primerMes.split('-').map(Number) as [number, number];
  const primerMes = indiceDeMes(anio, mes);
  const facturado = await ultimoDiaFacturado();
  if (facturado && primerMes <= indiceDeMes(facturado.anio, facturado.mes)) {
    throw datosMarcados({ primerMes: `Ya se emitieron las facturas de ${nombreDeMes(facturado.anio, facturado.mes)}: elegí un mes posterior` });
  }

  await sequelize.transaction(async (transaction) => {
    const { tipo, descripcion, importeTotal, cuotas } = input;
    const plan = await PlanCuotasModel.create({ servicioConexionId: servicio.id, tipo, descripcion, importeTotal, cuotas, primerMes, creadoPor: req.auth!.userId }, { transaction });
    const despues = { plan: plan.id, servicio: servicio.servicio, tipo, descripcion, importeTotal, cuotas, primerMes: input.primerMes };
    await writeAudit({ accion: 'crear_plan_cuotas', entidad: 'conexion', entidadId: conexion.id, antes: null, despues, transaction });
  });
  ok(res, await fichaDeConexion(conexion.id), 201);
});

/** Cancelar un plan: no cobra más cuotas desde la próxima facturación. Lo facturado queda. */
padronGestionRouter.post('/cuotas/:id/cancelar', async (req, res) => {
  const plan = await PlanCuotasModel.findByPk(idParam(req));
  if (!plan) throw notFound('No encontramos ese plan');
  if (plan.canceladoEl) throw conflict('Ese plan ya está cancelado');
  const { motivo } = parse(cancelarPlanSchema, req.body);
  const servicio = await ServicioConexionModel.findByPk(plan.servicioConexionId);
  const facturado = await ultimoDiaFacturado();
  // El último mes que cobra es el último ya facturado (o el anterior al primero, si nunca cobró).
  const ultimoMes = Math.max(facturado ? indiceDeMes(facturado.anio, facturado.mes) : 0, plan.primerMes - 1);

  await sequelize.transaction(async (transaction) => {
    await plan.update({ ultimoMes, canceladoEl: hoy(), motivoCancelacion: motivo }, { transaction });
    await writeAudit({ accion: 'cancelar_plan_cuotas', entidad: 'conexion', entidadId: servicio!.conexionId, antes: null, despues: { plan: plan.id, descripcion: plan.descripcion, motivo }, transaction });
  });
  ok(res, await fichaDeConexion(servicio!.conexionId));
});
