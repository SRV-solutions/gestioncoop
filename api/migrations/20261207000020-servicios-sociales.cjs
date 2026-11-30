'use strict';

/**
 * Servicios sociales: ambulancia y enfermería, banco de sangre, y nichos y cementerio. Se cobran como el
 * sepelio (cuota del titular + una por adherente del grupo familiar), con su propio cuadro tarifario.
 */
const SOCIALES = ['emergencias', 'banco_sangre', 'nichos'];
const RESTRICCIONES = [
  { tabla: 'servicios_conexion', nombre: 'servicios_servicio_valido', antes: ['energia', 'agua', 'internet', 'tv', 'sepelio', 'cloacas', 'telefonia'] },
  { tabla: 'cuadros_tarifarios', nombre: 'cuadros_servicio_valido', antes: ['energia', 'agua', 'sepelio'] },
];

async function admitir(queryInterface, servicios) {
  await queryInterface.sequelize.transaction(async (transaction) => {
    const sql = (text) => queryInterface.sequelize.query(text, { transaction });
    for (const { tabla, nombre, antes } of RESTRICCIONES) {
      const lista = [...antes, ...servicios].map((s) => `'${s}'`).join(',');
      await sql(`ALTER TABLE ${tabla} DROP CONSTRAINT ${nombre}`);
      await sql(`ALTER TABLE ${tabla} ADD CONSTRAINT ${nombre} CHECK (servicio IN (${lista}))`);
    }
  });
}

module.exports = {
  up: (queryInterface) => admitir(queryInterface, SOCIALES),
  // Si ya hay datos de los servicios sociales, la base rechaza volver atrás: no se pierde nada en silencio.
  down: (queryInterface) => admitir(queryInterface, []),
};
