// Stock: todo cambio pasa por `moverStock`, que deja el movimiento en el historial con el stock que quedó.
import type { Transaction } from 'sequelize';
import { alicuotaIvaDe, type CompraDetalle, type MovimientoStock, type ProductoDetalle, type ProveedorDetalle, type TipoMovimientoStock } from '../shared';
import { Compra, CompraRenglon, MovimientoStockModel, Producto, Proveedor, Usuario } from '../models';

export const productoDetalle = (p: Producto): ProductoDetalle => ({
  id: p.id,
  nombre: p.nombre,
  precio: Number(p.precio).toFixed(2),
  stock: p.stock ?? null,
  activo: p.activo,
  enMostrador: p.enMostrador,
  unidad: p.unidad,
  stockMinimo: p.stockMinimo ?? null,
  costo: p.costo == null ? null : Number(p.costo).toFixed(2),
  bajoMinimo: p.stock != null && p.stockMinimo != null && p.stock <= p.stockMinimo,
  alicuotaIva: alicuotaIvaDe(p.alicuotaIva ?? '21'),
});

interface Movimiento {
  tipo: TipoMovimientoStock;
  referencia: string;
  compraId?: number;
  pagoId?: number;
  reclamoId?: number;
  usuarioId?: number | null;
}

/**
 * Suma (o resta, si es negativa) `cantidad` al stock del producto y lo anota en el historial. El producto
 * tiene que venir bloqueado (`lock: transaction.LOCK.UPDATE`) en la misma transacción. Un producto sin
 * control de stock no cambia. Quien llama valida antes que alcance: acá un stock negativo es un error.
 */
export async function moverStock(producto: Producto, cantidad: number, mov: Movimiento, transaction: Transaction): Promise<void> {
  if (producto.stock === null) return;
  const stock = producto.stock + cantidad;
  if (stock < 0) throw new Error(`Stock negativo de ${producto.nombre}: hay ${producto.stock}, salen ${-cantidad}`);
  await producto.update({ stock }, { transaction });
  await MovimientoStockModel.create(
    {
      productoId: producto.id,
      tipo: mov.tipo,
      cantidad,
      stockDespues: stock,
      referencia: mov.referencia.slice(0, 160),
      compraId: mov.compraId ?? null,
      pagoId: mov.pagoId ?? null,
      reclamoId: mov.reclamoId ?? null,
      usuarioId: mov.usuarioId ?? null,
    },
    { transaction },
  );
}

/** El primer renglón del historial de un producto nuevo con control de stock. */
export async function stockInicial(producto: Producto, usuarioId: number | null, transaction: Transaction): Promise<void> {
  if (producto.stock === null) return;
  await MovimientoStockModel.create(
    { productoId: producto.id, tipo: 'inicial', cantidad: producto.stock, stockDespues: producto.stock, referencia: 'Alta del producto', usuarioId },
    { transaction },
  );
}

export const proveedorDetalle = (p: Proveedor): ProveedorDetalle => ({
  id: p.id,
  razonSocial: p.razonSocial,
  cuit: p.cuit,
  condicionIva: p.condicionIva,
  telefono: p.telefono ?? null,
  email: p.email ?? null,
  direccion: p.direccion ?? null,
  activo: p.activo,
});

const incluirCompra = [
  { model: Proveedor, as: 'proveedor' },
  { model: Usuario, as: 'autor', attributes: ['nombre'] },
  { model: CompraRenglon, as: 'renglones', include: [{ model: Producto, as: 'producto' }] },
];

/** Las últimas `limit` compras (o una sola, con `id`), la más nueva primero. */
export async function listarCompras(where: { id?: number } = {}, limit = 30): Promise<CompraDetalle[]> {
  const orden: [string, string][] = [
    ['fecha', 'DESC'],
    ['id', 'DESC'],
  ];
  // Primero cuáles (el límite es de compras, no de renglones) y después cada una con sus renglones.
  const ids = (await Compra.findAll({ where, attributes: ['id'], order: orden, limit })).map((c) => c.id);
  if (!ids.length) return [];
  const compras = await Compra.findAll({
    where: { id: ids },
    include: incluirCompra,
    order: [...orden, [{ model: CompraRenglon, as: 'renglones' }, 'id', 'ASC']],
  });
  return compras.map((c) => ({
    id: c.id,
    fecha: c.fecha,
    proveedor: { id: c.proveedor!.id, razonSocial: c.proveedor!.razonSocial },
    comprobante: c.comprobante,
    neto: Number(c.neto).toFixed(2),
    iva: Number(c.iva).toFixed(2),
    total: Number(c.total).toFixed(2),
    nota: c.nota ?? null,
    renglones: (c.renglones ?? []).map((r) => ({
      productoId: r.productoId,
      producto: r.producto!.nombre,
      unidad: r.producto!.unidad,
      cantidad: r.cantidad,
      costoUnitario: Number(r.costoUnitario).toFixed(2),
      importe: Number(r.importe).toFixed(2),
    })),
    registradaPor: c.autor?.nombre ?? null,
  }));
}

export async function movimientosDe(productoId: number): Promise<MovimientoStock[]> {
  const filas = await MovimientoStockModel.findAll({
    where: { productoId },
    include: [{ model: Usuario, as: 'usuario', attributes: ['nombre'] }],
    order: [['id', 'DESC']],
    limit: 200,
  });
  return filas.map((m) => ({
    id: m.id,
    fecha: m.creadoEl.toISOString(),
    tipo: m.tipo,
    cantidad: m.cantidad,
    stockDespues: m.stockDespues,
    referencia: m.referencia,
    usuario: m.usuario?.nombre ?? null,
  }));
}
