// Ficha del socio: adherentes del sepelio, cambio de titular de una conexión y baja del socio.
import { useState, type FormEvent } from 'react';
import { useMutation } from '@tanstack/react-query';
import { Hourglass, HeartHandshake, Plus, UserX } from 'lucide-react';
import {
  formatDate,
  formatNumber,
  type AdherenteInput,
  type ConexionDetalle,
  type CoberturaSocial,
  type ConexionFicha,
  type SocioDetalle,
  type SocioListado,
  type TitularInput,
} from '@shared';
import { api } from '../../lib/api';
import { BuscarSocio } from '../../components/BuscarSocio';
import { Button, Field, FormAlert } from '../../components/ui';
import { SERVICIO_CORTO } from '../../components/servicios';
import { erroresDe, Marco, Pie } from './formularios';

const PARENTESCOS = ['Cónyuge', 'Hijo/a', 'Padre', 'Madre', 'Hermano/a', 'Nieto/a', 'Suegro/a', 'Otro'];
const hoyLocal = () => new Date(Date.now() - new Date().getTimezoneOffset() * 60_000).toISOString().slice(0, 10);

/* ───────────────────────── Adherentes ───────────────────────── */

/** «Sepelio desde el 10/07/2026 · Nichos desde el 01/02/2027»: los servicios que todavía no lo cubren. */
function enCarencia(coberturas: CoberturaSocial[], desdeDe: (c: CoberturaSocial) => string | undefined, hoy: string): string | null {
  const esperas = coberturas.flatMap((c) => {
    const desde = desdeDe(c);
    return desde && desde > hoy ? [`${SERVICIO_CORTO[c.servicio]} desde el ${formatDate(desde)}`] : [];
  });
  return esperas.length ? esperas.join(' · ') : null;
}

function Carencia({ texto }: { texto: string }) {
  return (
    <p className="mt-1 flex items-start gap-1.5 text-sm font-medium text-alerta">
      <Hourglass className="mt-0.5 size-3.5 shrink-0" aria-hidden />
      <span>En carencia: {texto}</span>
    </p>
  );
}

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
  const hoy = hoyLocal();
  const titular = enCarencia(socio.coberturas, (c) => c.titularDesde, hoy);
  if (activos.length === 0 && !puedeEditar && !titular) return null;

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
      {titular && (
        <div className="rounded-xl bg-alerta-tenue px-4 py-2.5">
          <Carencia texto={`al titular, ${titular}`} />
        </div>
      )}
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
                  {(() => {
                    const texto = enCarencia(socio.coberturas, (c) => c.adherentes.find((a) => a.id === b.id)?.desde, hoy);
                    return texto && <Carencia texto={texto} />;
                  })()}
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
  const [elegido, setElegido] = useState<SocioListado | null>(null);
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
          <BuscarSocio label="Buscar el socio nuevo" excepto={socioActual} alElegir={setElegido} hint="Nombre, DNI o número de socio. Si todavía no es socio, primero dalo de alta." />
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
