// Banco ortopédico: los elementos que la cooperativa presta (camas, sillas de ruedas, muletas), quién
// tiene cada uno y desde cuándo. No se factura.
import { useState, type FormEvent } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Accessibility, PackagePlus } from 'lucide-react';
import {
  formatDate,
  type BancoOrtopedico,
  type DevolverInput,
  type ElementoCambioInput,
  type ElementoNuevoInput,
  type ElementoPrestamo,
  type PrestarInput,
  type SocioListado,
} from '@shared';
import { api, errorMessage } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { BuscarSocio } from '../../components/BuscarSocio';
import { Badge, Button, Card, Check, Empty, ErrorState, Field, FormAlert, PageHeader, Skeleton } from '../../components/ui';
import { erroresDe, Marco, Pie } from '../padron/formularios';

type Edicion = { que: 'nuevo' } | { que: 'editar' | 'prestar' | 'devolver'; elemento: ElementoPrestamo };

export function BancoOrtopedicoPage() {
  const { hasRole } = useAuth();
  const puedeAtender = hasRole('cajero') || hasRole('facturacion') || hasRole('admin');
  const consulta = useQuery({ queryKey: ['banco-ortopedico'], queryFn: () => api.get<BancoOrtopedico>('/banco-ortopedico') });
  const [edicion, setEdicion] = useState<Edicion | null>(null);
  const qc = useQueryClient();
  const listo = () => {
    setEdicion(null);
    void qc.invalidateQueries({ queryKey: ['banco-ortopedico'] });
  };
  const b = consulta.data;

  return (
    <>
      <PageHeader
        title="Banco ortopédico"
        description="Lo que la cooperativa presta a sus socios y quién tiene cada cosa."
        actions={
          puedeAtender && (
            <Button icon={PackagePlus} onClick={() => setEdicion({ que: 'nuevo' })}>
              Nuevo elemento
            </Button>
          )
        }
      />
      {edicion?.que === 'nuevo' && (
        <Card className="mb-4 px-5 py-5">
          <ElementoForm alCancelar={() => setEdicion(null)} alGuardar={listo} />
        </Card>
      )}
      {consulta.isPending ? (
        <Skeleton className="h-60 w-full rounded-2xl" />
      ) : consulta.isError || !b ? (
        <ErrorState message={errorMessage(consulta.error)} onRetry={() => void consulta.refetch()} />
      ) : b.elementos.length === 0 ? (
        <Card>
          <Empty icon={Accessibility} title="Todavía no hay elementos cargados">
            Camas ortopédicas, sillas de ruedas, andadores, muletas: cada uno con su código de inventario.
          </Empty>
        </Card>
      ) : (
        <>
          {b.vencidos > 0 && (
            <div className="mb-4">
              <FormAlert>{b.vencidos === 1 ? 'Hay un préstamo pasado de la fecha prevista.' : `Hay ${b.vencidos} préstamos pasados de la fecha prevista.`}</FormAlert>
            </div>
          )}
          <Card className="overflow-hidden">
            <ul className="divide-y divide-linea">
              {b.elementos.map((e) =>
                edicion && edicion.que !== 'nuevo' && edicion.elemento.id === e.id ? (
                  <li key={e.id} className="px-5 py-5">
                    {edicion.que === 'editar' ? (
                      <ElementoForm elemento={e} alCancelar={() => setEdicion(null)} alGuardar={listo} />
                    ) : edicion.que === 'prestar' ? (
                      <Prestar elemento={e} alCancelar={() => setEdicion(null)} alGuardar={listo} />
                    ) : (
                      <Devolver elemento={e} alCancelar={() => setEdicion(null)} alGuardar={listo} />
                    )}
                  </li>
                ) : (
                  <li key={e.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-5 py-4">
                    <div className="min-w-0 flex-1">
                      <p className="flex flex-wrap items-center gap-2 font-semibold text-tinta">
                        <span className="tabular-nums text-tinta-suave">{e.codigo}</span> {e.nombre}
                        {!e.activo ? <Badge>Fuera de uso</Badge> : e.prestamo ? <Badge tone={e.prestamo.vencido ? 'peligro' : 'alerta'}>{e.prestamo.vencido ? 'Vencido' : 'Prestado'}</Badge> : <Badge tone="exito">Disponible</Badge>}
                      </p>
                      {e.prestamo && (
                        <p className="text-sm text-tinta-suave">
                          {e.prestamo.socio.nombre} (socio {e.prestamo.socio.numero}) · desde el {formatDate(e.prestamo.desde)}
                          {e.prestamo.hastaPrevisto && ` · hasta el ${formatDate(e.prestamo.hastaPrevisto)}`}
                        </p>
                      )}
                    </div>
                    {puedeAtender && (
                      <div className="flex flex-wrap gap-2">
                        {e.prestamo ? (
                          <Button variant="secondary" onClick={() => setEdicion({ que: 'devolver', elemento: e })}>
                            Devolver
                          </Button>
                        ) : (
                          e.activo && (
                            <Button variant="secondary" onClick={() => setEdicion({ que: 'prestar', elemento: e })}>
                              Prestar
                            </Button>
                          )
                        )}
                        <Button variant="ghost" onClick={() => setEdicion({ que: 'editar', elemento: e })}>
                          Editar
                        </Button>
                      </div>
                    )}
                  </li>
                ),
              )}
            </ul>
          </Card>
        </>
      )}
    </>
  );
}

function ElementoForm({ elemento, alCancelar, alGuardar }: { elemento?: ElementoPrestamo; alCancelar: () => void; alGuardar: () => void }) {
  const [nombre, setNombre] = useState(elemento?.nombre ?? '');
  const [codigo, setCodigo] = useState(elemento?.codigo ?? '');
  const [activo, setActivo] = useState(elemento?.activo ?? true);
  const pedido = useMutation({
    mutationFn: (datos: ElementoNuevoInput | ElementoCambioInput) =>
      elemento ? api.put<ElementoPrestamo>(`/banco-ortopedico/elementos/${elemento.id}`, datos) : api.post<ElementoPrestamo>('/banco-ortopedico/elementos', datos),
    onSuccess: alGuardar,
  });
  const { campos, general } = erroresDe(pedido.error);
  const enviar = (e: FormEvent) => {
    e.preventDefault();
    pedido.mutate(elemento ? { nombre, codigo, activo } : { nombre, codigo });
  };
  return (
    <Marco titulo={elemento ? `Editar ${elemento.codigo}` : 'Nuevo elemento'} onSubmit={enviar}>
      {general && <FormAlert>{general}</FormAlert>}
      <div className="grid gap-4 sm:grid-cols-[1fr_10rem]">
        <Field label="Qué es" autoFocus value={nombre} onChange={(e) => setNombre(e.target.value)} error={campos.nombre} hint="Por ejemplo: «Cama ortopédica» o «Silla de ruedas»." />
        <Field label="Código" value={codigo} onChange={(e) => setCodigo(e.target.value)} error={campos.codigo} hint="El del inventario." />
      </div>
      {elemento && <Check label="En uso (se puede prestar)" checked={activo} onChange={(e) => setActivo(e.target.checked)} />}
      <Pie guardando={pedido.isPending} texto={elemento ? 'Guardar cambios' : 'Agregar'} alCancelar={alCancelar} />
    </Marco>
  );
}

function Prestar({ elemento, alCancelar, alGuardar }: { elemento: ElementoPrestamo; alCancelar: () => void; alGuardar: () => void }) {
  const [socio, setSocio] = useState<SocioListado | null>(null);
  const [hastaPrevisto, setHastaPrevisto] = useState('');
  const [nota, setNota] = useState('');
  const pedido = useMutation({ mutationFn: (datos: PrestarInput) => api.post<ElementoPrestamo>(`/banco-ortopedico/elementos/${elemento.id}/prestar`, datos), onSuccess: alGuardar });
  const { campos, general } = erroresDe(pedido.error);
  if (!socio) {
    return (
      <div className="space-y-4">
        <p className="font-semibold text-tinta">Prestar {elemento.nombre.toLowerCase()} ({elemento.codigo})</p>
        <BuscarSocio label="¿A qué socio?" alElegir={setSocio} />
        <Pie guardando={false} texto="" alCancelar={alCancelar} soloCancelar />
      </div>
    );
  }
  return (
    <Marco
      titulo={`Prestar ${elemento.nombre.toLowerCase()} a ${socio.nombre}`}
      onSubmit={(e) => {
        e.preventDefault();
        pedido.mutate({ socioId: socio.id, hastaPrevisto: hastaPrevisto || null, nota });
      }}
    >
      {(general ?? campos.socioId) && <FormAlert>{general ?? campos.socioId}</FormAlert>}
      <Field label="Hasta cuándo se usaría (opcional)" type="date" value={hastaPrevisto} onChange={(e) => setHastaPrevisto(e.target.value)} error={campos.hastaPrevisto} />
      <Field label="Nota (opcional)" value={nota} onChange={(e) => setNota(e.target.value)} error={campos.nota} hint="Por ejemplo: «Recuperación de una operación»." />
      <Pie guardando={pedido.isPending} texto="Prestar" alCancelar={alCancelar} />
    </Marco>
  );
}

function Devolver({ elemento, alCancelar, alGuardar }: { elemento: ElementoPrestamo; alCancelar: () => void; alGuardar: () => void }) {
  const [nota, setNota] = useState('');
  const pedido = useMutation({ mutationFn: (datos: DevolverInput) => api.post<ElementoPrestamo>(`/banco-ortopedico/elementos/${elemento.id}/devolver`, datos), onSuccess: alGuardar });
  const { campos, general } = erroresDe(pedido.error);
  return (
    <Marco
      titulo={`Devolución de ${elemento.nombre.toLowerCase()} (${elemento.codigo})`}
      onSubmit={(e) => {
        e.preventDefault();
        pedido.mutate({ nota });
      }}
    >
      {general && <FormAlert>{general}</FormAlert>}
      <p className="text-sm text-tinta-suave">Lo tenía {elemento.prestamo?.socio.nombre} desde el {elemento.prestamo ? formatDate(elemento.prestamo.desde) : ''}. Queda disponible desde hoy.</p>
      <Field label="Cómo vuelve (opcional)" value={nota} onChange={(e) => setNota(e.target.value)} error={campos.nota} hint="Por ejemplo: «En buen estado» o «Le falta un apoyabrazos»." />
      <Pie guardando={pedido.isPending} texto="Registrar la devolución" alCancelar={alCancelar} />
    </Marco>
  );
}
