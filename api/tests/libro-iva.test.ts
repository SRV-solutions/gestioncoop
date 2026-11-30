// Libro IVA Digital de ARCA, ventas: los dos archivos de texto con el diseño de registro oficial
// (LIBRO_IVA_DIGITAL_VENTAS_CBTE, 266 posiciones, y LIBRO_IVA_DIGITAL_VENTAS_ALICUOTAS, 62).
import { QueryTypes } from 'sequelize';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { sequelize } from '../src/db';
import { registroAlicuotas, registroVenta, type VentaLibro } from '../src/lib/libro-iva';
import { sellarPendientes } from '../src/lib/integridad';
import { hoy } from '../src/lib/tarifas';
import { callesInventadas } from '../src/seed/calles-inventadas';
import { cargarFacturas } from '../src/seed/cargar-facturas';
import { cargarLecturas } from '../src/seed/cargar-lecturas';
import { cargarPadron } from '../src/seed/cargar-padron';
import { cargarTarifas } from '../src/seed/cargar-tarifas';
import { generarPadron } from '../src/seed/generar-padron';
import { TARIFAS_ARROYO_DEL_MONTE } from '../src/seed/tarifas';
import { loginAs, resetWorld } from './helpers';

/** El campo `n` de un registro, con las posiciones (desde, hasta) del diseño de ARCA. */
const campo = (registro: string, desde: number, hasta: number) => registro.slice(desde - 1, hasta);

const FACTURA_B: VentaLibro = {
  fecha: '2026-11-10',
  tipo: 'factura',
  letra: 'B',
  puntoVenta: 1,
  numero: 1234,
  tipoDoc: 'DNI',
  nroDoc: '30123456',
  nombre: 'Benítez, Rosa Inés',
  venceEl: '2026-11-25',
  importes: {
    ImpTotal: '14520.00',
    ImpTotConc: '300.00',
    ImpNeto: '11500.00',
    ImpOpEx: '0.00',
    ImpTrib: '305.00',
    ImpIVA: '2415.00',
    iva: [{ Id: 5, BaseImp: '11500.00', Importe: '2415.00' }],
    tributos: [
      { Id: 3, Desc: 'Alumbrado público', BaseImp: '11500.00', Alic: '0', Importe: '200.00' },
      { Id: 4, Desc: 'Interno', BaseImp: '11500.00', Alic: '0', Importe: '105.00' },
    ],
  },
};

describe('registro de un comprobante (266 posiciones)', () => {
  const r = registroVenta(FACTURA_B);

  it('mide 266 y cada campo está donde dice el diseño', () => {
    expect(r).toHaveLength(266);
    expect(campo(r, 1, 8)).toBe('20261110');
    expect(campo(r, 9, 11)).toBe('006'); // factura B
    expect(campo(r, 12, 16)).toBe('00001');
    expect(campo(r, 17, 36)).toBe('00000000000000001234');
    expect(campo(r, 37, 56)).toBe('00000000000000001234');
    expect(campo(r, 57, 58)).toBe('96'); // DNI
    expect(campo(r, 59, 78)).toBe('00000000000030123456');
    expect(campo(r, 79, 108)).toBe('Benítez, Rosa Inés            ');
    expect(campo(r, 109, 123)).toBe('000000001452000'); // total, 13 enteros y 2 decimales sin punto
    expect(campo(r, 124, 138)).toBe('000000000030000'); // no gravado
    expect(campo(r, 139, 153)).toBe('000000000000000'); // percepción a no categorizados
    expect(campo(r, 154, 168)).toBe('000000000000000'); // exento
    expect(campo(r, 169, 213)).toBe('0'.repeat(45)); // percepciones nacionales, de ingresos brutos y municipales
    expect(campo(r, 214, 228)).toBe('000000000010500'); // impuestos internos
    expect(campo(r, 229, 231)).toBe('PES');
    expect(campo(r, 232, 241)).toBe('0001000000'); // tipo de cambio 1, con 6 decimales
    expect(campo(r, 242, 242)).toBe('1'); // una alícuota
    expect(campo(r, 243, 243)).toBe('0'); // código de operación: no corresponde
    expect(campo(r, 244, 258)).toBe('000000000020000'); // otros tributos (la tasa municipal)
    expect(campo(r, 259, 266)).toBe('20261125'); // vencimiento
  });

  it('la factura A a un responsable inscripto lleva su CUIT; la nota de crédito, su propio tipo', () => {
    const a = registroVenta({ ...FACTURA_B, letra: 'A', tipoDoc: 'CUIT', nroDoc: '30712345671' });
    expect(campo(a, 9, 11)).toBe('001');
    expect(campo(a, 57, 78)).toBe('80' + '00000000030712345671');
    expect(campo(registroVenta({ ...FACTURA_B, tipo: 'nota_credito' }), 9, 11)).toBe('008');
  });

  it('sin documento va como consumidor final sin identificar (99, en ceros)', () => {
    const r2 = registroVenta({ ...FACTURA_B, tipoDoc: null, nroDoc: null });
    expect(campo(r2, 57, 78)).toBe('99' + '0'.repeat(20));
  });

  it('el nombre se corta en 30 y lo que no entra en el juego de caracteres de Windows se reemplaza', () => {
    const r3 = registroVenta({ ...FACTURA_B, nombre: 'Cooperativa de Provisión de Servicios Públicos Ñandú “Ltda.”' });
    expect(campo(r3, 79, 108)).toBe('Cooperativa de Provisión de Se');
    expect(registroVenta({ ...FACTURA_B, nombre: 'Ñandú “Ltda.”' }).slice(78, 108).trimEnd()).toBe('Ñandú "Ltda."');
  });

  it('el vencimiento nunca es anterior a la fecha del comprobante', () => {
    expect(campo(registroVenta({ ...FACTURA_B, venceEl: null }), 259, 266)).toBe('20261110');
  });

  it('una operación exenta no lleva alícuotas y se marca con E', () => {
    const exenta = registroVenta({ ...FACTURA_B, importes: { ...FACTURA_B.importes, ImpTotal: '1000.00', ImpTotConc: '0.00', ImpNeto: '0.00', ImpOpEx: '1000.00', ImpTrib: '0.00', ImpIVA: '0.00', iva: [], tributos: [] } });
    expect(campo(exenta, 242, 243)).toBe('0E');
    expect(campo(exenta, 154, 168)).toBe('000000000100000');
  });
});

describe('registro de alícuotas (62 posiciones)', () => {
  it('una por alícuota del comprobante, con su neto y su IVA', () => {
    const conDos = registroAlicuotas({ ...FACTURA_B, importes: { ...FACTURA_B.importes, iva: [...FACTURA_B.importes.iva, { Id: 4, BaseImp: '1000.00', Importe: '105.00' }] } });
    expect(conDos).toHaveLength(2);
    for (const r of conDos) expect(r).toHaveLength(62);
    const [r] = conDos;
    expect(campo(r!, 1, 3)).toBe('006');
    expect(campo(r!, 4, 8)).toBe('00001');
    expect(campo(r!, 9, 28)).toBe('00000000000000001234');
    expect(campo(r!, 29, 43)).toBe('000000001150000');
    expect(campo(r!, 44, 47)).toBe('0005'); // 21 %
    expect(campo(r!, 48, 62)).toBe('000000000241500');
    expect(campo(conDos[1]!, 44, 47)).toBe('0004'); // 10,5 %
  });
});

describe('los archivos del mes', () => {
  let w: Awaited<ReturnType<typeof resetWorld>>;
  let anio: number;
  let mes: number;

  beforeAll(async () => {
    w = await resetWorld();
    await cargarPadron(generarPadron(callesInventadas(), { hogares: 25, semilla: 9 }), { cooperativaId: w.a.id, planes: [] });
    await cargarTarifas(w.a.id, TARIFAS_ARROYO_DEL_MONTE);
    await cargarLecturas(w.a.id, { hoy: hoy(), semilla: 9, avance: [0.5, 0] });
    await cargarFacturas(w.a.id, { semilla: 9 });
    await sellarPendientes(w.a.id);
    const [ultimo] = await sequelize.query<{ anio: number; mes: number }>(
      `SELECT EXTRACT(YEAR FROM max(emitido_el))::int AS anio, EXTRACT(MONTH FROM max(emitido_el))::int AS mes FROM comprobantes WHERE cooperativa_id = :a AND estado <> 'borrador'`,
      { replacements: { a: w.a.id }, type: QueryTypes.SELECT },
    );
    ({ anio, mes } = ultimo!);
  });
  afterAll(() => sequelize.close());

  const bajar = async (archivo: string, agente?: Awaited<ReturnType<typeof loginAs>>) =>
    (agente ?? (await loginAs('admin@a.test'))).get(`/api/v1/informes/libro-iva-digital/${archivo}?anio=${anio}&mes=${mes}`).buffer(true).parse((res, cb) => {
      const partes: Buffer[] = [];
      res.on('data', (c: Buffer) => partes.push(c));
      res.on('end', () => cb(null, Buffer.concat(partes)));
    });

  it('un renglón por comprobante emitido del mes, en texto de Windows, y los totales cierran con la base', async () => {
    const res = await bajar('comprobantes');
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toMatch(/text\/plain; charset=windows-1252/);
    expect(res.headers['content-disposition']).toContain(`LIBRO_IVA_DIGITAL_VENTAS_CBTE_${anio}${String(mes).padStart(2, '0')}.txt`);
    const texto = (res.body as Buffer).toString('latin1');
    expect(texto.endsWith('\r\n')).toBe(true);
    const renglones = texto.split('\r\n').filter(Boolean);
    for (const r of renglones) expect(r).toHaveLength(266);

    const [base] = await sequelize.query<{ n: string; total: string }>(
      `SELECT count(*) AS n, sum(total) AS total FROM comprobantes WHERE cooperativa_id = :a AND tipo IN ('factura', 'nota_credito', 'nota_debito')
         AND estado <> 'borrador' AND EXTRACT(YEAR FROM emitido_el) = :anio AND EXTRACT(MONTH FROM emitido_el) = :mes`,
      { replacements: { a: w.a.id, anio, mes }, type: QueryTypes.SELECT },
    );
    expect(renglones).toHaveLength(Number(base!.n));
    const sumaArchivo = renglones.reduce((s, r) => s + Number(campo(r, 109, 123)), 0) / 100;
    expect(sumaArchivo).toBeCloseTo(Number(base!.total), 2);
  });

  it('las alícuotas: el IVA de cada comprobante, que suma lo que dicen las facturas', async () => {
    const [cbte, alic] = await Promise.all([bajar('comprobantes'), bajar('alicuotas')]);
    const renglones = (alic.body as Buffer).toString('latin1').split('\r\n').filter(Boolean);
    for (const r of renglones) expect(r).toHaveLength(62);
    const alicuotasDeclaradas = (cbte.body as Buffer).toString('latin1').split('\r\n').filter(Boolean).reduce((s, r) => s + Number(campo(r, 242, 242)), 0);
    expect(renglones).toHaveLength(alicuotasDeclaradas);
  });

  it('el asiento del mes: ventas, notas de crédito y cobranzas, cada uno cerrado y con lo que dice la base', async () => {
    const res = await (await loginAs('admin@a.test')).get(`/api/v1/informes/asientos?anio=${anio}&mes=${mes}`);
    expect(res.status).toBe(200);
    const filas = res.body.data.filas as [string, string, string | null, string | null][];
    const porAsiento = new Map<string, { debe: number; haber: number; cuentas: string[] }>();
    for (const [asiento, cuenta, debe, haber] of filas) {
      const a = porAsiento.get(asiento) ?? { debe: 0, haber: 0, cuentas: [] };
      a.debe += Number(debe ?? 0);
      a.haber += Number(haber ?? 0);
      a.cuentas.push(cuenta);
      porAsiento.set(asiento, a);
    }
    for (const [asiento, a] of porAsiento) expect(a.debe, asiento).toBeCloseTo(a.haber, 2);
    // En cada asiento, primero el debe y después el haber.
    for (const asiento of porAsiento.keys()) {
      const deEse = filas.filter((f) => f[0] === asiento);
      const primerHaber = deEse.findIndex((f) => f[2] === null);
      expect(deEse.slice(primerHaber === -1 ? deEse.length : primerHaber).every((f) => f[2] === null), asiento).toBe(true);
    }

    const valor = async (texto: string) =>
      Number(((await sequelize.query<{ v: string }>(texto, { replacements: { a: w.a.id, anio, mes }, type: QueryTypes.SELECT }))[0]!.v) ?? 0);
    const enElMes = `cooperativa_id = :a AND estado <> 'borrador' AND EXTRACT(YEAR FROM emitido_el) = :anio AND EXTRACT(MONTH FROM emitido_el) = :mes`;
    const ventas = porAsiento.get('Ventas del mes')!;
    expect(ventas.debe).toBeCloseTo(await valor(`SELECT COALESCE(sum(total), 0) AS v FROM comprobantes WHERE ${enElMes} AND tipo IN ('factura', 'nota_debito')`), 2);
    expect(ventas.cuentas).toEqual(expect.arrayContaining(['Deudores por servicios', 'Ventas · Energía eléctrica', 'IVA débito fiscal 21 %']));
    const cobranzas = porAsiento.get('Cobranzas del mes');
    const cobrado = await valor(
      `SELECT COALESCE(sum(importe), 0) AS v FROM pagos WHERE cooperativa_id = :a AND estado = 'acreditado'
         AND EXTRACT(YEAR FROM cobrado_el AT TIME ZONE 'America/Argentina/Buenos_Aires') = :anio AND EXTRACT(MONTH FROM cobrado_el AT TIME ZONE 'America/Argentina/Buenos_Aires') = :mes`,
    );
    expect(cobranzas?.debe ?? 0).toBeCloseTo(cobrado, 2);
  });

  it('solo para quien ve los informes, y queda registrado', async () => {
    expect((await bajar('comprobantes', await loginAs('caja@a.test'))).status).toBe(403);
    expect((await bajar('otra-cosa')).status).toBe(404);
    const [audit] = await sequelize.query<{ n: string }>(`SELECT count(*) AS n FROM auditoria WHERE cooperativa_id = :a AND accion = 'exportar_libro_iva'`, {
      replacements: { a: w.a.id },
      type: QueryTypes.SELECT,
    });
    expect(Number(audit!.n)).toBeGreaterThan(0);
  });
});
