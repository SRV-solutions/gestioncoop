'use strict';

/**
 * Bloqueo de pantalla del personal de oficina: con la sesión bloqueada no se renueva el acceso hasta
 * que la persona vuelve a escribir su contraseña.
 */
module.exports = {
  async up(queryInterface, Sequelize) {
    await queryInterface.addColumn('sesiones', 'bloqueada_el', { type: Sequelize.DATE, allowNull: true });
  },

  async down(queryInterface) {
    await queryInterface.removeColumn('sesiones', 'bloqueada_el');
  },
};
