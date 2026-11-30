// Depósito (fase 3): stock de materiales y productos, proveedores y compras. Administración carga;
// gerencia mira. Los productos se crean y se editan en /tarifas/productos.
import { Router } from 'express';
import Decimal from 'decimal.js';
import { Op } from 'sequelize';
import { compraSchema, proveedorCambioSchema, proveedorSchema, type Deposito } from '../shared';
import { sequelize } from '../db';
import { Compra, CompraRenglon, Producto, Proveedor } from '../models';
import { writeAudit } from '../lib/audit';
import { listarCompras, movimientosDe, moverStock, productoDetalle, proveedorDetalle } from '../lib/deposito';
import { badRequest, idParam, notFound, ok, parse } from '../lib/errors';
import { hoy } from '../lib/tarifas';
import { requireRole } from '../middlewares/auth';

export const depositoRouter = Router();
depositoRouter.use(requireRole('admin', 'gerencia'));
const soloAdmin = requireRole('admin');
const REVISAR = 'Revisá los datos marcados';

depositoRouter.get('/', async (_req, res) => {
  const [productos, proveedores, compras] = await Promise.all([
    Producto.findAll({ order: [['activo', 'DESC'], ['nombre', 'ASC']] }),
    Proveedor.findAll({ order: [['activo', 'DESC'], ['razonSocial', 'ASC']] }),
    listarCompras(),
  ]);
  const detalle = productos.map(productoDetalle);
  const body: Deposito = { productos: detalle, proveedores: proveedores.map(proveedorDetalle), compras, bajoMinimo: detalle.filter((p) => p.activo && p.bajoMinimo).length };
  ok(res, body);
});

depositoRouter.get('/productos/:id/movimientos', async (req, res) => {
  const producto = await Producto.findByPk(idParam(req));
  if (!producto) throw notFound('No encontramos ese producto');
  ok(res, await movimientosDe(producto.id));
});

/* ───────────────────────── Proveedores ───────────────────────── */

async function cuitLibre(cuit: string, excepto?: number): Promise<void> {
  const otro = await Proveedor.findOne({ where: { cuit, ...(excepto ? { id: { [Op.ne]: excepto } } : {}) } });
  if (otro) throw badRequest(REVISAR, { cuit: `Ya está cargado: ${otro.razonSocial}` });
}

depositoRouter.post('/proveedores', soloAdmin, async (req, res) => {
  const input = parse(proveedorSchema, req.body);
  await cuitLibre(input.cuit);
  const proveedor = await sequelize.transaction(async (transaction) => {
    const creado = await Proveedor.create(input, { transaction });
    await writeAudit({ accion: 'crear', entidad: 'proveedor', entidadId: creado.id, antes: null, despues: input, transaction });
    return creado;
  });
  ok(res, proveedorDetalle(await proveedor.reload()), 201);
});

depositoRouter.put('/proveedores/:id', soloAdmin, async (req, res) => {
  const proveedor = await Proveedor.findByPk(idParam(req));
  if (!proveedor) throw notFound('No encontramos ese proveedor');
  const input = parse(proveedorCambioSchema, req.body);
  await cuitLibre(input.cuit, proveedor.id);
  const actual = proveedorDetalle(proveedor);
  const claves = (Object.keys(input) as (keyof typeof input)[]).filter((k) => actual[k] !== input[k]);
  if (claves.length) {
    await sequelize.transaction(async (transaction) => {
      await proveedor.update(input, { transaction });
      const antes = Object.fromEntries(claves.map((k) => [k, actual[k]]));
      const despues = Object.fromEntries(claves.map((k) => [k, input[k]]));
      await writeAudit({ accion: 'editar', entidad: 'proveedor', entidadId: proveedor.id, antes, despues, transaction });
    });
  }
  ok(res, proveedorDetalle(await proveedor.reload()));
});

/* ───────────────────────── Compras ───────────────────────── */

/**
 * Registra una factura o remito de un proveedor: cada renglón suma su cantidad al stock (si el producto lo
 * lleva) y deja su costo como el último costo del producto. Una compra no se edita.
 */
depositoRouter.post('/compras', soloAdmin, async (req, res) => {
  const input = parse(compraSchema, req.body);
  const fecha = input.fecha ?? hoy();
  if (fecha > hoy()) throw badRequest(REVISAR, { fecha: 'No puede ser posterior a hoy' });
  const usuarioId = req.auth!.userId;

  const id = await sequelize.transaction(async (transaction) => {
    const proveedor = await Proveedor.findByPk(input.proveedorId, { transaction });
    if (!proveedor) throw badRequest(REVISAR, { proveedorId: 'Elegí el proveedor' });
    if (!proveedor.activo) throw badRequest(REVISAR, { proveedorId: `${proveedor.razonSocial} está dado de baja` });

    const ids = [...new Set(input.renglones.map((r) => r.productoId))];
    const productos = await Producto.findAll({ where: { id: ids }, order: [['id', 'ASC']], transaction, lock: transaction.LOCK.UPDATE });
    const porId = new Map(productos.map((p) => [p.id, p]));
    const faltan = Object.fromEntries(input.renglones.flatMap((r, i) => (porId.has(r.productoId) ? [] : [[`renglones.${i}.productoId`, 'Elegí el producto']])));
    if (Object.keys(faltan).length) throw badRequest(REVISAR, faltan);

    const renglones = input.renglones.map((r) => ({ producto: porId.get(r.productoId)!, cantidad: r.cantidad, costo: new Decimal(r.costoUnitario), importe: new Decimal(r.costoUnitario).mul(r.cantidad) }));
    const neto = renglones.reduce((t, r) => t.plus(r.importe), new Decimal(0));
    const iva = new Decimal(input.iva);
    const compra = await Compra.create(
      { proveedorId: proveedor.id, fecha, comprobante: input.comprobante, neto: neto.toFixed(2), iva: iva.toFixed(2), total: neto.plus(iva).toFixed(2), nota: input.nota, creadoPor: usuarioId },
      { transaction },
    );
    await CompraRenglon.bulkCreate(
      renglones.map((r) => ({ compraId: compra.id, productoId: r.producto.id, cantidad: r.cantidad, costoUnitario: r.costo.toFixed(2), importe: r.importe.toFixed(2) })),
      { transaction },
    );
    const referencia = `${proveedor.razonSocial} · ${input.comprobante}`;
    for (const r of renglones) {
      await moverStock(r.producto, r.cantidad, { tipo: 'compra', referencia, compraId: compra.id, usuarioId }, transaction);
      await r.producto.update({ costo: r.costo.toFixed(2) }, { transaction });
    }
    await writeAudit({
      accion: 'registrar_compra',
      entidad: 'compra',
      entidadId: compra.id,
      antes: null,
      despues: {
        proveedorId: proveedor.id,
        comprobante: input.comprobante,
        fecha,
        total: compra.total,
        renglones: renglones.map((r) => ({ productoId: r.producto.id, cantidad: r.cantidad, costoUnitario: r.costo.toFixed(2) })),
      },
      transaction,
    });
    return compra.id;
  });
  ok(res, (await listarCompras({ id }))[0], 201);
});
