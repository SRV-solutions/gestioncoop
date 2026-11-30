'use strict';

/**
 * Lo que marcaba cada medidor al colocarlo y al retirarlo. Con la lectura de colocación, la primera
 * lectura de un medidor nuevo ya tiene consumo; con la de retiro, el último tramo del medidor viejo
 * se cobra en el mes en que se cambió. Los medidores cargados antes no las tienen (quedan vacías).
 */
module.exports = {
  async up(queryInterface) {
    await queryInterface.sequelize.transaction(async (transaction) => {
      const sql = (text) => queryInterface.sequelize.query(text, { transaction });
      await sql('ALTER TABLE medidores ADD COLUMN lectura_inicial numeric(12, 2), ADD COLUMN lectura_final numeric(12, 2)');
      await sql('ALTER TABLE medidores ADD CONSTRAINT medidores_lecturas_validas CHECK (lectura_inicial >= 0 AND lectura_final >= 0)');
      await sql('ALTER TABLE medidores ADD CONSTRAINT medidores_final_al_retirar CHECK (lectura_final IS NULL OR retirado_el IS NOT NULL)');
    });
  },

  async down(queryInterface) {
    await queryInterface.sequelize.transaction(async (transaction) => {
      const sql = (text) => queryInterface.sequelize.query(text, { transaction });
      await sql('ALTER TABLE medidores DROP CONSTRAINT medidores_final_al_retirar, DROP CONSTRAINT medidores_lecturas_validas');
      await sql('ALTER TABLE medidores DROP COLUMN lectura_final, DROP COLUMN lectura_inicial');
    });
  },
};
