'use strict';

/** Baja de un adherente de sepelio: deja de contar en la cuota desde el mes siguiente a la fecha. */
module.exports = {
  async up(queryInterface) {
    await queryInterface.sequelize.transaction(async (transaction) => {
      const sql = (text) => queryInterface.sequelize.query(text, { transaction });
      await sql('ALTER TABLE beneficiarios_sepelio ADD COLUMN baja_el date');
      await sql('ALTER TABLE beneficiarios_sepelio ADD CONSTRAINT beneficiarios_baja_valida CHECK (baja_el IS NULL OR baja_el >= alta_el)');
    });
  },

  async down(queryInterface) {
    await queryInterface.sequelize.transaction(async (transaction) => {
      const sql = (text) => queryInterface.sequelize.query(text, { transaction });
      await sql('ALTER TABLE beneficiarios_sepelio DROP CONSTRAINT beneficiarios_baja_valida');
      await sql('ALTER TABLE beneficiarios_sepelio DROP COLUMN baja_el');
    });
  },
};
