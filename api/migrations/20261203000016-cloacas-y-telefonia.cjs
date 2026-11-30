'use strict';

/**
 * Dos servicios nuevos, que se cobran con el abono de un plan: cloacas y telefonía fija.
 * La base los admite en una conexión, en un reclamo y en un corte programado.
 * (Planes, comprobantes y conceptos no restringen el servicio: lo valida la aplicación con su catálogo.)
 */
const ANTES = {
  conexion: ['energia', 'agua', 'internet', 'tv', 'sepelio'],
  reclamo: ['energia', 'agua', 'internet', 'tv', 'administrativo'],
  corte: ['energia', 'agua', 'internet', 'tv'],
};
const NUEVOS = ['cloacas', 'telefonia'];

const RESTRICCIONES = [
  { tabla: 'servicios_conexion', nombre: 'servicios_servicio_valido', antes: ANTES.conexion },
  { tabla: 'reclamos', nombre: 'reclamos_servicio_valido', antes: ANTES.reclamo },
  { tabla: 'cortes_programados', nombre: 'cortes_servicio_valido', antes: ANTES.corte },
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
  up: (queryInterface) => admitir(queryInterface, NUEVOS),
  // Si ya hay datos de los servicios nuevos, la base rechaza volver atrás: no se pierde nada en silencio.
  down: (queryInterface) => admitir(queryInterface, []),
};
