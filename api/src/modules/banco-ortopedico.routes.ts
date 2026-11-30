// Banco ortopédico: los elementos que la cooperativa presta a sus socios y quién tiene cada uno.
// No se factura. Cada alta, préstamo y devolución queda en la auditoría.
import { Router } from 'express';
import { Op } from 'sequelize';
import {
  devolverSchema,
  elementoCambioSchema,
  elementoNuevoSchema,
  prestarSchema,
  type BancoOrtopedico,
  type ElementoPrestamo,
  type PrestamoDetalle,
} from '../shared';
import { sequelize } from '../db';
import { ElementoPrestamoModel, PrestamoElementoModel, Socio } from '../models';
import { writeAudit } from '../lib/audit';
import { badRequest, conflict, idParam, notFound, ok, parse } from '../lib/errors';
import { hoy } from '../lib/tarifas';
import { requireRole } from '../middlewares/auth';

export const bancoOrtopedicoRouter = Router();
bancoOrtopedicoRouter.use(requireRole('cajero', 'facturacion', 'admin', 'gerencia'));
const atiende = requireRole('cajero', 'facturacion', 'admin');
const HISTORIAL = 5;

const datosMarcados = (campos: Record<string, string>) => badRequest('Revisá los datos marcados', campos);

function prestamoDetalle(p: PrestamoElementoModel, dia: string): PrestamoDetalle {
  return {
    id: p.id,
    socio: { id: p.socio!.id, numero: p.socio!.numero, nombre: p.socio!.nombre },
    desde: p.desde,
    hastaPrevisto: p.hastaPrevisto ?? null,
    devueltoEl: p.devueltoEl ?? null,
    nota: p.nota ?? null,
    vencido: p.devueltoEl == null && p.hastaPrevisto != null && p.hastaPrevisto < dia,
  };
}

function elementoDetalle(e: ElementoPrestamoModel, dia: string): ElementoPrestamo {
  const prestamos = [...(e.prestamos ?? [])].sort((a, b) => b.desde.localeCompare(a.desde) || b.id - a.id);
  const abierto = prestamos.find((p) => p.devueltoEl == null);
  return {
    id: e.id,
    nombre: e.nombre,
    codigo: e.codigo,
    activo: e.activo,
    prestamo: abierto ? prestamoDetalle(abierto, dia) : null,
    historial: prestamos
      .filter((p) => p.devueltoEl != null)
      .slice(0, HISTORIAL)
      .map((p) => prestamoDetalle(p, dia)),
  };
}

const CON_PRESTAMOS = [{ model: PrestamoElementoModel, as: 'prestamos', include: [{ model: Socio, as: 'socio', attributes: ['id', 'numero', 'nombre'] }] }];

async function elementoDeLaRuta(req: Parameters<typeof idParam>[0]): Promise<ElementoPrestamoModel> {
  const elemento = await ElementoPrestamoModel.findByPk(idParam(req), { include: CON_PRESTAMOS });
  if (!elemento) throw notFound('No encontramos ese elemento');
  return elemento;
}
const responder = async (id: number) => elementoDetalle((await ElementoPrestamoModel.findByPk(id, { include: CON_PRESTAMOS }))!, hoy());

async function codigoLibre(codigo: string, excepto?: number): Promise<void> {
  const otro = await ElementoPrestamoModel.findOne({ where: { codigo, ...(excepto ? { id: { [Op.ne]: excepto } } : {}) } });
  if (otro) throw datosMarcados({ codigo: `Ese código ya es de «${otro.nombre}»` });
}

bancoOrtopedicoRouter.get('/', async (_req, res) => {
  const dia = hoy();
  const elementos = (await ElementoPrestamoModel.findAll({ include: CON_PRESTAMOS, order: [['codigo', 'ASC']] })).map((e) => elementoDetalle(e, dia));
  const body: BancoOrtopedico = { elementos, vencidos: elementos.filter((e) => e.prestamo?.vencido).length };
  ok(res, body);
});

bancoOrtopedicoRouter.post('/elementos', atiende, async (req, res) => {
  const input = parse(elementoNuevoSchema, req.body);
  await codigoLibre(input.codigo);
  const id = await sequelize.transaction(async (transaction) => {
    const e = await ElementoPrestamoModel.create(input, { transaction });
    await writeAudit({ accion: 'crear_elemento', entidad: 'elemento_prestamo', entidadId: e.id, antes: null, despues: input, transaction });
    return e.id;
  });
  ok(res, await responder(id), 201);
});

bancoOrtopedicoRouter.put('/elementos/:id', atiende, async (req, res) => {
  const elemento = await elementoDeLaRuta(req);
  const input = parse(elementoCambioSchema, req.body);
  await codigoLibre(input.codigo, elemento.id);
  await sequelize.transaction(async (transaction) => {
    const antes = { nombre: elemento.nombre, codigo: elemento.codigo, activo: elemento.activo };
    await elemento.update(input, { transaction });
    await writeAudit({ accion: 'editar_elemento', entidad: 'elemento_prestamo', entidadId: elemento.id, antes, despues: input, transaction });
  });
  ok(res, await responder(elemento.id));
});

bancoOrtopedicoRouter.post('/elementos/:id/prestar', atiende, async (req, res) => {
  const elemento = await elementoDeLaRuta(req);
  const input = parse(prestarSchema, req.body);
  if (!elemento.activo) throw conflict('Ese elemento está fuera de uso');
  if (elemento.prestamos?.some((p) => p.devueltoEl == null)) throw conflict('Ese elemento ya está prestado');
  const socio = await Socio.findByPk(input.socioId);
  if (!socio || socio.estado === 'baja') throw datosMarcados({ socioId: 'Elegí un socio activo del padrón' });
  const desde = input.desde ?? hoy();
  if (input.hastaPrevisto && input.hastaPrevisto < desde) throw datosMarcados({ hastaPrevisto: 'Es anterior al día del préstamo' });

  await sequelize.transaction(async (transaction) => {
    await PrestamoElementoModel.create(
      { elementoId: elemento.id, socioId: socio.id, desde, hastaPrevisto: input.hastaPrevisto, nota: input.nota, creadoPor: req.auth!.userId },
      { transaction },
    );
    const despues = { socio: socio.numero, nombre: socio.nombre, desde, hastaPrevisto: input.hastaPrevisto };
    await writeAudit({ accion: 'prestar_elemento', entidad: 'elemento_prestamo', entidadId: elemento.id, antes: null, despues, transaction });
  });
  ok(res, await responder(elemento.id));
});

bancoOrtopedicoRouter.post('/elementos/:id/devolver', atiende, async (req, res) => {
  const elemento = await elementoDeLaRuta(req);
  const abierto = elemento.prestamos?.find((p) => p.devueltoEl == null);
  if (!abierto) throw conflict('Ese elemento no está prestado');
  const input = parse(devolverSchema, req.body);
  const devueltoEl = input.devueltoEl ?? hoy();
  if (devueltoEl < abierto.desde) throw datosMarcados({ devueltoEl: 'Es anterior al día del préstamo' });

  await sequelize.transaction(async (transaction) => {
    await abierto.update({ devueltoEl, nota: input.nota ?? abierto.nota }, { transaction });
    const despues = { socio: abierto.socio!.numero, devueltoEl, nota: input.nota };
    await writeAudit({ accion: 'devolver_elemento', entidad: 'elemento_prestamo', entidadId: elemento.id, antes: null, despues, transaction });
  });
  ok(res, await responder(elemento.id));
});
