// Vacía los datos de prueba de una cooperativa de la demo, para volver a cargarlos con otra forma
// (otro padrón, otro pueblo). Solo lo usa el seed, y solo con las cooperativas inventadas que
// declaran una `version` de sus datos: nunca con una cooperativa de verdad.
// Queda la cooperativa con su marca y su configuración, sus usuarios (menos los de socios, que se
// fueron con el padrón), sus tarifas, su configuración fiscal y la comisión de SRV. Se va todo lo
// demás: padrón, lecturas, facturas, pagos, cajas, reclamos y el registro de lo que se hizo con ellos.
import { QueryTypes, type Transaction } from 'sequelize';
import { sequelize } from '../db';

/** Lo que se borra, en orden: primero lo que depende de otra tabla. */
const TABLAS = [
  'pasarela_simulada',
  'pago_aplicaciones',
  'pago_items',
  'pagos',
  'intentos_pago',
  'cajas',
  'notificaciones',
  'comprobante_renglones',
  'comprobantes',
  'procesos_facturacion',
  'lectura_fotos',
  'lecturas',
  'periodos',
  'reclamo_fotos',
  'reclamo_eventos',
  'reclamos',
  'cortes_programados',
  'balance_energia',
  'medidores',
  'servicios_conexion',
  'beneficiarios_sepelio',
  'conexiones',
  'intentos_acceso_socio',
  'socios',
  'rutas',
  'zonas',
  'planes',
  'productos',
  'numeradores',
  'alertas',
  'verificaciones_integridad',
  'auditoria',
] as const;

/** Tablas con datos de la cooperativa que el vaciado deja como están. */
export const TABLAS_QUE_QUEDAN = ['usuarios', 'comisiones_srv', 'cooperativa_imagenes', 'config_fiscal', 'cuadros_tarifarios', 'escalones', 'conceptos'] as const;

export async function vaciarDemo(cooperativaId: number, transaction: Transaction): Promise<void> {
  const ejecutar = (sql: string) => sequelize.query(sql, { replacements: { cooperativaId }, type: QueryTypes.RAW, transaction });

  // Referencias cruzadas dentro de lo que se borra: se sueltan antes, para no depender del orden de las filas.
  await ejecutar(`UPDATE intentos_pago SET pago_id = NULL WHERE cooperativa_id = :cooperativaId AND pago_id IS NOT NULL`);
  await ejecutar(`UPDATE pagos SET intento_id = NULL WHERE cooperativa_id = :cooperativaId AND intento_id IS NOT NULL`);
  await ejecutar(`UPDATE comprobantes SET origen_id = NULL WHERE cooperativa_id = :cooperativaId AND origen_id IS NOT NULL`);
  for (const tabla of TABLAS) await ejecutar(`DELETE FROM ${tabla} WHERE cooperativa_id = :cooperativaId`);

  // Usuarios que eran solo de un socio (se crean la primera vez que el socio entra al portal). Los
  // de prueba y los del personal quedan.
  await ejecutar(
    `DELETE FROM usuarios u
     WHERE u.cooperativa_id = :cooperativaId AND u.es_demo = false
       AND EXISTS (SELECT 1 FROM roles_usuario r WHERE r.usuario_id = u.id AND r.rol = 'socio')
       AND NOT EXISTS (SELECT 1 FROM roles_usuario r WHERE r.usuario_id = u.id AND r.rol <> 'socio')`,
  );
}
