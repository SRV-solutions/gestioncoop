'use strict';

/**
 * Planes en cuotas que se cobran en la factura de un servicio (ventas a crédito, aporte de capital,
 * otros cargos). Los meses van como número (año × 12 + mes). Cancelar no borra: fija el último mes
 * que cobra.
 */
module.exports = {
  async up(queryInterface, Sequelize) {
    const { INTEGER, SMALLINT, STRING, DATE, DATEONLY, DECIMAL } = Sequelize;
    const now = Sequelize.literal('CURRENT_TIMESTAMP');
    const ref = (model, onDelete = 'RESTRICT') => ({ references: { model, key: 'id' }, onDelete, onUpdate: 'CASCADE' });
    await queryInterface.sequelize.transaction(async (transaction) => {
      const check = (nombre, expr) => queryInterface.sequelize.query(`ALTER TABLE planes_cuotas ADD CONSTRAINT ${nombre} CHECK (${expr})`, { transaction });
      await queryInterface.createTable(
        'planes_cuotas',
        {
          id: { type: INTEGER, autoIncrement: true, primaryKey: true },
          cooperativa_id: { type: INTEGER, allowNull: false, ...ref('cooperativas') },
          servicio_conexion_id: { type: INTEGER, allowNull: false, ...ref('servicios_conexion') },
          tipo: { type: STRING(10), allowNull: false },
          descripcion: { type: STRING(60), allowNull: false },
          importe_total: { type: DECIMAL(14, 2), allowNull: false },
          cuotas: { type: SMALLINT, allowNull: false },
          primer_mes: { type: INTEGER, allowNull: false },
          ultimo_mes: { type: INTEGER, allowNull: true },
          cancelado_el: { type: DATEONLY, allowNull: true },
          motivo_cancelacion: { type: STRING(200), allowNull: true },
          creado_por: { type: INTEGER, allowNull: true, ...ref('usuarios', 'SET NULL') },
          creado_el: { type: DATE, allowNull: false, defaultValue: now },
          actualizado_el: { type: DATE, allowNull: false, defaultValue: now },
        },
        { transaction },
      );
      await check('planes_cuotas_tipo_valido', "tipo IN ('venta','capital','otro')");
      await check('planes_cuotas_importe_valido', 'importe_total > 0');
      await check('planes_cuotas_cuotas_validas', 'cuotas BETWEEN 1 AND 60');
      await check('planes_cuotas_cancelacion', '(cancelado_el IS NULL) = (ultimo_mes IS NULL) AND (cancelado_el IS NULL) = (motivo_cancelacion IS NULL)');
      await queryInterface.addIndex('planes_cuotas', ['servicio_conexion_id'], { name: 'planes_cuotas_servicio_idx', transaction });
      await queryInterface.addIndex('planes_cuotas', ['cooperativa_id', 'primer_mes'], { name: 'planes_cuotas_mes_idx', transaction });
    });
  },

  async down(queryInterface) {
    await queryInterface.dropTable('planes_cuotas');
  },
};
