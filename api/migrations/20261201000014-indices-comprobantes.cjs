'use strict';

/**
 * Índices por conexión y por servicio en los comprobantes. La base los usa cada vez que controla que
 * no queden comprobantes de una conexión o de un servicio que se borra: sin ellos, con cientos de
 * miles de comprobantes, vaciar los datos de prueba de una cooperativa grande tarda horas. También
 * sirven para traer los comprobantes de una conexión (el índice único por servicio y mes es parcial:
 * solo cubre las facturas vigentes).
 */
module.exports = {
  async up(queryInterface) {
    await queryInterface.addIndex('comprobantes', ['conexion_id'], { name: 'comprobantes_conexion_idx' });
    await queryInterface.addIndex('comprobantes', ['servicio_conexion_id'], { name: 'comprobantes_servicio_idx' });
  },

  async down(queryInterface) {
    await queryInterface.removeIndex('comprobantes', 'comprobantes_servicio_idx');
    await queryInterface.removeIndex('comprobantes', 'comprobantes_conexion_idx');
  },
};
