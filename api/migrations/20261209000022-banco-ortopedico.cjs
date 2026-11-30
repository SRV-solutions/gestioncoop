'use strict';

/** Banco ortopédico: elementos que la cooperativa presta a sus socios y el registro de cada préstamo. */
module.exports = {
  async up(queryInterface, Sequelize) {
    const { INTEGER, STRING, BOOLEAN, DATE, DATEONLY } = Sequelize;
    const now = Sequelize.literal('CURRENT_TIMESTAMP');
    const ref = (model, onDelete = 'RESTRICT') => ({ references: { model, key: 'id' }, onDelete, onUpdate: 'CASCADE' });
    const cooperativaId = { type: INTEGER, allowNull: false, ...ref('cooperativas') };
    const timestamps = { creado_el: { type: DATE, allowNull: false, defaultValue: now }, actualizado_el: { type: DATE, allowNull: false, defaultValue: now } };
    await queryInterface.sequelize.transaction(async (transaction) => {
      const sql = (text) => queryInterface.sequelize.query(text, { transaction });
      await queryInterface.createTable(
        'elementos_prestamo',
        {
          id: { type: INTEGER, autoIncrement: true, primaryKey: true },
          cooperativa_id: cooperativaId,
          nombre: { type: STRING(80), allowNull: false },
          codigo: { type: STRING(20), allowNull: false },
          activo: { type: BOOLEAN, allowNull: false, defaultValue: true },
          ...timestamps,
        },
        { transaction },
      );
      await queryInterface.addIndex('elementos_prestamo', ['cooperativa_id', 'codigo'], { unique: true, name: 'elementos_codigo_unico', transaction });

      await queryInterface.createTable(
        'prestamos_elementos',
        {
          id: { type: INTEGER, autoIncrement: true, primaryKey: true },
          cooperativa_id: cooperativaId,
          elemento_id: { type: INTEGER, allowNull: false, ...ref('elementos_prestamo') },
          socio_id: { type: INTEGER, allowNull: false, ...ref('socios') },
          desde: { type: DATEONLY, allowNull: false },
          hasta_previsto: { type: DATEONLY, allowNull: true },
          devuelto_el: { type: DATEONLY, allowNull: true },
          nota: { type: STRING(200), allowNull: true },
          creado_por: { type: INTEGER, allowNull: true, ...ref('usuarios', 'SET NULL') },
          ...timestamps,
        },
        { transaction },
      );
      await sql('ALTER TABLE prestamos_elementos ADD CONSTRAINT prestamos_fechas_validas CHECK ((hasta_previsto IS NULL OR hasta_previsto >= desde) AND (devuelto_el IS NULL OR devuelto_el >= desde))');
      // Un elemento está prestado a una sola persona a la vez.
      await sql('CREATE UNIQUE INDEX prestamos_uno_abierto ON prestamos_elementos (elemento_id) WHERE devuelto_el IS NULL');
      await queryInterface.addIndex('prestamos_elementos', ['cooperativa_id', 'socio_id'], { name: 'prestamos_socio_idx', transaction });
    });
  },

  async down(queryInterface) {
    await queryInterface.dropTable('prestamos_elementos');
    await queryInterface.dropTable('elementos_prestamo');
  },
};
