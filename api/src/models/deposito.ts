// Compras y depósito (fase 3): proveedores, compras con sus renglones y el historial de stock.
import { DataTypes, Model, type CreationOptional, type ForeignKey, type InferAttributes, type InferCreationAttributes, type NonAttribute } from 'sequelize';
import type { CondicionIva, TipoMovimientoStock } from '../shared';
import { sequelize } from '../db';
import { Usuario } from './core';
import { Pago, Producto } from './caja';
import { Reclamo } from './portal';

const id = { type: DataTypes.INTEGER, autoIncrement: true, primaryKey: true } as const;
const cooperativaId = { type: DataTypes.INTEGER, allowNull: false } as const;

export class Proveedor extends Model<InferAttributes<Proveedor>, InferCreationAttributes<Proveedor>> {
  declare id: CreationOptional<number>;
  declare cooperativaId: CreationOptional<number>;
  declare razonSocial: string;
  declare cuit: string;
  declare condicionIva: CondicionIva;
  declare telefono: CreationOptional<string | null>;
  declare email: CreationOptional<string | null>;
  declare direccion: CreationOptional<string | null>;
  declare activo: CreationOptional<boolean>;
  declare creadoEl: CreationOptional<Date>;
  declare actualizadoEl: CreationOptional<Date>;
}

Proveedor.init(
  {
    id,
    cooperativaId,
    razonSocial: { type: DataTypes.STRING(120), allowNull: false },
    cuit: { type: DataTypes.STRING(11), allowNull: false },
    condicionIva: { type: DataTypes.STRING(24), allowNull: false },
    telefono: { type: DataTypes.STRING(40), allowNull: true },
    email: { type: DataTypes.STRING(200), allowNull: true },
    direccion: { type: DataTypes.STRING(200), allowNull: true },
    activo: { type: DataTypes.BOOLEAN, allowNull: false, defaultValue: true },
    creadoEl: DataTypes.DATE,
    actualizadoEl: DataTypes.DATE,
  },
  { sequelize, tableName: 'proveedores' },
);

/** Una factura o remito de un proveedor. Suma stock al registrarse; no se edita. */
export class Compra extends Model<InferAttributes<Compra>, InferCreationAttributes<Compra>> {
  declare id: CreationOptional<number>;
  declare cooperativaId: CreationOptional<number>;
  declare proveedorId: ForeignKey<Proveedor['id']>;
  declare fecha: string;
  declare comprobante: string;
  /** DECIMAL: Postgres lo devuelve como texto. */
  declare neto: string;
  declare iva: string;
  declare total: string;
  declare nota: CreationOptional<string | null>;
  declare creadoPor: CreationOptional<number | null>;
  declare creadoEl: CreationOptional<Date>;
  declare actualizadoEl: CreationOptional<Date>;

  declare proveedor?: NonAttribute<Proveedor>;
  declare renglones?: NonAttribute<CompraRenglon[]>;
  declare autor?: NonAttribute<Usuario | null>;
}

Compra.init(
  {
    id,
    cooperativaId,
    proveedorId: { type: DataTypes.INTEGER, allowNull: false },
    fecha: { type: DataTypes.DATEONLY, allowNull: false },
    comprobante: { type: DataTypes.STRING(60), allowNull: false },
    neto: { type: DataTypes.DECIMAL(14, 2), allowNull: false },
    iva: { type: DataTypes.DECIMAL(14, 2), allowNull: false },
    total: { type: DataTypes.DECIMAL(14, 2), allowNull: false },
    nota: { type: DataTypes.STRING(200), allowNull: true },
    creadoPor: { type: DataTypes.INTEGER, allowNull: true },
    creadoEl: DataTypes.DATE,
    actualizadoEl: DataTypes.DATE,
  },
  { sequelize, tableName: 'compras' },
);

export class CompraRenglon extends Model<InferAttributes<CompraRenglon>, InferCreationAttributes<CompraRenglon>> {
  declare id: CreationOptional<number>;
  declare cooperativaId: CreationOptional<number>;
  declare compraId: ForeignKey<Compra['id']>;
  declare productoId: ForeignKey<Producto['id']>;
  declare cantidad: number;
  declare costoUnitario: string;
  declare importe: string;
  declare creadoEl: CreationOptional<Date>;
  declare actualizadoEl: CreationOptional<Date>;

  declare producto?: NonAttribute<Producto>;
}

CompraRenglon.init(
  {
    id,
    cooperativaId,
    compraId: { type: DataTypes.INTEGER, allowNull: false },
    productoId: { type: DataTypes.INTEGER, allowNull: false },
    cantidad: { type: DataTypes.INTEGER, allowNull: false },
    costoUnitario: { type: DataTypes.DECIMAL(14, 2), allowNull: false },
    importe: { type: DataTypes.DECIMAL(14, 2), allowNull: false },
    creadoEl: DataTypes.DATE,
    actualizadoEl: DataTypes.DATE,
  },
  { sequelize, tableName: 'compra_renglones' },
);

/** Cada entrada o salida de stock, con el stock que quedó. No se edita ni se borra. */
export class MovimientoStockModel extends Model<InferAttributes<MovimientoStockModel>, InferCreationAttributes<MovimientoStockModel>> {
  declare id: CreationOptional<number>;
  declare cooperativaId: CreationOptional<number>;
  declare productoId: ForeignKey<Producto['id']>;
  declare tipo: TipoMovimientoStock;
  declare cantidad: number;
  declare stockDespues: number;
  declare referencia: string;
  declare compraId: CreationOptional<ForeignKey<Compra['id']> | null>;
  declare pagoId: CreationOptional<ForeignKey<Pago['id']> | null>;
  declare reclamoId: CreationOptional<ForeignKey<Reclamo['id']> | null>;
  declare usuarioId: CreationOptional<number | null>;
  declare creadoEl: CreationOptional<Date>;
  declare actualizadoEl: CreationOptional<Date>;

  declare usuario?: NonAttribute<Usuario | null>;
}

MovimientoStockModel.init(
  {
    id,
    cooperativaId,
    productoId: { type: DataTypes.INTEGER, allowNull: false },
    tipo: { type: DataTypes.STRING(12), allowNull: false },
    cantidad: { type: DataTypes.INTEGER, allowNull: false },
    stockDespues: { type: DataTypes.INTEGER, allowNull: false },
    referencia: { type: DataTypes.STRING(160), allowNull: false },
    compraId: { type: DataTypes.INTEGER, allowNull: true },
    pagoId: { type: DataTypes.INTEGER, allowNull: true },
    reclamoId: { type: DataTypes.INTEGER, allowNull: true },
    usuarioId: { type: DataTypes.INTEGER, allowNull: true },
    creadoEl: DataTypes.DATE,
    actualizadoEl: DataTypes.DATE,
  },
  { sequelize, modelName: 'MovimientoStock', tableName: 'movimientos_stock' },
);

Compra.belongsTo(Proveedor, { foreignKey: 'proveedorId', as: 'proveedor' });
Compra.belongsTo(Usuario, { foreignKey: 'creadoPor', as: 'autor' });
Compra.hasMany(CompraRenglon, { foreignKey: 'compraId', as: 'renglones', onDelete: 'CASCADE' });
CompraRenglon.belongsTo(Producto, { foreignKey: 'productoId', as: 'producto' });
MovimientoStockModel.belongsTo(Usuario, { foreignKey: 'usuarioId', as: 'usuario' });
