'use strict';

/**
 * Plano propio de la cooperativa: sus calles y plazas, para las localidades que el mapa base no tiene
 * dibujadas. Va en una columna que el modelo no carga (pesa y se usa solo al abrir un mapa).
 * `demo_version` es de las cooperativas de la demo: qué versión de sus datos de prueba tienen cargada.
 */
module.exports = {
  async up(queryInterface, Sequelize) {
    await queryInterface.addColumn('cooperativas', 'plano_json', { type: Sequelize.JSONB, allowNull: true });
    await queryInterface.addColumn('cooperativas', 'demo_version', { type: Sequelize.INTEGER, allowNull: true });
  },

  async down(queryInterface) {
    await queryInterface.removeColumn('cooperativas', 'demo_version');
    await queryInterface.removeColumn('cooperativas', 'plano_json');
  },
};
