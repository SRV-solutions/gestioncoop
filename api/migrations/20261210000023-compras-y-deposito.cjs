'use strict';

/**
 * Compras y depósito: materiales que no se venden en la caja, proveedores, compras que suman stock y el
 * historial de cada movimiento de stock. Los productos que ya llevaban stock arrancan su historial con
 * un movimiento «inicial» por lo que tienen hoy.
 */
module.exports = {
  async up(queryInterface, Sequelize) {
    const { INTEGER, STRING, BOOLEAN, DATE, DATEONLY, DECIMAL } = Sequelize;
    const now = Sequelize.literal('CURRENT_TIMESTAMP');
    const ref = (model, onDelete = 'RESTRICT') => ({ references: { model, key: 'id' }, onDelete, onUpdate: 'CASCADE' });
    const cooperativaId = { type: INTEGER, allowNull: false, ...ref('cooperativas') };
    const timestamps = { creado_el: { type: DATE, allowNull: false, defaultValue: now }, actualizado_el: { type: DATE, allowNull: false, defaultValue: now } };
    await queryInterface.sequelize.transaction(async (transaction) => {
      const sql = (text) => queryInterface.sequelize.query(text, { transaction });

      await queryInterface.addColumn('productos', 'en_mostrador', { type: BOOLEAN, allowNull: false, defaultValue: true }, { transaction });
      await queryInterface.addColumn('productos', 'unidad', { type: STRING(12), allowNull: false, defaultValue: 'u' }, { transaction });
      await queryInterface.addColumn('productos', 'stock_minimo', { type: INTEGER, allowNull: true }, { transaction });
      await queryInterface.addColumn('productos', 'costo', { type: DECIMAL(14, 2), allowNull: true }, { transaction });
      await sql('ALTER TABLE productos ADD CONSTRAINT productos_minimo_valido CHECK (stock_minimo IS NULL OR (stock_minimo >= 0 AND stock IS NOT NULL))');

      await queryInterface.createTable(
        'proveedores',
        {
          id: { type: INTEGER, autoIncrement: true, primaryKey: true },
          cooperativa_id: cooperativaId,
          razon_social: { type: STRING(120), allowNull: false },
          cuit: { type: STRING(11), allowNull: false },
          condicion_iva: { type: STRING(24), allowNull: false },
          telefono: { type: STRING(40), allowNull: true },
          email: { type: STRING(200), allowNull: true },
          direccion: { type: STRING(200), allowNull: true },
          activo: { type: BOOLEAN, allowNull: false, defaultValue: true },
          ...timestamps,
        },
        { transaction },
      );
      await queryInterface.addIndex('proveedores', ['cooperativa_id', 'cuit'], { unique: true, name: 'proveedores_cuit_unico', transaction });

      await queryInterface.createTable(
        'compras',
        {
          id: { type: INTEGER, autoIncrement: true, primaryKey: true },
          cooperativa_id: cooperativaId,
          proveedor_id: { type: INTEGER, allowNull: false, ...ref('proveedores') },
          fecha: { type: DATEONLY, allowNull: false },
          comprobante: { type: STRING(60), allowNull: false },
          neto: { type: DECIMAL(14, 2), allowNull: false },
          iva: { type: DECIMAL(14, 2), allowNull: false, defaultValue: 0 },
          total: { type: DECIMAL(14, 2), allowNull: false },
          nota: { type: STRING(200), allowNull: true },
          creado_por: { type: INTEGER, allowNull: true, ...ref('usuarios', 'SET NULL') },
          ...timestamps,
        },
        { transaction },
      );
      await sql('ALTER TABLE compras ADD CONSTRAINT compras_importes_validos CHECK (neto >= 0 AND iva >= 0 AND total = neto + iva)');
      await queryInterface.addIndex('compras', ['cooperativa_id', 'fecha'], { name: 'compras_fecha_idx', transaction });

      await queryInterface.createTable(
        'compra_renglones',
        {
          id: { type: INTEGER, autoIncrement: true, primaryKey: true },
          cooperativa_id: cooperativaId,
          compra_id: { type: INTEGER, allowNull: false, ...ref('compras', 'CASCADE') },
          producto_id: { type: INTEGER, allowNull: false, ...ref('productos') },
          cantidad: { type: INTEGER, allowNull: false },
          costo_unitario: { type: DECIMAL(14, 2), allowNull: false },
          importe: { type: DECIMAL(14, 2), allowNull: false },
          ...timestamps,
        },
        { transaction },
      );
      await sql('ALTER TABLE compra_renglones ADD CONSTRAINT compra_renglones_validos CHECK (cantidad > 0 AND costo_unitario >= 0 AND importe >= 0)');

      await queryInterface.createTable(
        'movimientos_stock',
        {
          id: { type: INTEGER, autoIncrement: true, primaryKey: true },
          cooperativa_id: cooperativaId,
          producto_id: { type: INTEGER, allowNull: false, ...ref('productos') },
          tipo: { type: STRING(12), allowNull: false },
          cantidad: { type: INTEGER, allowNull: false },
          stock_despues: { type: INTEGER, allowNull: false },
          referencia: { type: STRING(160), allowNull: false },
          compra_id: { type: INTEGER, allowNull: true, ...ref('compras', 'SET NULL') },
          pago_id: { type: INTEGER, allowNull: true, ...ref('pagos', 'SET NULL') },
          reclamo_id: { type: INTEGER, allowNull: true, ...ref('reclamos', 'SET NULL') },
          usuario_id: { type: INTEGER, allowNull: true, ...ref('usuarios', 'SET NULL') },
          ...timestamps,
        },
        { transaction },
      );
      await sql(
        "ALTER TABLE movimientos_stock ADD CONSTRAINT movimientos_validos CHECK (stock_despues >= 0 AND (cantidad <> 0 OR tipo = 'inicial') AND tipo IN ('inicial', 'compra', 'venta', 'anulacion', 'ajuste', 'consumo'))",
      );
      await queryInterface.addIndex('movimientos_stock', ['cooperativa_id', 'producto_id', 'id'], { name: 'movimientos_producto_idx', transaction });

      await sql(`INSERT INTO movimientos_stock (cooperativa_id, producto_id, tipo, cantidad, stock_despues, referencia)
                 SELECT cooperativa_id, id, 'inicial', stock, stock, 'Lo que había al empezar el historial'
                 FROM productos WHERE stock IS NOT NULL`);
    });
  },

  async down(queryInterface) {
    await queryInterface.sequelize.transaction(async (transaction) => {
      await queryInterface.dropTable('movimientos_stock', { transaction });
      await queryInterface.dropTable('compra_renglones', { transaction });
      await queryInterface.dropTable('compras', { transaction });
      await queryInterface.dropTable('proveedores', { transaction });
      await queryInterface.sequelize.query('ALTER TABLE productos DROP CONSTRAINT productos_minimo_valido', { transaction });
      for (const c of ['costo', 'stock_minimo', 'unidad', 'en_mostrador']) await queryInterface.removeColumn('productos', c, { transaction });
    });
  },
};
