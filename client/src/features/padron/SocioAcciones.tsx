// Ficha del socio: adherentes del sepelio, cambio de titular de una conexión y baja del socio.
import { useEffect, useState, type FormEvent } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { HeartHandshake, Plus, UserX } from 'lucide-react';
import {
  formatDate,
  formatNumber,
  type AdherenteInput,
  type ConexionDetalle,
  type ConexionFicha,
  type Page,
  type SocioDetalle,
  type SocioListado,
  type TitularInput,
} from '@shared';
import { api, qs } from '../../lib/api';
import { Button, Field, FormAlert } from '../../components/ui';
import { erroresDe, Marco, Pie } from './formularios';

const PARENTESCOS = ['Cónyuge', 'Hijo/a', 'Padre', 'Madre', 'Hermano/a', 'Nieto/a', 'Suegro/a', 'Otro'];
const hoyLocal = () => new Date(Date.now() - new Date().getTimezoneOffset() * 60_000).toISOString().slice(0, 10);

/* ───────────────────────── Adherentes ───────────────────────── */

interface AdherentesProps {
  socio: SocioDetalle;
  puedeEditar: boolean;
  alGuardar: () => void;
}

export function Adherentes({ socio, puedeEditar, alGuardar }: AdherentesProps) {
  const activos = socio.beneficiarios.filter((b) => b.bajaEl === null);
  const deBaja = socio.beneficiarios.length - activos.length;
  const [agregando, setAgregando] = useState(false);
  const [dandoDeBaja, setDandoDeBaja] = useState<number | null>(null);
  if (activos.length === 0 && !puedeEditar) return null;

  return (
    <section aria-labelledby="ficha-sepelio" className="space-y-3">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h3 id="ficha-sepelio" className="text-sm font-semibold uppercase tracking-wide text-tinta-suave">
          Grupo familiar · {activos.length === 0 ? 'sin adherentes' : `${activos.length} ${activos.length === 1 ? 'adherente' : 'adherentes'}`}
        </h3>
        {puedeEditar && socio.estado === 'activo' && !agregando && (
          <Button variant="secondary" icon={Plus} onClick={() => setAgregando(true)}>
            Agregar adherente
          </Button>
        )}
      </div>
      {agregando && (
        <div className="rounded-2xl border border-linea bg-superficie px-4 py-4">
          <AdherenteForm
            socioId={socio.id}
            alCancelar={() => setAgregando(false)}
            alGuardar={() => {
              setAgregando(false);
              alGuardar();
            }}
          />
        </div>
      )}
      {activos.length > 0 && (
        <ul className="divide-y divide-linea rounded-2xl border border-linea bg-superficie px-4">
          {activos.map((b) => (
            <li key={b.id} className="py-3">
              <div className="flex items-center gap-3">
                <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-marca-tenue text-marca-texto">
                  <HeartHandshake className="size-[1.1rem]" aria-hidden />
                </span>
                <div className="min-w-0 flex-1">
                  <p className="truncate font-semibold text-tinta">{b.nombre}</p>
                  <p className="text-sm text-tinta-suave">
                    {b.parentesco} · DNI <span className="tabular-nums">{formatNumber(b.nroDoc)}</span> · Desde el {formatDate(b.altaEl)}
                  </p>
                </div>
                {puedeEditar && dandoDeBaja !== b.id && (
                  <button type="button" onClick={() => setDandoDeBaja(b.id)} className="min-h-11 shrink-0 px-2 text-sm font-semibold text-marca-texto underline">
                    Dar de baja
                  </button>
                )}
              </div>
              {dandoDeBaja === b.id && (
                <BajaAdherente
                  id={b.id}
                  altaEl={b.altaEl}
                  alCancelar={() => setDandoDeBaja(null)}
                  alGuardar={() => {
                    setDandoDeBaja(null);
                    alGuardar();
                  }}
                />
              )}
            </li>
          ))}
        </ul>
      )}
      {deBaja > 0 && <p className="text-sm text-tinta-suave">{deBaja === 1 ? 'Hay 1 adherente dado de baja.' : `Hay ${deBaja} adherentes dados de baja.`}</p>}
    </section>
  );
}

function AdherenteForm({ socioId, alCancelar, alGuardar }: { socioId: number; alCancelar: () => void; alGuardar: () => void }) {
  const [nombre, setNombre] = useState('');
  const [nroDoc, setNroDoc] = useState('');
  const [parentesco, setParentesco] = useState('');
  const pedido = useMutation({ mutationFn: (datos: AdherenteInput) => api.post<SocioDetalle>(`/padron/socios/${socioId}/adherentes`, datos), onSuccess: alGuardar });
  const { campos, general } = erroresDe(pedido.error);
  const enviar = (e: FormEvent) => {
    e.preventDefault();
    pedido.mutate({ nombre, nroDoc, parentesco });
  };
  return (
    <Marco titulo="Nuevo adherente" onSubmit={enviar}>
      {general && <FormAlert>{general}</FormAlert>}
      <Field label="Nombre" autoFocus value={nombre} onChange={(e) => setNombre(e.target.value)} error={campos.nombre} hint="Apellido, Nombres." />
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="DNI" inputMode="numeric" value={nroDoc} onChange={(e) => setNroDoc(e.target.value)} error={campos.nroDoc} />
        <Field label="Parentesco" list="parentescos" value={parentesco} onChange={(e) => setParentesco(e.target.value)} error={campos.parentesco} />
        <datalist id="parentescos">
          {PARENTESCOS.map((p) => (
            <option key={p} value={p} />
          ))}
        </datalist>
      </div>
      <p className="text-sm text-tinta-suave">Cuenta en la cuota de sepelio desde este mes.</p>
      <Pie guardando={pedido.isPending} texto="Agregar" alCancelar={alCancelar} />
    </Marco>
  );
}

function BajaAdherente({ id, altaEl, alCancelar, alGuardar }: { id: number; altaEl: string; alCancelar: () => void; alGuardar: () => void }) {
  const [bajaEl, setBajaEl] = useState(hoyLocal);
  const pedido = useMutation({ mutationFn: () => api.post<SocioDetalle>(`/padron/adherentes/${id}/baja`, { bajaEl }), onSuccess: alGuardar });
  const { campos, general } = erroresDe(pedido.error);
  return (
    <div className="mt-3 pl-12">
      <Marco
        onSubmit={(e) => {
          e.preventDefault();
          pedido.mutate();
        }}
      >
        {general && <FormAlert>{general}</FormAlert>}
        <Field label="Último día con cobertura" type="date" min={altaEl} max={hoyLocal()} value={bajaEl} onChange={(e) => setBajaEl(e.target.value)} error={campos.bajaEl} />
        <Pie guardando={pedido.isPending} texto="Dar de baja" alCancelar={alCancelar} />
      </Marco>
    </div>
  );
}

/* ───────────────────────── Cambio de titular ───────────────────────── */

interface CambioTitularProps {
  conexion: ConexionDetalle;
  socioActual: number;
  alCerrar: () => void;
  alGuardar: (ficha: ConexionFicha) => void;
}

export function CambioTitular({ conexion, socioActual, alCerrar, alGuardar }: CambioTitularProps) {
  const [texto, setTexto] = useState('');
  const [q, setQ] = useState('');
  const [elegido, setElegido] = useState<SocioListado | null>(null);
  useEffect(() => {
    const t = setTimeout(() => setQ(texto.trim()), 250);
    return () => clearTimeout(t);
  }, [texto]);
  const busqueda = useQuery({
    queryKey: ['padron-socios', q, '', 'titular'],
    queryFn: () => api.get<Page<SocioListado>>(`/padron/socios${qs({ q, limit: 6 })}`),
    enabled: q.length >= 2,
  });
  const candidatos = (busqueda.data?.items ?? []).filter((s) => s.id !== socioActual && s.estado === 'activo');
  const pedido = useMutation({ mutationFn: (datos: TitularInput) => api.post<ConexionFicha>(`/padron/conexiones/${conexion.id}/titular`, datos), onSuccess: alGuardar });
  const { campos, general } = erroresDe(pedido.error);

  return (
    <div className="space-y-4 rounded-2xl border border-linea bg-superficie px-4 py-4">
      <p className="font-semibold text-tinta">Cambiar el titular de la conexión {conexion.numero}</p>
      <p className="text-sm text-tinta-suave">
        La conexión pasa con sus servicios y medidores. Lo ya facturado sigue a nombre de quien era titular, por eso hace falta que no tenga deuda.
      </p>
      {(general ?? campos.socioId) && <FormAlert>{general ?? campos.socioId}</FormAlert>}
      {elegido ? (
        <div className="space-y-3">
          <p className="text-tinta">
            Nuevo titular: <span className="font-semibold">{elegido.nombre}</span> · socio <span className="tabular-nums">{elegido.numero}</span>
          </p>
          <div className="flex flex-wrap gap-3">
            <Button loading={pedido.isPending} onClick={() => pedido.mutate({ socioId: elegido.id })}>
              Cambiar el titular
            </Button>
            <Button variant="secondary" onClick={() => setElegido(null)}>
              Elegir otro
            </Button>
          </div>
        </div>
      ) : (
        <>
          <Field label="Buscar el socio nuevo" autoFocus value={texto} onChange={(e) => setTexto(e.target.value)} hint="Nombre, DNI o número de socio. Si todavía no es socio, primero dalo de alta." />
          {candidatos.length > 0 && (
            <ul className="divide-y divide-linea rounded-xl border border-linea">
              {candidatos.map((s) => (
                <li key={s.id}>
                  <button type="button" onClick={() => setElegido(s)} className="flex min-h-11 w-full items-center gap-3 px-3 py-2 text-left hover:bg-marca-tenue">
                    <span className="tabular-nums text-tinta-suave">{s.numero}</span>
                    <span className="min-w-0 flex-1 truncate font-semibold text-tinta">{s.nombre}</span>
                  </button>
                </li>
              ))}
            </ul>
          )}
          {q.length >= 2 && busqueda.isSuccess && candidatos.length === 0 && <p className="text-sm text-tinta-suave">No encontramos socios activos con eso.</p>}
        </>
      )}
      <Button variant="secondary" onClick={alCerrar}>
        Cancelar
      </Button>
    </div>
  );
}

/* ───────────────────────── Baja del socio ───────────────────────── */

export function BajaSocio({ socio, alGuardar }: { socio: SocioDetalle; alGuardar: () => void }) {
  const [confirmando, setConfirmando] = useState(false);
  const pedido = useMutation({ mutationFn: () => api.post<SocioDetalle>(`/padron/socios/${socio.id}/baja`), onSuccess: alGuardar });
  const { general } = erroresDe(pedido.error);
  if (!confirmando) {
    return (
      <Button variant="ghost" icon={UserX} onClick={() => setConfirmando(true)}>
        Dar de baja al socio
      </Button>
    );
  }
  return (
    <div className="w-full space-y-3 rounded-2xl border border-linea bg-superficie px-4 py-4">
      <p className="text-tinta">
        ¿Dar de baja a <span className="font-semibold">{socio.nombre}</span>? No le queda ningún servicio. Su historia (facturas, pagos, reclamos) queda guardada.
      </p>
      {general && <FormAlert>{general}</FormAlert>}
      <div className="flex flex-wrap gap-3">
        <Button variant="danger" loading={pedido.isPending} onClick={() => pedido.mutate()}>
          Dar de baja
        </Button>
        <Button variant="secondary" onClick={() => setConfirmando(false)}>
          Cancelar
        </Button>
      </div>
    </div>
  );
}
