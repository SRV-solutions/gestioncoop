'use strict';

/**
 * Factura de mostrador: lo que se vende en la caja sale con su factura, en el mismo talonario que las
 * facturas del mes (ARCA numera por punto de venta y tipo). Una factura de mostrador no es de ningún
 * servicio (`servicio` vacío), puede no tener socio (consumidor final sin identificar) y lleva el cobro
 * que la pagó. Cada producto tiene su alícuota de IVA.
 */
module.exports = {
  async up(queryInterface, Sequelize) {
    const { INTEGER, DECIMAL } = Sequelize;
    await queryInterface.sequelize.transaction(async (transaction) => {
      const sql = (text) => queryInterface.sequelize.query(text, { transaction });

      await queryInterface.addColumn('productos', 'alicuota_iva', { type: DECIMAL(5, 2), allowNull: false, defaultValue: 21 }, { transaction });
      await sql('ALTER TABLE productos ADD CONSTRAINT productos_alicuota_valida CHECK (alicuota_iva IN (10.5, 21, 27))');

      await sql('ALTER TABLE comprobantes ALTER COLUMN servicio DROP NOT NULL');
      await sql('ALTER TABLE comprobantes ALTER COLUMN socio_id DROP NOT NULL');
      await sql('ALTER TABLE comprobante_renglones ALTER COLUMN servicio DROP NOT NULL');
      await queryInterface.addColumn(
        'comprobantes',
        'pago_id',
        { type: INTEGER, allowNull: true, references: { model: 'pagos', key: 'id' }, onDelete: 'RESTRICT', onUpdate: 'CASCADE' },
        { transaction },
      );
      // Sin servicio solo lo de mostrador: la factura sale de un cobro; la nota de crédito, de esa factura.
      await sql(`ALTER TABLE comprobantes ADD CONSTRAINT comprobantes_socio_si_servicio CHECK (servicio IS NULL OR socio_id IS NOT NULL)`);
      await sql(
        `ALTER TABLE comprobantes ADD CONSTRAINT comprobantes_mostrador_valido CHECK (
           servicio IS NOT NULL
           OR (tipo = 'factura' AND pago_id IS NOT NULL)
           OR (tipo = 'nota_credito' AND origen_id IS NOT NULL AND pago_id IS NULL))`,
      );
      await sql(`ALTER TABLE comprobantes ADD CONSTRAINT comprobantes_cobro_solo_mostrador CHECK (pago_id IS NULL OR (servicio IS NULL AND tipo = 'factura'))`);
      // Un cobro, una factura de mostrador.
      await sql(`CREATE UNIQUE INDEX comprobantes_pago_unico ON comprobantes (pago_id) WHERE pago_id IS NOT NULL`);
    });
  },

  async down(queryInterface) {
    await queryInterface.sequelize.transaction(async (transaction) => {
      const sql = (text) => queryInterface.sequelize.query(text, { transaction });
      const [[{ n }]] = await sql(`SELECT count(*)::int AS n FROM comprobantes WHERE servicio IS NULL`);
      if (n > 0) throw new Error(`Hay ${n} comprobantes de mostrador: no se puede volver atrás sin perderlos.`);
      await sql('DROP INDEX IF EXISTS comprobantes_pago_unico');
      await sql('ALTER TABLE comprobantes DROP CONSTRAINT comprobantes_cobro_solo_mostrador');
      await sql('ALTER TABLE comprobantes DROP CONSTRAINT comprobantes_mostrador_valido');
      await sql('ALTER TABLE comprobantes DROP CONSTRAINT comprobantes_socio_si_servicio');
      await queryInterface.removeColumn('comprobantes', 'pago_id', { transaction });
      await sql('ALTER TABLE comprobante_renglones ALTER COLUMN servicio SET NOT NULL');
      await sql('ALTER TABLE comprobantes ALTER COLUMN socio_id SET NOT NULL');
      await sql('ALTER TABLE comprobantes ALTER COLUMN servicio SET NOT NULL');
      await sql('ALTER TABLE productos DROP CONSTRAINT productos_alicuota_valida');
      await queryInterface.removeColumn('productos', 'alicuota_iva', { transaction });
    });
  },
};
