// Zonas y rutas del padrón: las zonas agrupan conexiones (urbanas o rurales) y las rutas son los
// recorridos de lectura dentro de cada zona. Se crean, se renombran y se borran si están vacías.
import { useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { MapPinned, Plus, Route } from 'lucide-react';
import { formatNumber, TIPOS_ZONA, type RutaEnZona, type RutaInput, type TipoZona, type ZonaDetalle, type ZonaInput, type ZonasYRutas } from '@shared';
import { api, errorMessage } from '../../lib/api';
import { Modal } from '../../components/Modal';
import { Badge, Button, Empty, ErrorState, Field, FormAlert, SelectField, Skeleton } from '../../components/ui';
import { erroresDe, Marco, Pie } from './formularios';

const TIPO_ETIQUETA: Record<TipoZona, string> = { urbana: 'Urbana', rural: 'Rural' };
const conexiones = (n: number) => (n === 0 ? 'sin conexiones' : n === 1 ? '1 conexión' : `${formatNumber(n)} conexiones`);

type Edicion =
  | { que: 'zona-nueva' }
  | { que: 'zona'; zona: ZonaDetalle }
  | { que: 'ruta-nueva'; zonaId: number }
  | { que: 'ruta'; ruta: RutaEnZona }
  | { que: 'borrar-zona'; zona: ZonaDetalle }
  | { que: 'borrar-ruta'; ruta: RutaEnZona };

export function ZonasYRutasDialog({ onClose }: { onClose: () => void }) {
  const qc = useQueryClient();
  const consulta = useQuery({ queryKey: ['zonas-rutas'], queryFn: () => api.get<ZonasYRutas>('/padron/zonas') });
  const [edicion, setEdicion] = useState<Edicion | null>(null);
  const listo = () => {
    setEdicion(null);
    for (const key of ['zonas-rutas', 'padron-resumen', 'padron-opciones', 'lecturas']) void qc.invalidateQueries({ queryKey: [key] });
  };
  const zonas = consulta.data?.zonas ?? [];

  return (
    <Modal wide title="Zonas y rutas" description="Las zonas agrupan las conexiones; las rutas son los recorridos de lectura de cada zona." onClose={onClose}>
      {consulta.isPending ? (
        <Skeleton className="h-48 w-full rounded-2xl" />
      ) : consulta.isError ? (
        <ErrorState message={errorMessage(consulta.error)} onRetry={() => void consulta.refetch()} />
      ) : (
        <div className="space-y-4">
          {edicion?.que === 'zona-nueva' ? (
            <div className="rounded-2xl border border-linea p-4">
              <ZonaForm alCancelar={() => setEdicion(null)} alGuardar={listo} />
            </div>
          ) : (
            <Button variant="secondary" icon={Plus} onClick={() => setEdicion({ que: 'zona-nueva' })}>
              Nueva zona
            </Button>
          )}
          {zonas.length === 0 ? (
            <Empty icon={MapPinned} title="Todavía no hay zonas">
              Por ejemplo «Centro» (urbana) o «Colonia Norte» (rural). Después, dentro de cada una, las rutas de lectura.
            </Empty>
          ) : (
            <ul className="space-y-3">
              {zonas.map((z) => (
                <li key={z.id} className="rounded-2xl border border-linea">
                  {edicion?.que === 'zona' && edicion.zona.id === z.id ? (
                    <div className="p-4">
                      <ZonaForm zona={z} alCancelar={() => setEdicion(null)} alGuardar={listo} />
                    </div>
                  ) : (
                    <div className="flex flex-wrap items-center gap-x-3 gap-y-2 px-4 py-3">
                      <div className="min-w-0 flex-1">
                        <p className="flex flex-wrap items-center gap-2 font-semibold text-tinta">
                          {z.nombre} <Badge>{TIPO_ETIQUETA[z.tipo]}</Badge>
                        </p>
                        <p className="text-sm text-tinta-suave">{conexiones(z.conexiones)}</p>
                      </div>
                      <Button variant="ghost" onClick={() => setEdicion({ que: 'zona', zona: z })}>
                        Editar
                      </Button>
                      {z.rutas.length === 0 && z.conexiones === 0 && (
                        <Button variant="ghost" onClick={() => setEdicion({ que: 'borrar-zona', zona: z })}>
                          Borrar
                        </Button>
                      )}
                    </div>
                  )}
                  {edicion?.que === 'borrar-zona' && edicion.zona.id === z.id && (
                    <Borrar texto={`¿Borrar la zona «${z.nombre}»?`} ruta={`/padron/zonas/${z.id}`} alCancelar={() => setEdicion(null)} alBorrar={listo} />
                  )}

                  <ul className="divide-y divide-linea border-t border-linea">
                    {z.rutas.map((r) => (
                      <li key={r.id} className="px-4 py-2.5 sm:pl-8">
                        {edicion?.que === 'ruta' && edicion.ruta.id === r.id ? (
                          <RutaForm ruta={r} zonas={zonas} alCancelar={() => setEdicion(null)} alGuardar={listo} />
                        ) : (
                          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
                            <Route className="size-4 shrink-0 text-tinta-suave" aria-hidden />
                            <div className="min-w-0 flex-1">
                              <p className="font-medium text-tinta">{r.nombre}</p>
                              <p className="text-sm text-tinta-suave">
                                {conexiones(r.conexiones)} · {r.operario ? `lee ${r.operario.nombre}` : 'sin operario'}
                              </p>
                            </div>
                            <Button variant="ghost" onClick={() => setEdicion({ que: 'ruta', ruta: r })}>
                              Editar
                            </Button>
                            {r.conexiones === 0 && (
                              <Button variant="ghost" onClick={() => setEdicion({ que: 'borrar-ruta', ruta: r })}>
                                Borrar
                              </Button>
                            )}
                          </div>
                        )}
                        {edicion?.que === 'borrar-ruta' && edicion.ruta.id === r.id && (
                          <Borrar texto={`¿Borrar la ruta «${r.nombre}»?`} ruta={`/padron/rutas/${r.id}`} alCancelar={() => setEdicion(null)} alBorrar={listo} />
                        )}
                      </li>
                    ))}
                    <li className="px-4 py-2.5 sm:pl-8">
                      {edicion?.que === 'ruta-nueva' && edicion.zonaId === z.id ? (
                        <RutaForm zonaId={z.id} zonas={zonas} alCancelar={() => setEdicion(null)} alGuardar={listo} />
                      ) : (
                        <button type="button" onClick={() => setEdicion({ que: 'ruta-nueva', zonaId: z.id })} className="inline-flex min-h-11 items-center gap-2 text-sm font-semibold text-marca-texto">
                          <Plus className="size-4" aria-hidden />
                          Nueva ruta en {z.nombre}
                        </button>
                      )}
                    </li>
                  </ul>
                </li>
              ))}
            </ul>
          )}
          <p className="text-sm text-tinta-suave">
            Una zona o una ruta se borra solo si está vacía: primero se pasan sus conexiones a otra desde la ficha de cada una. El operario de cada ruta se
            asigna en Lecturas.
          </p>
        </div>
      )}
    </Modal>
  );
}

function ZonaForm({ zona, alCancelar, alGuardar }: { zona?: ZonaDetalle; alCancelar: () => void; alGuardar: () => void }) {
  const [nombre, setNombre] = useState(zona?.nombre ?? '');
  const [tipo, setTipo] = useState<TipoZona>(zona?.tipo ?? 'urbana');
  const pedido = useMutation({
    mutationFn: (datos: ZonaInput) => (zona ? api.put<ZonaDetalle>(`/padron/zonas/${zona.id}`, datos) : api.post<ZonaDetalle>('/padron/zonas', datos)),
    onSuccess: alGuardar,
  });
  const { campos, general } = erroresDe(pedido.error);
  const enviar = (e: FormEvent) => {
    e.preventDefault();
    pedido.mutate({ nombre, tipo });
  };
  return (
    <Marco titulo={zona ? `Editar «${zona.nombre}»` : 'Nueva zona'} onSubmit={enviar}>
      {general && <FormAlert>{general}</FormAlert>}
      <div className="grid gap-4 sm:grid-cols-[1fr_10rem]">
        <Field label="Nombre" autoFocus value={nombre} onChange={(e) => setNombre(e.target.value)} error={campos.nombre} />
        <SelectField label="Tipo" value={tipo} onChange={(e) => setTipo(e.target.value as TipoZona)} error={campos.tipo}>
          {TIPOS_ZONA.map((t) => (
            <option key={t} value={t}>
              {TIPO_ETIQUETA[t]}
            </option>
          ))}
        </SelectField>
      </div>
      <Pie guardando={pedido.isPending} texto={zona ? 'Guardar cambios' : 'Agregar'} alCancelar={alCancelar} />
    </Marco>
  );
}

function RutaForm({ ruta, zonaId, zonas, alCancelar, alGuardar }: { ruta?: RutaEnZona; zonaId?: number; zonas: ZonaDetalle[]; alCancelar: () => void; alGuardar: () => void }) {
  const [nombre, setNombre] = useState(ruta?.nombre ?? '');
  const [zona, setZona] = useState(String(ruta?.zonaId ?? zonaId ?? ''));
  const pedido = useMutation({
    mutationFn: (datos: RutaInput) => (ruta ? api.put<RutaEnZona>(`/padron/rutas/${ruta.id}`, datos) : api.post<RutaEnZona>('/padron/rutas', datos)),
    onSuccess: alGuardar,
  });
  const { campos, general } = erroresDe(pedido.error);
  const enviar = (e: FormEvent) => {
    e.preventDefault();
    pedido.mutate({ nombre, zonaId: Number(zona) });
  };
  return (
    <Marco titulo={ruta ? `Editar «${ruta.nombre}»` : 'Nueva ruta'} onSubmit={enviar}>
      {general && <FormAlert>{general}</FormAlert>}
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Nombre" autoFocus value={nombre} onChange={(e) => setNombre(e.target.value)} error={campos.nombre} hint="Por ejemplo: «Ruta 3 · Barrio Norte»." />
        <SelectField label="Zona" value={zona} onChange={(e) => setZona(e.target.value)} error={campos.zonaId}>
          {zonas.map((z) => (
            <option key={z.id} value={z.id}>
              {z.nombre}
            </option>
          ))}
        </SelectField>
      </div>
      <Pie guardando={pedido.isPending} texto={ruta ? 'Guardar cambios' : 'Agregar'} alCancelar={alCancelar} />
    </Marco>
  );
}

function Borrar({ texto, ruta, alCancelar, alBorrar }: { texto: string; ruta: string; alCancelar: () => void; alBorrar: () => void }) {
  const pedido = useMutation({ mutationFn: () => api.del<{ id: number }>(ruta), onSuccess: alBorrar });
  return (
    <div className="space-y-3 border-t border-linea px-4 py-3">
      <p className="font-semibold text-tinta">{texto}</p>
      {pedido.error && <FormAlert>{errorMessage(pedido.error)}</FormAlert>}
      <div className="flex flex-wrap gap-2">
        <Button variant="danger" loading={pedido.isPending} onClick={() => pedido.mutate()}>
          Sí, borrar
        </Button>
        <Button variant="secondary" onClick={alCancelar}>
          Cancelar
        </Button>
      </div>
    </div>
  );
}
