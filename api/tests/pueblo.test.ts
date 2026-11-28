// El pueblo inventado de la demo (Arroyo del Monte): su plano, el padrón que se reparte sobre sus
// calles, el plano propio en la API, las ventas de mostrador del historial y el vaciado de los datos
// de prueba, que no puede tocar nada de otra cooperativa.
import { QueryTypes } from 'sequelize';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { PlanoPropio } from '../src/shared';
import { sequelize } from '../src/db';
import { sellarPendientes, verificarIntegridad } from '../src/lib/integridad';
import { runInCooperativa } from '../src/lib/context';
import { hoy } from '../src/lib/tarifas';
import { callesInventadas } from '../src/seed/calles-inventadas';
import { cargarBalance } from '../src/seed/cargar-balance';
import { cargarPagos, cargarProductos } from '../src/seed/cargar-caja';
import { cargarFacturas } from '../src/seed/cargar-facturas';
import { cargarLecturas } from '../src/seed/cargar-lecturas';
import { cargarPadron } from '../src/seed/cargar-padron';
import { cargarReclamos } from '../src/seed/cargar-reclamos';
import { cargarTarifas } from '../src/seed/cargar-tarifas';
import { generarPadron, PLANES, type PadronGenerado } from '../src/seed/generar-padron';
import { puebloArroyoDelMonte, type PuebloInventado } from '../src/seed/pueblo-inventado';
import { TARIFAS_ARROYO_DEL_MONTE } from '../src/seed/tarifas';
import { TABLAS_QUE_QUEDAN, vaciarDemo } from '../src/seed/vaciar-demo';
import { app, createUser, loginAs, request, resetWorld } from './helpers';

const HOY = hoy();
const OPCIONES = { hogares: 6600, semilla: 7, proporcionUrbana: 0.9, servicios: { agua: 1, aguaEnRural: true, internet: 0.4, tv: false } };

/** ¿El punto cae dentro del contorno? (cruce de rayos; alcanza para una manzana) */
function adentro([x, y]: [number, number], anillo: [number, number][]): boolean {
  let dentro = false;
  for (let i = 0, j = anillo.length - 1; i < anillo.length; j = i++) {
    const [xi, yi] = anillo[i]!;
    const [xj, yj] = anillo[j]!;
    if (yi > y !== yj > y && x < ((xj - xi) * (y - yi)) / (yj - yi) + xi) dentro = !dentro;
  }
  return dentro;
}

describe('el pueblo inventado', () => {
  let pueblo: PuebloInventado;
  let padron: PadronGenerado;
  beforeAll(() => {
    pueblo = puebloArroyoDelMonte();
    padron = generarPadron(pueblo.datos, OPCIONES);
  });

  it('es siempre el mismo', () => {
    expect(JSON.stringify(puebloArroyoDelMonte())).toBe(JSON.stringify(pueblo));
  });

  it('tiene casco, barrios, parajes, plazas y un plano liviano', () => {
    const { datos, plano } = pueblo;
    expect(datos.zonas.filter((z) => z.tipo === 'urbana').length).toBeGreaterThanOrEqual(12);
    expect(datos.zonas.filter((z) => z.tipo === 'rural').length).toBeGreaterThanOrEqual(4);
    expect(new Set(datos.zonas.map((z) => z.nombre)).size).toBe(datos.zonas.length);
    for (const clase of ['ruta', 'avenida', 'calle', 'camino']) expect(plano.calles.some((c) => c.c === clase)).toBe(true);
    expect(plano.verdes.length).toBeGreaterThanOrEqual(4);
    // Cada contorno cierra sobre su primer punto.
    for (const g of [...plano.casco, ...plano.verdes.map((v) => v.g)]) expect(g.at(-1)).toEqual(g[0]);
    // El plano viaja al navegador cada vez que se abre un mapa.
    expect(JSON.stringify(plano).length).toBeLessThan(40_000);
    expect(plano.nombre).toBe('Arroyo del Monte');
  });

  it('entran las 6.600 conexiones: todas con luz y agua, algunas con internet y sepelio, ninguna con TV', () => {
    expect(padron.conexiones).toHaveLength(6600);
    const con = (servicio: string) => padron.conexiones.filter((c) => c.servicios.some((s) => s.servicio === servicio)).length;
    expect(con('energia')).toBe(6600);
    expect(con('agua')).toBe(6600);
    expect(con('tv')).toBe(0);
    expect(con('internet')).toBeGreaterThan(1800);
    expect(con('internet')).toBeLessThan(3000);
    expect(con('sepelio')).toBeGreaterThan(2400);
    // Unas 18.000 personas: los hogares de familia, a 2,99 por hogar (Misiones, Censo 2022).
    const familias = padron.conexiones.filter((c) => c.servicios[0]!.categoria === 'residencial' || c.servicios[0]!.categoria === 'rural').length;
    expect(Math.round(familias * 2.99)).toBeGreaterThan(16_500);
    expect(Math.round(familias * 2.99)).toBeLessThan(19_500);
    // Todas las zonas tienen casas, y ninguna ruta de lectura es inmanejable.
    for (const [i, z] of padron.zonas.entries()) {
      const casas = padron.conexiones.filter((c) => c.zona === i).length;
      expect(casas, z.nombre).toBeGreaterThan(50);
      expect(casas, z.nombre).toBeLessThan(700);
    }
  });

  it('ninguna casa queda adentro de una plaza ni repite dirección', () => {
    for (const v of pueblo.plano.verdes) {
      expect(padron.conexiones.filter((c) => adentro([c.lng, c.lat], v.g)), v.n ?? '').toHaveLength(0);
    }
    expect(new Set(padron.conexiones.map((c) => c.direccion)).size).toBeGreaterThan(6600 * 0.97);
  });

  it('las opciones de servicios no cambian el padrón de quien no las usa', () => {
    const base = { hogares: 60, semilla: 5 };
    const explicito = generarPadron(callesInventadas(), { ...base, servicios: { agua: 0.86, aguaEnRural: false, internet: 0.5, tv: true, sepelio: 0.53 } });
    expect(JSON.stringify(explicito)).toBe(JSON.stringify(generarPadron(callesInventadas(), base)));
  });
});

describe('plano propio y vaciado de la demo', () => {
  let w: Awaited<ReturnType<typeof resetWorld>>;
  let plano: PlanoPropio;
  const cuentas = async (cooperativaId: number): Promise<Record<string, number>> => {
    const tablas = await sequelize.query<{ table_name: string }>(
      `SELECT table_name FROM information_schema.columns WHERE table_schema = 'public' AND column_name = 'cooperativa_id' ORDER BY table_name`,
      { type: QueryTypes.SELECT },
    );
    const out: Record<string, number> = {};
    for (const { table_name } of tablas) {
      const [fila] = await sequelize.query<{ n: string }>(`SELECT count(*) AS n FROM "${table_name}" WHERE cooperativa_id = :cooperativaId`, { replacements: { cooperativaId }, type: QueryTypes.SELECT });
      out[table_name] = Number(fila!.n);
    }
    return out;
  };

  beforeAll(async () => {
    w = await resetWorld();
    plano = puebloArroyoDelMonte().plano;
    await createUser({ cooperativaId: w.a.id, email: 'operario@a.test', roles: ['operario'] });
    for (const [coop, semilla] of [[w.a, 7], [w.b, 8]] as const) {
      await cargarPadron(generarPadron(callesInventadas(), { hogares: 40, semilla }), {
        cooperativaId: coop.id,
        planes: [{ servicio: 'internet', nombre: PLANES.internet50, precio: '20000.00' }, { servicio: 'internet', nombre: PLANES.internet100, precio: '30000.00' }, { servicio: 'tv', nombre: PLANES.tv, precio: '15000.00' }],
      });
      await cargarTarifas(coop.id, TARIFAS_ARROYO_DEL_MONTE);
      await cargarLecturas(coop.id, { hoy: HOY, semilla, avance: [0.5, 0] });
      await cargarFacturas(coop.id, { semilla });
      await cargarProductos(coop.id, [
        { nombre: 'Garrafa de 10 kg', precio: '18000.00', stock: 50 },
        { nombre: 'Cilindro de 45 kg', precio: '80000.00', stock: 5 },
        { nombre: 'Reconexión del servicio', precio: '12000.00', stock: null },
      ]);
      await cargarPagos(coop.id, { semilla, ventasPorDia: coop.id === w.a.id ? 4 : undefined });
      await cargarReclamos(coop.id, { semilla, hoy: HOY, cantidad: 10 });
      await cargarBalance(coop.id, { semilla, generacionPropia: false });
      await sellarPendientes(coop.id);
    }
  }, 180_000);
  afterAll(() => sequelize.close());

  it('las ventas de mostrador del historial: recibo sin socio, con su renglón, y la cadena de recibos da bien', async () => {
    const ventas = await sequelize.query<{ pagos: string; importe: string; renglones: string; productos: string }>(
      `SELECT count(DISTINCT p.id) AS pagos, sum(p.importe) AS importe, sum(i.importe) AS renglones, count(DISTINCT i.descripcion) AS productos
       FROM pagos p JOIN pago_items i ON i.pago_id = p.id WHERE p.cooperativa_id = :a AND p.socio_id IS NULL`,
      { replacements: { a: w.a.id }, type: QueryTypes.SELECT },
    );
    expect(Number(ventas[0]!.pagos)).toBeGreaterThan(300);
    expect(ventas[0]!.importe).toBe(ventas[0]!.renglones);
    // Solo lo que tiene stock (la reconexión no es una venta de mostrador de todos los días).
    expect(Number(ventas[0]!.productos)).toBe(2);
    // La otra cooperativa no pidió ventas.
    const [otra] = await sequelize.query<{ n: string }>(`SELECT count(*) AS n FROM pago_items WHERE cooperativa_id = :b`, { replacements: { b: w.b.id }, type: QueryTypes.SELECT });
    expect(Number(otra!.n)).toBe(0);
    // Los recibos quedaron numerados sin saltos y sellados.
    const { problemas } = await runInCooperativa(w.a.id, () => verificarIntegridad());
    expect(problemas).toEqual([]);
  });

  it('GET /plano: null sin plano propio; con plano, lo ve cualquiera de esa cooperativa y nadie de otra', async () => {
    const operario = await loginAs('operario@a.test');
    const sin = await operario.get('/api/v1/plano');
    expect(sin.status).toBe(200);
    expect(sin.body.data).toBeNull();

    await sequelize.query(`UPDATE cooperativas SET plano_json = CAST(:plano AS jsonb) WHERE id = :a`, { replacements: { a: w.a.id, plano: JSON.stringify(plano) } });
    const con = await operario.get('/api/v1/plano');
    expect(con.body.data.nombre).toBe('Arroyo del Monte');
    expect(con.body.data.calles).toHaveLength(plano.calles.length);
    const admin = await loginAs('admin@a.test');
    expect((await admin.get('/api/v1/plano')).body.data.verdes).toHaveLength(plano.verdes.length);

    const deOtra = await loginAs('admin@b.test');
    expect((await deOtra.get('/api/v1/plano')).body.data).toBeNull();
    expect((await request(app).get('/api/v1/plano')).status).toBe(401);
  });

  it('vaciar la demo borra todo lo operativo de esa cooperativa y nada de la otra', async () => {
    // Un socio que entró alguna vez al portal: su usuario se va con el padrón. El personal queda.
    const usuarioSocio = await createUser({ cooperativaId: w.a.id, email: 'vecino@a.test', roles: ['socio'] });
    await sequelize.query(`UPDATE socios SET usuario_id = :u WHERE id = (SELECT min(id) FROM socios WHERE cooperativa_id = :a)`, { replacements: { u: usuarioSocio.id, a: w.a.id } });
    const antesA = await cuentas(w.a.id);
    const antesB = await cuentas(w.b.id);
    for (const tabla of ['socios', 'conexiones', 'lecturas', 'comprobantes', 'pagos', 'pago_items', 'cajas', 'reclamos', 'periodos', 'numeradores']) expect(antesA[tabla], tabla).toBeGreaterThan(0);

    await sequelize.transaction((transaction) => vaciarDemo(w.a.id, transaction));

    const despuesA = await cuentas(w.a.id);
    for (const [tabla, n] of Object.entries(despuesA)) {
      if ((TABLAS_QUE_QUEDAN as readonly string[]).includes(tabla)) continue;
      expect(n, `quedaron filas en ${tabla}`).toBe(0);
    }
    expect(despuesA.cuadros_tarifarios).toBe(antesA.cuadros_tarifarios);
    expect(despuesA.conceptos).toBe(antesA.conceptos);
    // Se fue solo el usuario del socio.
    expect(despuesA.usuarios).toBe(antesA.usuarios! - 1);
    expect(await cuentas(w.b.id)).toEqual(antesB);

    // Y se puede volver a cargar encima, con otro padrón, sin que choque nada.
    await cargarPadron(generarPadron(callesInventadas(), { hogares: 30, semilla: 99, servicios: { agua: 1, aguaEnRural: true, tv: false } }), {
      cooperativaId: w.a.id,
      planes: [{ servicio: 'internet', nombre: PLANES.internet50, precio: '20000.00' }, { servicio: 'internet', nombre: PLANES.internet100, precio: '30000.00' }],
    });
    await cargarLecturas(w.a.id, { hoy: HOY, semilla: 99, avance: [1, 0.5] });
    const facturas = await cargarFacturas(w.a.id, { semilla: 99 });
    expect(facturas!.facturas).toBeGreaterThan(300);
    await cargarPagos(w.a.id, { semilla: 99 });
    await sellarPendientes(w.a.id);
    const { problemas } = await runInCooperativa(w.a.id, () => verificarIntegridad());
    expect(problemas).toEqual([]);
  }, 120_000);
});
