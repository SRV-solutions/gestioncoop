'use strict';

/**
 * Panel de SRV: precio por factura según el servicio.
 * - comisiones_srv.precios_servicio: por cada servicio, el monto fijo que paga cada factura de ese servicio
 *   (por ejemplo {"energia":"1000.00","internet":"400.00","sepelio":"0.00"}). El servicio que no figura paga
 *   el fijo general (fijo_por_factura). Un 0 es un servicio bonificado.
 */
module.exports = {
  async up(queryInterface) {
    await queryInterface.sequelize.transaction(async (transaction) => {
      const sql = (text) => queryInterface.sequelize.query(text, { transaction });
      await sql(`ALTER TABLE comisiones_srv ADD COLUMN precios_servicio jsonb NOT NULL DEFAULT '{}'::jsonb`);
      await sql(`ALTER TABLE comisiones_srv ADD CONSTRAINT comisiones_srv_precios_servicio CHECK (jsonb_typeof(precios_servicio) = 'object')`);
    });
  },

  async down(queryInterface) {
    await queryInterface.sequelize.transaction(async (transaction) => {
      const sql = (text) => queryInterface.sequelize.query(text, { transaction });
      await sql(`ALTER TABLE comisiones_srv DROP CONSTRAINT comisiones_srv_precios_servicio`);
      await sql(`ALTER TABLE comisiones_srv DROP COLUMN precios_servicio`);
    });
  },
};
