// Fase 3: compras y depósito. Proveedores, compras que suman stock, materiales que no se venden,
// consumo en los reclamos y el historial de cada movimiento.
import { randomUUID } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { CompraDetalle, Deposito, MovimientoStock, ProductoDetalle, ProveedorDetalle } from '../src/shared';
import { sequelize } from '../src/db';
import { runInCooperativa } from '../src/lib/context';
import { hoy } from '../src/lib/tarifas';
import { Auditoria, ReclamoEvento } from '../src/models';
import { createUser, loginAs, resetWorld } from './helpers';

const api = '/api/v1/deposito';
const HOY = hoy();
type Agente = Awaited<ReturnType<typeof loginAs>>;
let w: Awaited<ReturnType<typeof resetWorld>>;
let admin: Agente;
let cable: ProductoDetalle;
let garrafa: ProductoDetalle;
let proveedor: ProveedorDetalle;

const deposito = async (agente: Agente = admin): Promise<Deposito> => (await agente.get(api)).body.data;
const producto = async (id: number) => (await deposito()).productos.find((p) => p.id === id)!;
const movimientos = async (id: number): Promise<MovimientoStock[]> => (await admin.get(`${api}/productos/${id}/movimientos`)).body.data;
const camposConError = async (pedido: Promise<{ status: number; body: { error: { fields?: Record<string, string> } } }>) => {
  const res = await pedido;
  expect(res.status).toBe(400);
  return Object.keys(res.body.error.fields ?? {}).sort();
};

beforeAll(async () => {
  w = await resetWorld();
  await createUser({ cooperativaId: w.a.id, email: 'facturacion@a.test', roles: ['facturacion'] });
  admin = await loginAs('admin@a.test');
  cable = (await admin.post('/api/v1/tarifas/productos').send({ nombre: 'Cable preensamblado 2x16', precio: '0', stock: 0, enMostrador: false, unidad: 'm', stockMinimo: 100 })).body.data;
  garrafa = (await admin.post('/api/v1/tarifas/productos').send({ nombre: 'Garrafa 10 kg', precio: '18500', stock: 10, stockMinimo: 5 })).body.data;
});
afterAll(() => sequelize.close());

describe('materiales y productos', () => {
  it('un material de depósito no se vende en la caja, pero está en el depósito con su unidad y su mínimo', async () => {
    expect(cable).toMatchObject({ enMostrador: false, unidad: 'm', stockMinimo: 100, stock: 0, bajoMinimo: true });
    const enCaja = ((await (await loginAs('caja@a.test')).get('/api/v1/caja/productos')).body.data as { nombre: string }[]).map((p) => p.nombre);
    expect(enCaja).toEqual(['Garrafa 10 kg']);
    expect((await deposito()).productos.map((p) => p.nombre)).toEqual(['Cable preensamblado 2x16', 'Garrafa 10 kg']);
    expect(await movimientos(garrafa.id)).toEqual([expect.objectContaining({ tipo: 'inicial', cantidad: 10, stockDespues: 10, referencia: 'Alta del producto' })]);
  });
});

describe('proveedores', () => {
  it('se dan de alta con su CUIT, que no se repite', async () => {
    const res = await admin.post(`${api}/proveedores`).send({ razonSocial: 'Electro Misiones SRL', cuit: '30-71234567-1', condicionIva: 'responsable_inscripto', telefono: '3764 400100' });
    expect(res.status).toBe(201);
    proveedor = res.body.data;
    expect(proveedor).toMatchObject({ razonSocial: 'Electro Misiones SRL', cuit: '30712345671', activo: true });
    expect(await camposConError(admin.post(`${api}/proveedores`).send({ razonSocial: 'Otro', cuit: '30712345671', condicionIva: 'responsable_inscripto' }))).toEqual(['cuit']);
    expect(await camposConError(admin.post(`${api}/proveedores`).send({ razonSocial: 'Otro', cuit: '30-71234567-0', condicionIva: 'responsable_inscripto' }))).toEqual(['cuit']);
  });

  it('se editan y se pueden dejar de usar', async () => {
    const res = await admin.put(`${api}/proveedores/${proveedor.id}`).send({ ...proveedor, email: 'ventas@electromisiones.example', activo: true });
    expect(res.body.data).toMatchObject({ email: 'ventas@electromisiones.example' });
    expect(await runInCooperativa(w.a.id, () => Auditoria.findOne({ where: { entidad: 'proveedor', accion: 'editar' } }))).toMatchObject({ despuesJson: { email: 'ventas@electromisiones.example' } });
  });
});

describe('compras', () => {
  let compra: CompraDetalle;

  it('una compra suma stock a cada producto, guarda el último costo y queda en el historial', async () => {
    const res = await admin.post(`${api}/compras`).send({
      proveedorId: proveedor.id,
      comprobante: 'Factura A 0003-00012345',
      fecha: HOY,
      iva: '71.400',
      renglones: [
        { productoId: cable.id, cantidad: 500, costoUnitario: '200' },
        { productoId: garrafa.id, cantidad: 20, costoUnitario: '12.000' },
      ],
    });
    expect(res.status).toBe(201);
    compra = res.body.data;
    expect(compra).toMatchObject({ proveedor: { id: proveedor.id }, comprobante: 'Factura A 0003-00012345', neto: '340000.00', iva: '71400.00', total: '411400.00' });
    expect(compra.renglones).toEqual([
      expect.objectContaining({ productoId: cable.id, cantidad: 500, costoUnitario: '200.00', importe: '100000.00' }),
      expect.objectContaining({ productoId: garrafa.id, cantidad: 20, costoUnitario: '12000.00', importe: '240000.00' }),
    ]);
    expect(await producto(cable.id)).toMatchObject({ stock: 500, costo: '200.00', bajoMinimo: false });
    expect(await producto(garrafa.id)).toMatchObject({ stock: 30, costo: '12000.00' });
    const [ultimo] = await movimientos(cable.id);
    expect(ultimo).toMatchObject({ tipo: 'compra', cantidad: 500, stockDespues: 500 });
    expect(ultimo!.referencia).toMatch(/Electro Misiones SRL.*Factura A 0003-00012345/);
    expect((await deposito()).compras[0]).toMatchObject({ id: compra.id });
  });

  it('pide proveedor, comprobante y al menos un renglón con cantidad', async () => {
    const base = { proveedorId: proveedor.id, comprobante: 'Remito 1', renglones: [{ productoId: cable.id, cantidad: 1, costoUnitario: '1' }] };
    expect(await camposConError(admin.post(`${api}/compras`).send({ ...base, renglones: [] }))).toEqual(['renglones']);
    expect(await camposConError(admin.post(`${api}/compras`).send({ ...base, renglones: [{ productoId: cable.id, cantidad: 0, costoUnitario: '1' }] }))).toEqual(['renglones.0.cantidad']);
    expect(await camposConError(admin.post(`${api}/compras`).send({ ...base, proveedorId: 999999 }))).toEqual(['proveedorId']);
    expect(await camposConError(admin.post(`${api}/compras`).send({ ...base, renglones: [{ productoId: 999999, cantidad: 1, costoUnitario: '1' }] }))).toEqual(['renglones.0.productoId']);
  });
});

describe('movimientos de stock', () => {
  it('la venta en la caja y su anulación quedan en el historial', async () => {
    const caja = await loginAs('caja@a.test');
    expect((await caja.post('/api/v1/caja/abrir').send({ fondoInicial: '1000' })).status).toBe(201);
    const cobro = await caja.post('/api/v1/caja/cobros').send({ clave: randomUUID(), socioId: null, aplicaciones: [], items: [{ productoId: garrafa.id, cantidad: 2 }], medio: 'efectivo', recibido: '40000' });
    expect(cobro.status).toBe(201);
    expect((await movimientos(garrafa.id))[0]).toMatchObject({ tipo: 'venta', cantidad: -2, stockDespues: 28 });
    const pagoId = cobro.body.data.id ?? cobro.body.data.pago?.id;
    expect((await admin.post(`/api/v1/caja/cobros/${pagoId}/anular`).send({ motivo: 'Se cobró dos veces' })).status).toBe(200);
    expect((await movimientos(garrafa.id))[0]).toMatchObject({ tipo: 'anulacion', cantidad: 2, stockDespues: 30 });
  });

  it('un ajuste de inventario también, con su motivo', async () => {
    await admin.post(`/api/v1/tarifas/productos/${garrafa.id}/stock`).send({ cantidad: -1, motivo: 'Una pinchada' });
    expect((await movimientos(garrafa.id))[0]).toMatchObject({ tipo: 'ajuste', cantidad: -1, stockDespues: 29, referencia: 'Una pinchada' });
  });

  it('un material del depósito no se puede cobrar en la caja', async () => {
    const caja = await loginAs('caja@a.test');
    const res = await caja.post('/api/v1/caja/cobros').send({ clave: randomUUID(), socioId: null, aplicaciones: [], items: [{ productoId: cable.id, cantidad: 1 }], medio: 'efectivo' });
    expect(res.status).toBe(409);
    expect(res.body.error.message).toBe('Uno de los productos ya no está a la venta');
  });
});

describe('materiales usados en un reclamo', () => {
  let reclamoId: number;

  beforeAll(async () => {
    const res = await admin.post('/api/v1/reclamos').send({ servicio: 'energia', tipo: 'cable_caido', descripcion: 'Cable cortado en la esquina', direccion: 'San Martín y Belgrano' });
    expect(res.status).toBe(201);
    reclamoId = res.body.data.id;
  });

  it('descuentan del stock y quedan en el reclamo', async () => {
    const res = await admin.post(`/api/v1/reclamos/${reclamoId}/materiales`).send({ items: [{ productoId: cable.id, cantidad: 450 }], nota: 'Bajada nueva' });
    expect(res.status).toBe(200);
    expect(await producto(cable.id)).toMatchObject({ stock: 50, bajoMinimo: true });
    expect((await movimientos(cable.id))[0]).toMatchObject({ tipo: 'consumo', cantidad: -450, stockDespues: 50 });
    expect((await movimientos(cable.id))[0]!.referencia).toMatch(/R-\d{5}/);
    const evento = await runInCooperativa(w.a.id, () => ReclamoEvento.findOne({ where: { reclamoId }, order: [['id', 'DESC']] }));
    expect(evento).toMatchObject({ visibleSocio: false });
    expect(evento!.nota).toMatch(/450 m de Cable preensamblado 2x16/);
  });

  it('no se usa más de lo que hay, ni algo sin control de stock', async () => {
    expect(await camposConError(admin.post(`/api/v1/reclamos/${reclamoId}/materiales`).send({ items: [{ productoId: cable.id, cantidad: 51 }] }))).toEqual(['items.0.cantidad']);
    const hormigon: ProductoDetalle = (await admin.post('/api/v1/tarifas/productos').send({ nombre: 'Hormigón (m³)', precio: '95000', stock: null })).body.data;
    expect(await camposConError(admin.post(`/api/v1/reclamos/${reclamoId}/materiales`).send({ items: [{ productoId: hormigon.id, cantidad: 1 }] }))).toEqual(['items.0.productoId']);
  });
});

describe('permisos', () => {
  it('compras y proveedores son de administración; gerencia mira; caja y facturación no entran; otra cooperativa no ve nada', async () => {
    const gerencia = await loginAs('demo@a.test');
    expect((await gerencia.get(api)).status).toBe(200);
    expect((await gerencia.post(`${api}/proveedores`).send({})).status).toBe(403);
    expect((await (await loginAs('caja@a.test')).get(api)).status).toBe(403);
    expect((await (await loginAs('facturacion@a.test')).get(api)).status).toBe(403);
    const b = await loginAs('admin@b.test');
    expect((await deposito(b)).productos).toEqual([]);
    expect((await b.get(`${api}/productos/${cable.id}/movimientos`)).status).toBe(404);
  });
});
