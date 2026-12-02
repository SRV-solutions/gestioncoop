// Productos que se venden en la caja (garrafas, hormigón, materiales): precio, IVA, si se venden, y el
// stock de los que lo llevan. La caja hace la factura de lo vendido, descuenta el stock y lo devuelve
// (con la nota de crédito) si se anula el cobro.
import { useState, type FormEvent } from 'react';
import { useMutation } from '@tanstack/react-query';
import { PackagePlus, ShoppingBasket } from 'lucide-react';
import {
  ALICUOTA_IVA_ETIQUETA,
  ALICUOTAS_IVA,
  formatMoney,
  formatNumber,
  type AlicuotaIva,
  type MovimientoStockInput,
  type ProductoCambioInput,
  type ProductoDetalle,
  type ProductoNuevoInput,
  type TarifasResumen,
} from '@shared';
import { api } from '../../lib/api';
import { Badge, Button, Card, Check, Empty, Field, FormAlert, SelectField } from '../../components/ui';
import { erroresDe, Marco, Pie } from '../padron/formularios';

interface Props {
  datos: TarifasResumen;
  puedeEditar: boolean;
  alCambiar: () => void;
}

type Edicion = { que: 'nuevo' } | { que: 'editar'; producto: ProductoDetalle } | { que: 'stock'; producto: ProductoDetalle };

export function Mostrador({ datos, puedeEditar, alCambiar }: Props) {
  const [edicion, setEdicion] = useState<Edicion | null>(null);
  const listo = () => {
    setEdicion(null);
    alCambiar();
  };

  return (
    <section aria-labelledby="titulo-mostrador" className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 id="titulo-mostrador" className="text-sm font-semibold uppercase tracking-wide text-tinta-suave">
          Productos de mostrador
        </h3>
        {puedeEditar && edicion === null && (
          <Button variant="secondary" icon={PackagePlus} onClick={() => setEdicion({ que: 'nuevo' })}>
            Nuevo producto
          </Button>
        )}
      </div>

      {edicion?.que === 'nuevo' && (
        <Card className="px-5 py-5">
          <ProductoNuevo alCancelar={() => setEdicion(null)} alGuardar={listo} />
        </Card>
      )}

      <Card className="overflow-hidden">
        {datos.productos.length === 0 ? (
          <Empty icon={ShoppingBasket} title="No hay productos cargados">
            Lo que se vende en la caja con recibo: garrafas, hormigón, materiales, un derecho de conexión.
          </Empty>
        ) : (
          <ul className="divide-y divide-linea">
            {datos.productos.map((p) =>
              edicion && edicion.que !== 'nuevo' && edicion.producto.id === p.id ? (
                <li key={p.id} className="px-5 py-5">
                  {edicion.que === 'editar' ? (
                    <ProductoCambio producto={p} alCancelar={() => setEdicion(null)} alGuardar={listo} />
                  ) : (
                    <AjusteStock producto={p} alCancelar={() => setEdicion(null)} alGuardar={listo} />
                  )}
                </li>
              ) : (
                <li key={p.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-5 py-4">
                  <div className="min-w-0 flex-1">
                    <p className="flex flex-wrap items-center gap-2 font-semibold text-tinta">
                      {p.nombre} {!p.activo && <Badge>No se vende</Badge>}
                    </p>
                    <p className="text-sm text-tinta-suave">
                      {p.stock === null ? 'Sin control de stock' : `Stock: ${formatNumber(p.stock)}`} · IVA {ALICUOTA_IVA_ETIQUETA[p.alicuotaIva]}
                    </p>
                  </div>
                  <p className="text-lg font-bold tabular-nums text-tinta">{formatMoney(p.precio)}</p>
                  {puedeEditar && (
                    <div className="flex flex-wrap gap-2">
                      <Button variant="secondary" onClick={() => setEdicion({ que: 'editar', producto: p })}>
                        Cambiar
                      </Button>
                      {p.stock !== null && (
                        <Button variant="ghost" onClick={() => setEdicion({ que: 'stock', producto: p })}>
                          Stock
                        </Button>
                      )}
                    </div>
                  )}
                </li>
              ),
            )}
          </ul>
        )}
      </Card>
      <p className="text-sm text-tinta-suave">
        El precio va con el IVA incluido. Cada venta sale con su factura (A o B, según el socio; sin socio, B a consumidor final), con el IVA de
        cada producto. Un precio nuevo rige desde el próximo cobro. Las compras a proveedores, los materiales que no se venden y el historial de
        cada movimiento están en Depósito.
      </p>
    </section>
  );
}

function ProductoNuevo({ alCancelar, alGuardar }: { alCancelar: () => void; alGuardar: () => void }) {
  const [nombre, setNombre] = useState('');
  const [precio, setPrecio] = useState('');
  const [conStock, setConStock] = useState(true);
  const [stock, setStock] = useState('0');
  const [alicuotaIva, setAlicuotaIva] = useState<AlicuotaIva>('21');
  const pedido = useMutation({ mutationFn: (datos: ProductoNuevoInput) => api.post<ProductoDetalle>('/tarifas/productos', datos), onSuccess: alGuardar });
  const { campos, general } = erroresDe(pedido.error);
  const enviar = (e: FormEvent) => {
    e.preventDefault();
    pedido.mutate({ nombre, precio, alicuotaIva, stock: conStock ? ((Number(stock) || stock) as number) : null });
  };
  return (
    <Marco titulo="Nuevo producto" onSubmit={enviar}>
      {general && <FormAlert>{general}</FormAlert>}
      <div className="grid gap-4 sm:grid-cols-[1fr_12rem]">
        <Field label="Nombre" autoFocus value={nombre} onChange={(e) => setNombre(e.target.value)} error={campos.nombre} hint="Así sale en el recibo, por ejemplo: «Garrafa 10 kg» o «Hormigón H21 (m³)»." />
        <Field label="Precio ($)" inputMode="decimal" value={precio} onChange={(e) => setPrecio(e.target.value)} error={campos.precio} hint="Con el IVA incluido." />
      </div>
      <SelectIva valor={alicuotaIva} alCambiar={setAlicuotaIva} error={campos.alicuotaIva} />
      <Check label="Lleva control de stock" checked={conStock} onChange={(e) => setConStock(e.target.checked)} />
      {conStock && <Field label="Stock inicial" inputMode="numeric" value={stock} onChange={(e) => setStock(e.target.value)} error={campos.stock} />}
      <Pie guardando={pedido.isPending} texto="Agregar" alCancelar={alCancelar} />
    </Marco>
  );
}

function ProductoCambio({ producto, alCancelar, alGuardar }: { producto: ProductoDetalle; alCancelar: () => void; alGuardar: () => void }) {
  const [nombre, setNombre] = useState(producto.nombre);
  const [precio, setPrecio] = useState(producto.precio.replace('.', ','));
  const [activo, setActivo] = useState(producto.activo);
  const [alicuotaIva, setAlicuotaIva] = useState<AlicuotaIva>(producto.alicuotaIva);
  const pedido = useMutation({ mutationFn: (datos: ProductoCambioInput) => api.put<ProductoDetalle>(`/tarifas/productos/${producto.id}`, datos), onSuccess: alGuardar });
  const { campos, general } = erroresDe(pedido.error);
  return (
    <Marco
      titulo={`Cambiar «${producto.nombre}»`}
      onSubmit={(e) => {
        e.preventDefault();
        pedido.mutate({ nombre, precio, activo, alicuotaIva });
      }}
    >
      {general && <FormAlert>{general}</FormAlert>}
      <div className="grid gap-4 sm:grid-cols-[1fr_12rem]">
        <Field label="Nombre" value={nombre} onChange={(e) => setNombre(e.target.value)} error={campos.nombre} />
        <Field label="Precio ($)" inputMode="decimal" value={precio} onChange={(e) => setPrecio(e.target.value)} error={campos.precio} hint="Con el IVA incluido." />
      </div>
      <SelectIva valor={alicuotaIva} alCambiar={setAlicuotaIva} error={campos.alicuotaIva} />
      <Check label="Se vende en la caja" checked={activo} onChange={(e) => setActivo(e.target.checked)} />
      <Pie guardando={pedido.isPending} texto="Guardar cambios" alCancelar={alCancelar} />
    </Marco>
  );
}

/** El IVA con que sale facturado el producto. */
function SelectIva({ valor, alCambiar, error }: { valor: AlicuotaIva; alCambiar: (v: AlicuotaIva) => void; error?: string }) {
  return (
    <SelectField label="IVA" value={valor} onChange={(e) => alCambiar(e.target.value as AlicuotaIva)} error={error} hint="El de la factura. Si no sabés cuál lleva, preguntale al contador.">
      {ALICUOTAS_IVA.map((a) => (
        <option key={a} value={a}>
          {ALICUOTA_IVA_ETIQUETA[a]}
        </option>
      ))}
    </SelectField>
  );
}

/** Ingreso de mercadería o ajuste de inventario a mano (las compras se cargan en Depósito). */
export function AjusteStock({ producto, alCancelar, alGuardar }: { producto: ProductoDetalle; alCancelar: () => void; alGuardar: () => void }) {
  const [sentido, setSentido] = useState<'entra' | 'sale'>('entra');
  const [cantidad, setCantidad] = useState('');
  const [motivo, setMotivo] = useState('');
  const pedido = useMutation({ mutationFn: (datos: MovimientoStockInput) => api.post<ProductoDetalle>(`/tarifas/productos/${producto.id}/stock`, datos), onSuccess: alGuardar });
  const { campos, general } = erroresDe(pedido.error);
  const enviar = (e: FormEvent) => {
    e.preventDefault();
    const n = Number(cantidad);
    pedido.mutate({ cantidad: (Number.isInteger(n) ? (sentido === 'entra' ? n : -n) : cantidad) as number, motivo });
  };
  return (
    <Marco titulo={`Stock de «${producto.nombre}»: ${formatNumber(producto.stock ?? 0)}${producto.unidad === 'u' ? '' : ` ${producto.unidad}`}`} onSubmit={enviar}>
      {general && <FormAlert>{general}</FormAlert>}
      <div role="group" aria-label="Movimiento" className="flex flex-wrap gap-2">
        <Button variant={sentido === 'entra' ? 'primary' : 'secondary'} onClick={() => setSentido('entra')}>
          Entra mercadería
        </Button>
        <Button variant={sentido === 'sale' ? 'primary' : 'secondary'} onClick={() => setSentido('sale')}>
          Ajuste (sale)
        </Button>
      </div>
      <div className="grid gap-4 sm:grid-cols-[10rem_1fr]">
        <Field label="Cantidad" inputMode="numeric" value={cantidad} onChange={(e) => setCantidad(e.target.value)} error={campos.cantidad} />
        <Field label="Motivo" value={motivo} onChange={(e) => setMotivo(e.target.value)} error={campos.motivo} hint="Por ejemplo: «Llegó el camión» o «Recuento del viernes»." />
      </div>
      <Pie guardando={pedido.isPending} texto="Guardar" alCancelar={alCancelar} />
    </Marco>
  );
}
