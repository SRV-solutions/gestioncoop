// Depósito: el stock de materiales y productos (con el historial de cada movimiento), las compras a
// proveedores y los proveedores. Administración carga; gerencia mira.
import { useState, type FormEvent } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Boxes, History, PackagePlus, Plus, ReceiptText, Trash2, Truck, type LucideIcon } from 'lucide-react';
import {
  CONDICION_IVA_ETIQUETA,
  CONDICIONES_IVA,
  formatCuit,
  formatDate,
  formatDateTime,
  formatMoney,
  formatNumber,
  normalizarNumero,
  TIPO_MOVIMIENTO_ETIQUETA,
  UNIDADES_SUGERIDAS,
  type CompraDetalle,
  type CompraInput,
  type CondicionIva,
  type Deposito,
  type MovimientoStock,
  type ProductoCambioInput,
  type ProductoDetalle,
  type ProductoNuevoInput,
  type ProveedorCambioInput,
  type ProveedorDetalle,
} from '@shared';
import { api, errorMessage } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { cn } from '../../lib/cn';
import { Badge, Button, Card, Check, Empty, ErrorState, Field, FormAlert, PageHeader, SelectField, Skeleton } from '../../components/ui';
import { erroresDe, Marco, Pie } from '../padron/formularios';
import { AjusteStock } from '../tarifas/Mostrador';

const VISTAS = [
  { id: 'stock', etiqueta: 'Stock', icon: Boxes },
  { id: 'compras', etiqueta: 'Compras', icon: ReceiptText },
  { id: 'proveedores', etiqueta: 'Proveedores', icon: Truck },
] as const satisfies readonly { id: string; etiqueta: string; icon: LucideIcon }[];
type Vista = (typeof VISTAS)[number]['id'];

/** «450 m» o «12» (por unidad). */
const conUnidad = (n: number, unidad: string) => (unidad === 'u' ? formatNumber(n) : `${formatNumber(n)} ${unidad}`);

export function DepositoPage() {
  const { hasRole } = useAuth();
  const puedeEditar = hasRole('admin') || hasRole('superadmin');
  const [params, setParams] = useSearchParams();
  const vista: Vista = VISTAS.find((v) => v.id === params.get('vista'))?.id ?? 'stock';
  const consulta = useQuery({ queryKey: ['deposito'], queryFn: () => api.get<Deposito>('/deposito') });
  const qc = useQueryClient();
  const alCambiar = () => {
    void qc.invalidateQueries({ queryKey: ['deposito'] });
    void qc.invalidateQueries({ queryKey: ['movimientos'] });
    void qc.invalidateQueries({ queryKey: ['tarifas'] });
  };
  const d = consulta.data;

  return (
    <>
      <PageHeader
        title="Depósito"
        description={puedeEditar ? 'Lo que hay, lo que se compra y a quién. Cada entrada y salida queda en el historial.' : 'Lo que hay, lo que se compra y a quién. Solo administración puede cargar.'}
      />
      <div role="tablist" aria-label="Secciones del depósito" className="mb-6 flex gap-1 overflow-x-auto overflow-y-hidden border-b border-linea">
        {VISTAS.map((v) => (
          <button
            key={v.id}
            type="button"
            role="tab"
            id={`pestana-${v.id}`}
            aria-selected={vista === v.id}
            aria-controls="panel-deposito"
            onClick={() => setParams(v.id === 'stock' ? {} : { vista: v.id }, { replace: true })}
            className={cn(
              '-mb-px inline-flex min-h-12 shrink-0 items-center gap-2 border-b-2 px-3.5 text-[0.9375rem] font-semibold transition-colors duration-150',
              vista === v.id ? 'border-marca text-marca-texto' : 'border-transparent text-tinta-suave hover:text-tinta',
            )}
          >
            <v.icon className="size-4" aria-hidden />
            {v.etiqueta}
            {v.id === 'stock' && d && d.bajoMinimo > 0 && <Badge tone="alerta">{d.bajoMinimo}</Badge>}
          </button>
        ))}
      </div>
      <div role="tabpanel" id="panel-deposito" aria-labelledby={`pestana-${vista}`}>
        {consulta.isPending ? (
          <Skeleton className="h-64 w-full rounded-2xl" />
        ) : consulta.isError || !d ? (
          <ErrorState message={errorMessage(consulta.error)} onRetry={() => void consulta.refetch()} />
        ) : vista === 'stock' ? (
          <Stock datos={d} puedeEditar={puedeEditar} alCambiar={alCambiar} />
        ) : vista === 'compras' ? (
          <Compras datos={d} puedeEditar={puedeEditar} alCambiar={alCambiar} irAProveedores={() => setParams({ vista: 'proveedores' }, { replace: true })} />
        ) : (
          <Proveedores datos={d} puedeEditar={puedeEditar} alCambiar={alCambiar} />
        )}
      </div>
    </>
  );
}

/* ───────────────────────── Stock ───────────────────────── */

type EdicionStock = { que: 'nuevo' } | { que: 'editar' | 'ajustar' | 'historial'; producto: ProductoDetalle };

function Stock({ datos, puedeEditar, alCambiar }: { datos: Deposito; puedeEditar: boolean; alCambiar: () => void }) {
  const [edicion, setEdicion] = useState<EdicionStock | null>(null);
  const listo = () => {
    setEdicion(null);
    alCambiar();
  };
  return (
    <section className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <p className="text-sm text-tinta-suave">
          {datos.bajoMinimo === 0 ? 'Nada por debajo del mínimo.' : datos.bajoMinimo === 1 ? 'Hay un producto para reponer.' : `Hay ${datos.bajoMinimo} productos para reponer.`}
        </p>
        {puedeEditar && edicion?.que !== 'nuevo' && (
          <Button variant="secondary" icon={PackagePlus} onClick={() => setEdicion({ que: 'nuevo' })}>
            Nuevo material
          </Button>
        )}
      </div>
      {edicion?.que === 'nuevo' && (
        <Card className="px-5 py-5">
          <MaterialNuevo alCancelar={() => setEdicion(null)} alGuardar={listo} />
        </Card>
      )}
      <Card className="overflow-hidden">
        {datos.productos.length === 0 ? (
          <Empty icon={Boxes} title="Todavía no hay nada en el depósito">
            Los materiales que usan las cuadrillas (cables, medidores, fusibles, caños) y lo que se vende en la caja.
          </Empty>
        ) : (
          <ul className="divide-y divide-linea">
            {datos.productos.map((p) => {
              const abierto = edicion && edicion.que !== 'nuevo' && edicion.producto.id === p.id ? edicion.que : null;
              return (
                <li key={p.id} className="px-5 py-4">
                  <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
                    <div className="min-w-0 flex-1">
                      <p className="flex flex-wrap items-center gap-2 font-semibold text-tinta">
                        {p.nombre}
                        {!p.activo ? <Badge>Fuera de uso</Badge> : p.enMostrador ? <Badge tone="marca">Se vende en la caja</Badge> : <Badge>Material</Badge>}
                        {p.activo && p.bajoMinimo && <Badge tone="alerta">Reponer</Badge>}
                      </p>
                      <p className="text-sm text-tinta-suave">
                        {p.stock === null ? 'Sin control de stock' : p.stockMinimo === null ? 'Sin mínimo' : `Mínimo ${conUnidad(p.stockMinimo, p.unidad)}`}
                        {p.costo !== null && ` · último costo ${formatMoney(p.costo)}${p.unidad === 'u' ? '' : ` el ${p.unidad}`}`}
                      </p>
                    </div>
                    {p.stock !== null && <p className={cn('text-lg font-bold tabular-nums', p.bajoMinimo ? 'text-alerta' : 'text-tinta')}>{conUnidad(p.stock, p.unidad)}</p>}
                    {abierto === null && (
                      <div className="flex flex-wrap gap-2">
                        {p.stock !== null && (
                          <Button variant="ghost" icon={History} onClick={() => setEdicion({ que: 'historial', producto: p })}>
                            Movimientos
                          </Button>
                        )}
                        {puedeEditar && p.stock !== null && (
                          <Button variant="secondary" onClick={() => setEdicion({ que: 'ajustar', producto: p })}>
                            Ajustar
                          </Button>
                        )}
                        {puedeEditar && (
                          <Button variant="ghost" onClick={() => setEdicion({ que: 'editar', producto: p })}>
                            Editar
                          </Button>
                        )}
                      </div>
                    )}
                  </div>
                  {abierto && (
                    <div className="mt-4">
                      {abierto === 'editar' ? (
                        <ProductoDeposito producto={p} alCancelar={() => setEdicion(null)} alGuardar={listo} />
                      ) : abierto === 'ajustar' ? (
                        <AjusteStock producto={p} alCancelar={() => setEdicion(null)} alGuardar={listo} />
                      ) : (
                        <Historial producto={p} alCerrar={() => setEdicion(null)} />
                      )}
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </Card>
      <p className="text-sm text-tinta-suave">
        Las compras suman al stock, la caja descuenta lo que vende y los reclamos, los materiales que usó la cuadrilla. «Ajustar» es para un recuento o
        una rotura.
      </p>
    </section>
  );
}

function Unidad({ value, onChange, error }: { value: string; onChange: (v: string) => void; error?: string }) {
  return (
    <>
      <Field label="Unidad" list="unidades-deposito" value={value} onChange={(e) => onChange(e.target.value)} error={error} hint="«u» es por unidad; «m», «kg», «rollo»…" />
      <datalist id="unidades-deposito">
        {UNIDADES_SUGERIDAS.map((u) => (
          <option key={u} value={u} />
        ))}
      </datalist>
    </>
  );
}

const enteroOTexto = (v: string) => {
  const n = Number(v);
  return (v.trim() !== '' && Number.isInteger(n) ? n : v) as number;
};

function MaterialNuevo({ alCancelar, alGuardar }: { alCancelar: () => void; alGuardar: () => void }) {
  const [nombre, setNombre] = useState('');
  const [unidad, setUnidad] = useState('u');
  const [stock, setStock] = useState('0');
  const [minimo, setMinimo] = useState('');
  const pedido = useMutation({ mutationFn: (datos: ProductoNuevoInput) => api.post<ProductoDetalle>('/tarifas/productos', datos), onSuccess: alGuardar });
  const { campos, general } = erroresDe(pedido.error);
  const enviar = (e: FormEvent) => {
    e.preventDefault();
    pedido.mutate({ nombre, precio: '0', enMostrador: false, unidad, stock: enteroOTexto(stock), stockMinimo: minimo.trim() === '' ? null : enteroOTexto(minimo) });
  };
  return (
    <Marco titulo="Nuevo material" onSubmit={enviar}>
      {general && <FormAlert>{general}</FormAlert>}
      <div className="grid gap-4 sm:grid-cols-[1fr_10rem]">
        <Field label="Nombre" autoFocus value={nombre} onChange={(e) => setNombre(e.target.value)} error={campos.nombre} hint="Por ejemplo: «Cable preensamblado 2x16» o «Medidor monofásico»." />
        <Unidad value={unidad} onChange={setUnidad} error={campos.unidad} />
      </div>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Cuánto hay hoy" inputMode="numeric" value={stock} onChange={(e) => setStock(e.target.value)} error={campos.stock} />
        <Field label="Avisar con (opcional)" inputMode="numeric" value={minimo} onChange={(e) => setMinimo(e.target.value)} error={campos.stockMinimo} hint="Por debajo de esto aparece «Reponer»." />
      </div>
      <p className="text-sm text-tinta-suave">No se vende en la caja. Si algún día se vende, se marca al editarlo.</p>
      <Pie guardando={pedido.isPending} texto="Agregar" alCancelar={alCancelar} />
    </Marco>
  );
}

function ProductoDeposito({ producto, alCancelar, alGuardar }: { producto: ProductoDetalle; alCancelar: () => void; alGuardar: () => void }) {
  const [nombre, setNombre] = useState(producto.nombre);
  const [unidad, setUnidad] = useState(producto.unidad);
  const [minimo, setMinimo] = useState(producto.stockMinimo === null ? '' : String(producto.stockMinimo));
  const [enMostrador, setEnMostrador] = useState(producto.enMostrador);
  const [precio, setPrecio] = useState(producto.precio.replace('.', ','));
  const [activo, setActivo] = useState(producto.activo);
  const pedido = useMutation({ mutationFn: (datos: ProductoCambioInput) => api.put<ProductoDetalle>(`/tarifas/productos/${producto.id}`, datos), onSuccess: alGuardar });
  const { campos, general } = erroresDe(pedido.error);
  const enviar = (e: FormEvent) => {
    e.preventDefault();
    pedido.mutate({
      nombre,
      unidad,
      precio: enMostrador ? precio : producto.precio,
      enMostrador,
      activo,
      ...(producto.stock === null ? {} : { stockMinimo: minimo.trim() === '' ? null : enteroOTexto(minimo) }),
    });
  };
  return (
    <Marco titulo={`Editar «${producto.nombre}»`} onSubmit={enviar}>
      {general && <FormAlert>{general}</FormAlert>}
      <div className="grid gap-4 sm:grid-cols-[1fr_10rem]">
        <Field label="Nombre" value={nombre} onChange={(e) => setNombre(e.target.value)} error={campos.nombre} />
        <Unidad value={unidad} onChange={setUnidad} error={campos.unidad} />
      </div>
      {producto.stock !== null && (
        <Field label="Avisar con (opcional)" inputMode="numeric" value={minimo} onChange={(e) => setMinimo(e.target.value)} error={campos.stockMinimo} hint="Vacío: no avisa." />
      )}
      <Check label="Se vende en la caja" checked={enMostrador} onChange={(e) => setEnMostrador(e.target.checked)} />
      {enMostrador && <Field label="Precio con IVA ($)" inputMode="decimal" value={precio} onChange={(e) => setPrecio(e.target.value)} error={campos.precio} />}
      <Check label="En uso" checked={activo} onChange={(e) => setActivo(e.target.checked)} />
      <Pie guardando={pedido.isPending} texto="Guardar cambios" alCancelar={alCancelar} />
    </Marco>
  );
}

function Historial({ producto, alCerrar }: { producto: ProductoDetalle; alCerrar: () => void }) {
  const consulta = useQuery({ queryKey: ['movimientos', producto.id], queryFn: () => api.get<MovimientoStock[]>(`/deposito/productos/${producto.id}/movimientos`) });
  return (
    <div className="space-y-3 rounded-2xl border border-linea p-4">
      <p className="font-semibold text-tinta">Movimientos de «{producto.nombre}»</p>
      {consulta.isPending ? (
        <Skeleton className="h-24 w-full" />
      ) : consulta.isError ? (
        <ErrorState message={errorMessage(consulta.error)} onRetry={() => void consulta.refetch()} />
      ) : consulta.data.length === 0 ? (
        <p className="text-sm text-tinta-suave">Todavía no tiene movimientos.</p>
      ) : (
        <ul className="divide-y divide-linea">
          {consulta.data.map((m) => (
            <li key={m.id} className="flex flex-wrap items-baseline gap-x-3 gap-y-1 py-2.5">
              <div className="min-w-0 flex-1">
                <p className="text-sm font-semibold text-tinta">{TIPO_MOVIMIENTO_ETIQUETA[m.tipo]}</p>
                <p className="text-sm text-tinta-suave">
                  {formatDateTime(m.fecha)}
                  {m.usuario && ` · ${m.usuario}`} · {m.referencia}
                </p>
              </div>
              <p className={cn('font-bold tabular-nums', m.cantidad < 0 ? 'text-peligro' : 'text-exito')}>
                {m.tipo === 'inicial' ? '' : m.cantidad > 0 ? '+' : '−'}
                {conUnidad(Math.abs(m.cantidad), producto.unidad)}
              </p>
              <p className="w-full text-right text-sm tabular-nums text-tinta-suave sm:w-28">quedan {conUnidad(m.stockDespues, producto.unidad)}</p>
            </li>
          ))}
        </ul>
      )}
      <Button variant="secondary" onClick={alCerrar}>
        Cerrar
      </Button>
    </div>
  );
}

/* ───────────────────────── Compras ───────────────────────── */

function Compras({ datos, puedeEditar, alCambiar, irAProveedores }: { datos: Deposito; puedeEditar: boolean; alCambiar: () => void; irAProveedores: () => void }) {
  const [cargando, setCargando] = useState(false);
  const proveedores = datos.proveedores.filter((p) => p.activo);
  return (
    <section className="space-y-3">
      {puedeEditar && !cargando && (
        <div className="flex flex-wrap items-center justify-end gap-3">
          {proveedores.length === 0 ? (
            <p className="text-sm text-tinta-suave">
              Para registrar una compra, primero{' '}
              <button type="button" onClick={irAProveedores} className="font-semibold text-marca-texto underline">
                cargá el proveedor
              </button>
              .
            </p>
          ) : (
            <Button icon={Plus} onClick={() => setCargando(true)}>
              Registrar una compra
            </Button>
          )}
        </div>
      )}
      {cargando && (
        <Card className="px-5 py-5">
          <CompraForm
            proveedores={proveedores}
            productos={datos.productos.filter((p) => p.activo)}
            alCancelar={() => setCargando(false)}
            alGuardar={() => {
              setCargando(false);
              alCambiar();
            }}
          />
        </Card>
      )}
      <Card className="overflow-hidden">
        {datos.compras.length === 0 ? (
          <Empty icon={ReceiptText} title="Todavía no hay compras">
            Cada factura o remito de un proveedor: suma al stock y deja el último costo de cada cosa.
          </Empty>
        ) : (
          <ul className="divide-y divide-linea">
            {datos.compras.map((c) => (
              <CompraFila key={c.id} compra={c} />
            ))}
          </ul>
        )}
      </Card>
      {datos.compras.length > 0 && <p className="text-sm text-tinta-suave">Se ven las últimas 30. Una compra no se edita: si hubo un error, se corrige con un ajuste de stock.</p>}
    </section>
  );
}

function CompraFila({ compra: c }: { compra: CompraDetalle }) {
  return (
    <li className="px-5 py-4">
      <details>
        <summary className="flex cursor-pointer list-none flex-wrap items-center gap-x-4 gap-y-1">
          <div className="min-w-0 flex-1">
            <p className="font-semibold text-tinta">{c.proveedor.razonSocial}</p>
            <p className="text-sm text-tinta-suave">
              {formatDate(c.fecha)} · {c.comprobante} · {c.renglones.length === 1 ? '1 renglón' : `${c.renglones.length} renglones`}
            </p>
          </div>
          <p className="text-lg font-bold tabular-nums text-tinta">{formatMoney(c.total)}</p>
        </summary>
        <ul className="mt-3 space-y-1.5 rounded-xl bg-fondo px-4 py-3 text-sm">
          {c.renglones.map((r, i) => (
            <li key={i} className="flex flex-wrap justify-between gap-x-3">
              <span className="text-tinta">
                {conUnidad(r.cantidad, r.unidad)} · {r.producto} <span className="text-tinta-suave">a {formatMoney(r.costoUnitario)}</span>
              </span>
              <span className="tabular-nums text-tinta">{formatMoney(r.importe)}</span>
            </li>
          ))}
          <li className="flex justify-between gap-3 border-t border-linea pt-1.5 text-tinta-suave">
            <span>Neto {formatMoney(c.neto)} · IVA {formatMoney(c.iva)}</span>
            {c.registradaPor && <span>Cargó {c.registradaPor}</span>}
          </li>
          {c.nota && <li className="text-tinta-suave">{c.nota}</li>}
        </ul>
      </details>
    </li>
  );
}

interface RenglonForm {
  productoId: string;
  cantidad: string;
  costo: string;
}
const renglonVacio = (): RenglonForm => ({ productoId: '', cantidad: '', costo: '' });
const numero = (v: string) => {
  const n = Number(normalizarNumero(v));
  return Number.isFinite(n) ? n : 0;
};

function CompraForm({ proveedores, productos, alCancelar, alGuardar }: { proveedores: ProveedorDetalle[]; productos: ProductoDetalle[]; alCancelar: () => void; alGuardar: () => void }) {
  const [proveedorId, setProveedorId] = useState(proveedores.length === 1 ? String(proveedores[0]!.id) : '');
  const [comprobante, setComprobante] = useState('');
  const [fecha, setFecha] = useState(() => new Date().toLocaleDateString('sv-SE'));
  const [renglones, setRenglones] = useState<RenglonForm[]>([renglonVacio()]);
  const [iva, setIva] = useState('');
  const [nota, setNota] = useState('');
  const pedido = useMutation({ mutationFn: (datos: CompraInput) => api.post<CompraDetalle>('/deposito/compras', datos), onSuccess: alGuardar });
  const { campos, general } = erroresDe(pedido.error);
  const cambiar = (i: number, cambio: Partial<RenglonForm>) => setRenglones((rs) => rs.map((r, j) => (j === i ? { ...r, ...cambio } : r)));
  const neto = renglones.reduce((t, r) => t + Math.round(numero(r.cantidad) * numero(r.costo) * 100), 0) / 100;
  const total = neto + numero(iva);

  const enviar = (e: FormEvent) => {
    e.preventDefault();
    pedido.mutate({
      proveedorId: Number(proveedorId) || (proveedorId as unknown as number),
      comprobante,
      fecha: fecha || undefined,
      iva: iva.trim() === '' ? '0' : iva,
      nota,
      renglones: renglones.map((r) => ({ productoId: Number(r.productoId) || (r.productoId as unknown as number), cantidad: enteroOTexto(r.cantidad), costoUnitario: r.costo })),
    });
  };
  return (
    <Marco titulo="Registrar una compra" onSubmit={enviar}>
      {general && <FormAlert>{general}</FormAlert>}
      <div className="grid gap-4 sm:grid-cols-[1fr_1fr_11rem]">
        <SelectField label="Proveedor" value={proveedorId} onChange={(e) => setProveedorId(e.target.value)} error={campos.proveedorId}>
          <option value="">Elegí…</option>
          {proveedores.map((p) => (
            <option key={p.id} value={p.id}>
              {p.razonSocial}
            </option>
          ))}
        </SelectField>
        <Field label="Comprobante" value={comprobante} onChange={(e) => setComprobante(e.target.value)} error={campos.comprobante} hint="Por ejemplo: «Factura A 0003-00012345»." />
        <Field label="Fecha" type="date" value={fecha} onChange={(e) => setFecha(e.target.value)} error={campos.fecha} />
      </div>

      <fieldset className="space-y-3">
        <legend className="text-sm font-semibold text-tinta">Qué se compró (costos sin IVA)</legend>
        {campos.renglones && <p className="text-sm font-medium text-peligro">{campos.renglones}</p>}
        {renglones.map((r, i) => {
          const elegido = productos.find((p) => String(p.id) === r.productoId);
          return (
            <div key={i} className="grid items-start gap-3 rounded-xl border border-linea p-3 sm:grid-cols-[1fr_8rem_9rem_auto] sm:border-0 sm:p-0">
              <SelectField label={`Renglón ${i + 1}`} value={r.productoId} onChange={(e) => cambiar(i, { productoId: e.target.value })} error={campos[`renglones.${i}.productoId`]}>
                <option value="">Elegí…</option>
                {productos.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.nombre}
                  </option>
                ))}
              </SelectField>
              <Field
                label={elegido && elegido.unidad !== 'u' ? `Cantidad (${elegido.unidad})` : 'Cantidad'}
                inputMode="numeric"
                value={r.cantidad}
                onChange={(e) => cambiar(i, { cantidad: e.target.value })}
                error={campos[`renglones.${i}.cantidad`]}
              />
              <Field label="Costo unitario ($)" inputMode="decimal" value={r.costo} onChange={(e) => cambiar(i, { costo: e.target.value })} error={campos[`renglones.${i}.costoUnitario`]} />
              <div className="flex sm:pt-7">
                {renglones.length > 1 && (
                  <Button variant="ghost" icon={Trash2} aria-label={`Quitar el renglón ${i + 1}`} onClick={() => setRenglones((rs) => rs.filter((_, j) => j !== i))}>
                    <span className="sm:sr-only">Quitar</span>
                  </Button>
                )}
              </div>
            </div>
          );
        })}
        <Button variant="secondary" icon={Plus} onClick={() => setRenglones((rs) => [...rs, renglonVacio()])}>
          Otro renglón
        </Button>
      </fieldset>

      <div className="grid gap-4 sm:grid-cols-[12rem_1fr]">
        <Field label="IVA de la factura ($)" inputMode="decimal" value={iva} onChange={(e) => setIva(e.target.value)} error={campos.iva} hint="Vacío si es un remito o no discrimina IVA." />
        <Field label="Nota (opcional)" value={nota} onChange={(e) => setNota(e.target.value)} error={campos.nota} />
      </div>
      <p className="text-tinta">
        Neto <strong className="tabular-nums">{formatMoney(neto)}</strong> · Total <strong className="tabular-nums">{formatMoney(total)}</strong>
      </p>
      <Pie guardando={pedido.isPending} texto="Registrar la compra" alCancelar={alCancelar} />
    </Marco>
  );
}

/* ───────────────────────── Proveedores ───────────────────────── */

function Proveedores({ datos, puedeEditar, alCambiar }: { datos: Deposito; puedeEditar: boolean; alCambiar: () => void }) {
  const [edicion, setEdicion] = useState<'nuevo' | number | null>(null);
  const listo = () => {
    setEdicion(null);
    alCambiar();
  };
  return (
    <section className="space-y-3">
      {puedeEditar && edicion !== 'nuevo' && (
        <div className="flex justify-end">
          <Button variant="secondary" icon={Plus} onClick={() => setEdicion('nuevo')}>
            Nuevo proveedor
          </Button>
        </div>
      )}
      {edicion === 'nuevo' && (
        <Card className="px-5 py-5">
          <ProveedorForm alCancelar={() => setEdicion(null)} alGuardar={listo} />
        </Card>
      )}
      <Card className="overflow-hidden">
        {datos.proveedores.length === 0 ? (
          <Empty icon={Truck} title="Todavía no hay proveedores">
            A quién se le compran los materiales: razón social, CUIT y cómo contactarlo.
          </Empty>
        ) : (
          <ul className="divide-y divide-linea">
            {datos.proveedores.map((p) =>
              edicion === p.id ? (
                <li key={p.id} className="px-5 py-5">
                  <ProveedorForm proveedor={p} alCancelar={() => setEdicion(null)} alGuardar={listo} />
                </li>
              ) : (
                <li key={p.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-5 py-4">
                  <div className="min-w-0 flex-1">
                    <p className="flex flex-wrap items-center gap-2 font-semibold text-tinta">
                      {p.razonSocial} {!p.activo && <Badge>Dado de baja</Badge>}
                    </p>
                    <p className="text-sm text-tinta-suave">
                      CUIT {formatCuit(p.cuit)} · {CONDICION_IVA_ETIQUETA[p.condicionIva]}
                      {p.telefono && ` · ${p.telefono}`}
                      {p.email && ` · ${p.email}`}
                    </p>
                  </div>
                  {puedeEditar && (
                    <Button variant="ghost" onClick={() => setEdicion(p.id)}>
                      Editar
                    </Button>
                  )}
                </li>
              ),
            )}
          </ul>
        )}
      </Card>
    </section>
  );
}

function ProveedorForm({ proveedor, alCancelar, alGuardar }: { proveedor?: ProveedorDetalle; alCancelar: () => void; alGuardar: () => void }) {
  const [razonSocial, setRazonSocial] = useState(proveedor?.razonSocial ?? '');
  const [cuit, setCuit] = useState(proveedor ? formatCuit(proveedor.cuit) : '');
  const [condicionIva, setCondicionIva] = useState<CondicionIva>(proveedor?.condicionIva ?? 'responsable_inscripto');
  const [telefono, setTelefono] = useState(proveedor?.telefono ?? '');
  const [email, setEmail] = useState(proveedor?.email ?? '');
  const [direccion, setDireccion] = useState(proveedor?.direccion ?? '');
  const [activo, setActivo] = useState(proveedor?.activo ?? true);
  const pedido = useMutation({
    mutationFn: (datos: ProveedorCambioInput) => (proveedor ? api.put<ProveedorDetalle>(`/deposito/proveedores/${proveedor.id}`, datos) : api.post<ProveedorDetalle>('/deposito/proveedores', datos)),
    onSuccess: alGuardar,
  });
  const { campos, general } = erroresDe(pedido.error);
  const enviar = (e: FormEvent) => {
    e.preventDefault();
    pedido.mutate({ razonSocial, cuit, condicionIva, telefono, email, direccion, activo });
  };
  return (
    <Marco titulo={proveedor ? `Editar «${proveedor.razonSocial}»` : 'Nuevo proveedor'} onSubmit={enviar}>
      {general && <FormAlert>{general}</FormAlert>}
      <div className="grid gap-4 sm:grid-cols-[1fr_12rem]">
        <Field label="Razón social" autoFocus={!proveedor} value={razonSocial} onChange={(e) => setRazonSocial(e.target.value)} error={campos.razonSocial} />
        <Field label="CUIT" inputMode="numeric" value={cuit} onChange={(e) => setCuit(e.target.value)} error={campos.cuit} />
      </div>
      <SelectField label="Condición frente al IVA" value={condicionIva} onChange={(e) => setCondicionIva(e.target.value as CondicionIva)} error={campos.condicionIva}>
        {CONDICIONES_IVA.map((c) => (
          <option key={c} value={c}>
            {CONDICION_IVA_ETIQUETA[c]}
          </option>
        ))}
      </SelectField>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Teléfono (opcional)" type="tel" value={telefono} onChange={(e) => setTelefono(e.target.value)} error={campos.telefono} />
        <Field label="Email (opcional)" type="email" value={email} onChange={(e) => setEmail(e.target.value)} error={campos.email} />
      </div>
      <Field label="Dirección (opcional)" value={direccion} onChange={(e) => setDireccion(e.target.value)} error={campos.direccion} />
      {proveedor && <Check label="Se le sigue comprando" checked={activo} onChange={(e) => setActivo(e.target.checked)} />}
      <Pie guardando={pedido.isPending} texto={proveedor ? 'Guardar cambios' : 'Agregar'} alCancelar={alCancelar} />
    </Marco>
  );
}
