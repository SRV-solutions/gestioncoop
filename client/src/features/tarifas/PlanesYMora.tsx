// Planes (el abono fijo de los servicios sin medidor), reglas de vencimiento, mora y corte, y la carencia de
// los servicios sociales.
import { useState, type FormEvent } from 'react';
import { useMutation } from '@tanstack/react-query';
import { Plus, Wifi } from 'lucide-react';
import {
  formatMoney,
  formatNumber,
  formatPorcentaje,
  SERVICIO_ETIQUETA,
  SERVICIOS_POR_ADHERENTES,
  SERVICIOS_POR_PLAN,
  type Carencias,
  type ParametrosFacturacion,
  type PlanDetalle,
  type PlanNuevoInput,
  type ServicioPorPlan,
  type TarifasResumen,
} from '@shared';
import { api, ApiError, errorMessage } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { Modal } from '../../components/Modal';
import { SERVICIO_CORTO, SERVICIO_ICON } from '../../components/servicios';
import { Button, Card, Check, Empty, Field, FormAlert, SelectField } from '../../components/ui';

interface Props {
  datos: TarifasResumen;
  puedeEditar: boolean;
  alCambiar: () => void;
}

const LISTA_DE_SERVICIOS = new Intl.ListFormat('es', { type: 'conjunction' }).format(SERVICIOS_POR_PLAN.map((s) => SERVICIO_ETIQUETA[s].toLowerCase()));

export function PlanesYMora({ datos, puedeEditar, alCambiar }: Props) {
  const [plan, setPlan] = useState<PlanDetalle | null>(null);
  const [creando, setCreando] = useState(false);
  const { me } = useAuth();
  const presta = me?.cooperativa?.servicios ?? [];
  // Los servicios sociales que presta la cooperativa, o los que ya tienen carencia cargada.
  const sociales = SERVICIOS_POR_ADHERENTES.filter((s) => presta.includes(s) || datos.carencias[s] !== undefined);
  return (
    <div className="grid items-start gap-6 xl:grid-cols-2">
      <section aria-labelledby="titulo-planes">
        <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
          <h3 id="titulo-planes" className="text-sm font-semibold uppercase tracking-wide text-tinta-suave">
            Planes
          </h3>
          {puedeEditar && (
            <Button variant="secondary" icon={Plus} onClick={() => setCreando(true)}>
              Nuevo plan
            </Button>
          )}
        </div>
        <Card className="overflow-hidden">
          {datos.planes.length === 0 ? (
            <Empty icon={Wifi} title="No hay planes cargados">
              Los planes son los abonos fijos de los servicios sin medidor: {LISTA_DE_SERVICIOS}. Si la cooperativa no presta ninguno, no hace falta cargar planes.
            </Empty>
          ) : (
            <ul className="divide-y divide-linea">
              {datos.planes.map((p) => {
                const Icon = SERVICIO_ICON[p.servicio];
                return (
                  <li key={p.id} className="flex flex-wrap items-center gap-x-4 gap-y-2 px-5 py-4">
                    <span className="grid size-10 shrink-0 place-items-center rounded-xl bg-marca-tenue text-marca-texto">
                      <Icon className="size-5" aria-hidden />
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="font-semibold text-tinta">{p.nombre}</p>
                      <p className="text-sm text-tinta-suave">
                        {SERVICIO_CORTO[p.servicio]} · {formatNumber(p.conexiones)} {p.conexiones === 1 ? 'conexión' : 'conexiones'}
                      </p>
                    </div>
                    <p className="text-right">
                      <span className="text-lg font-bold tabular-nums text-tinta">{formatMoney(p.precio)}</span>
                      <span className="block text-xs text-tinta-suave">por mes</span>
                    </p>
                    {puedeEditar && (
                      <Button variant="secondary" onClick={() => setPlan(p)}>
                        Cambiar precio
                      </Button>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </Card>
        <p className="mt-2 text-sm text-tinta-suave">Si una conexión se da de alta o de baja a mitad de mes, paga la parte proporcional a los días.</p>
      </section>

      <section aria-labelledby="titulo-mora">
        <h3 id="titulo-mora" className="mb-2 text-sm font-semibold uppercase tracking-wide text-tinta-suave">
          Vencimientos, mora y cortes
        </h3>
        <Card className="px-5 py-5">{puedeEditar ? <FormParametros actuales={datos.parametros} alCambiar={alCambiar} /> : <ParametrosLectura p={datos.parametros} />}</Card>
      </section>

      {sociales.length > 0 && (
        <section aria-labelledby="titulo-carencia">
          <h3 id="titulo-carencia" className="mb-2 text-sm font-semibold uppercase tracking-wide text-tinta-suave">
            Carencia de los servicios sociales
          </h3>
          <Card className="px-5 py-5">
            {puedeEditar ? <FormCarencias servicios={sociales} actuales={datos.carencias} alCambiar={alCambiar} /> : <CarenciasLectura servicios={sociales} c={datos.carencias} />}
          </Card>
          <p className="mt-2 text-sm text-tinta-suave">
            Los meses desde que alguien se adhiere hasta que el servicio lo cubre; la cuota se paga desde el alta. Se cuenta sobre el alta de cada uno, así que
            un cambio rige para todos. En la ficha del socio se ve quién está en carencia y hasta cuándo.
          </p>
        </section>
      )}

      {creando && (
        <PlanNuevoDialog
          onClose={() => setCreando(false)}
          onSaved={() => {
            setCreando(false);
            alCambiar();
          }}
        />
      )}
      {plan && (
        <PrecioDialog
          plan={plan}
          onClose={() => setPlan(null)}
          onSaved={() => {
            setPlan(null);
            alCambiar();
          }}
        />
      )}
    </div>
  );
}

const meses = (n: number | undefined) => (!n ? 'Sin carencia' : n === 1 ? '1 mes' : `${n} meses`);

function CarenciasLectura({ servicios, c }: { servicios: readonly (keyof Carencias)[]; c: Carencias }) {
  return (
    <dl className="divide-y divide-linea/70">
      {servicios.map((s) => (
        <div key={s} className="flex flex-wrap justify-between gap-x-4 py-2.5">
          <dt className="text-tinta-suave">{SERVICIO_ETIQUETA[s]}</dt>
          <dd className="font-semibold text-tinta">{meses(c[s])}</dd>
        </div>
      ))}
    </dl>
  );
}

function FormCarencias({ servicios, actuales, alCambiar }: { servicios: readonly (keyof Carencias)[]; actuales: Carencias; alCambiar: () => void }) {
  const [valores, setValores] = useState<Record<string, string>>(() => Object.fromEntries(servicios.map((s) => [s, String(actuales[s] ?? 0)])));
  const [errores, setErrores] = useState<Record<string, string>>({});
  const guardar = useMutation({
    mutationFn: (carencias: Carencias) => api.put<Carencias>('/tarifas/carencias', { carencias }),
    onSuccess: alCambiar,
    onError: (err) => setErrores(err instanceof ApiError && err.fields ? err.fields : {}),
  });
  const enviar = (e: FormEvent) => {
    e.preventDefault();
    setErrores({});
    // Lo que no es un número entero va tal cual: la API dice qué está mal.
    guardar.mutate(Object.fromEntries(servicios.map((s) => [s, /^\d+$/.test(valores[s]!.trim()) ? Number(valores[s]) : valores[s]])) as Carencias);
  };
  return (
    <form onSubmit={enviar} className="space-y-5" noValidate onChange={() => guardar.isSuccess && guardar.reset()}>
      {guardar.isError && !Object.keys(errores).length && <FormAlert>{errorMessage(guardar.error)}</FormAlert>}
      <div className="grid gap-4 sm:grid-cols-2">
        {servicios.map((s) => (
          <Field
            key={s}
            label={`${SERVICIO_ETIQUETA[s]} (meses)`}
            inputMode="numeric"
            value={valores[s] ?? ''}
            onChange={(e) => setValores((v) => ({ ...v, [s]: e.target.value }))}
            error={errores[`carencias.${s}`]}
            hint={s === 'sepelio' ? 'Con 0 cubre desde el día del alta.' : undefined}
          />
        ))}
      </div>
      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" loading={guardar.isPending}>
          Guardar
        </Button>
        {guardar.isSuccess && !guardar.isPending && (
          <p role="status" className="text-sm font-semibold text-exito">
            Guardado
          </p>
        )}
      </div>
    </form>
  );
}

function ParametrosLectura({ p }: { p: ParametrosFacturacion }) {
  const filas: [string, string][] = [
    ['Interés por mora', `${formatPorcentaje(p.moraTasaDiaria)} por día de atraso`],
    ['Vencimiento', `${p.diasVencimiento} días después de la emisión`],
    ['Segundo vencimiento', p.segundoVencimientoDias ? `${p.segundoVencimientoDias} días después, con ${formatPorcentaje(p.recargoSegundoVencimiento)} de recargo` : 'No se usa'],
    ['Corte sugerido', `Con ${p.facturasParaCorte} ${p.facturasParaCorte === 1 ? 'factura impaga' : 'facturas impagas'}`],
  ];
  return (
    <dl className="divide-y divide-linea/70">
      {filas.map(([etiqueta, valor]) => (
        <div key={etiqueta} className="flex flex-wrap justify-between gap-x-4 py-2.5">
          <dt className="text-tinta-suave">{etiqueta}</dt>
          <dd className="font-semibold text-tinta">{valor}</dd>
        </div>
      ))}
    </dl>
  );
}

function FormParametros({ actuales, alCambiar }: { actuales: ParametrosFacturacion; alCambiar: () => void }) {
  const [tasa, setTasa] = useState(actuales.moraTasaDiaria);
  const [dias, setDias] = useState(String(actuales.diasVencimiento));
  const [segundo, setSegundo] = useState(actuales.segundoVencimientoDias !== null);
  const [segundoDias, setSegundoDias] = useState(String(actuales.segundoVencimientoDias ?? 7));
  const [recargo, setRecargo] = useState(actuales.recargoSegundoVencimiento);
  const [corte, setCorte] = useState(String(actuales.facturasParaCorte));
  const [errores, setErrores] = useState<Record<string, string>>({});

  const guardar = useMutation({
    mutationFn: (body: ParametrosFacturacion) => api.put<ParametrosFacturacion>('/tarifas/parametros', body),
    onSuccess: alCambiar,
    onError: (err) => setErrores(err instanceof ApiError && err.fields ? err.fields : {}),
  });

  const enviar = (e: FormEvent) => {
    e.preventDefault();
    setErrores({});
    guardar.mutate({
      moraTasaDiaria: tasa.trim(),
      diasVencimiento: Number(dias),
      segundoVencimientoDias: segundo ? Number(segundoDias) : null,
      recargoSegundoVencimiento: segundo ? recargo.trim() : '0',
      facturasParaCorte: Number(corte),
    });
  };

  const tasaNumero = Number(tasa.trim().replace(',', '.'));
  const porMes = Number.isFinite(tasaNumero) && tasa.trim() !== '' ? `Equivale a ${formatPorcentaje((tasaNumero * 30).toFixed(4))} cada 30 días.` : undefined;
  const cambio = guardar.isSuccess && !guardar.isPending;

  return (
    <form onSubmit={enviar} className="space-y-5" noValidate onChange={() => guardar.isSuccess && guardar.reset()}>
      {guardar.isError && !Object.keys(errores).length && <FormAlert>{errorMessage(guardar.error)}</FormAlert>}
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Interés por mora (% por día)" inputMode="decimal" value={tasa} onChange={(e) => setTasa(e.target.value)} error={errores.moraTasaDiaria} hint={porMes} />
        <Field
          label="Días hasta el vencimiento"
          inputMode="numeric"
          value={dias}
          onChange={(e) => setDias(e.target.value)}
          error={errores.diasVencimiento}
          hint="Contados desde la emisión."
        />
      </div>

      <div className="space-y-3">
        <Check label="Usar segundo vencimiento" checked={segundo} onChange={(e) => setSegundo(e.target.checked)} />
        {segundo && (
          <div className="grid gap-4 sm:grid-cols-2">
            <Field
              label="Días después del primero"
              inputMode="numeric"
              value={segundoDias}
              onChange={(e) => setSegundoDias(e.target.value)}
              error={errores.segundoVencimientoDias}
            />
            <Field label="Recargo (%)" inputMode="decimal" value={recargo} onChange={(e) => setRecargo(e.target.value)} error={errores.recargoSegundoVencimiento} />
          </div>
        )}
      </div>

      <Field
        label="Facturas impagas para sugerir el corte"
        inputMode="numeric"
        value={corte}
        onChange={(e) => setCorte(e.target.value)}
        error={errores.facturasParaCorte}
        hint="El sistema nunca corta solo: arma una lista de cortes sugeridos para que alguien decida."
      />

      <div className="flex flex-wrap items-center gap-3">
        <Button type="submit" loading={guardar.isPending}>
          Guardar
        </Button>
        {cambio && (
          <p role="status" className="text-sm font-semibold text-exito">
            Guardado
          </p>
        )}
      </div>
    </form>
  );
}

function PrecioDialog({ plan, onClose, onSaved }: { plan: PlanDetalle; onClose: () => void; onSaved: () => void }) {
  const [precio, setPrecio] = useState(plan.precio);
  const guardar = useMutation({
    mutationFn: () => api.put<PlanDetalle>(`/tarifas/planes/${plan.id}`, { precio: precio.trim() }),
    onSuccess: onSaved,
  });
  const error = guardar.error instanceof ApiError ? (guardar.error.fields?.precio ?? guardar.error.message) : guardar.isError ? errorMessage(guardar.error) : undefined;

  return (
    <Modal
      title={`Cambiar precio · ${plan.nombre}`}
      description={`Hoy cuesta ${formatMoney(plan.precio)} por mes y lo tienen ${formatNumber(plan.conexiones)} ${plan.conexiones === 1 ? 'conexión' : 'conexiones'}. El precio nuevo se usa desde la próxima facturación.`}
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancelar
          </Button>
          <Button type="submit" form="form-precio" loading={guardar.isPending}>
            Guardar
          </Button>
        </>
      }
    >
      <form
        id="form-precio"
        noValidate
        onSubmit={(e) => {
          e.preventDefault();
          guardar.mutate();
        }}
      >
        <Field label="Precio por mes ($)" inputMode="decimal" autoFocus value={precio} onChange={(e) => setPrecio(e.target.value)} error={error} />
      </form>
    </Modal>
  );
}

function PlanNuevoDialog({ onClose, onSaved }: { onClose: () => void; onSaved: () => void }) {
  const [servicio, setServicio] = useState<ServicioPorPlan>(SERVICIOS_POR_PLAN[0]);
  const [nombre, setNombre] = useState('');
  const [precio, setPrecio] = useState('');
  const crear = useMutation({
    mutationFn: (plan: PlanNuevoInput) => api.post<PlanDetalle>('/tarifas/planes', plan),
    onSuccess: onSaved,
  });
  const campos = crear.error instanceof ApiError ? (crear.error.fields ?? {}) : {};
  const errorGeneral = crear.isError && Object.keys(campos).length === 0 ? errorMessage(crear.error) : undefined;
  const enviar = (e: FormEvent) => {
    e.preventDefault();
    crear.mutate({ servicio, nombre, precio: precio.trim() });
  };

  return (
    <Modal
      title="Nuevo plan"
      description="El abono fijo que paga por mes una conexión. Después se le asigna a cada conexión desde la ficha del socio."
      onClose={onClose}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            Cancelar
          </Button>
          <Button type="submit" form="form-plan-nuevo" loading={crear.isPending}>
            Crear plan
          </Button>
        </>
      }
    >
      <form id="form-plan-nuevo" noValidate onSubmit={enviar} className="space-y-4">
        {errorGeneral && <FormAlert>{errorGeneral}</FormAlert>}
        <SelectField label="Servicio" value={servicio} onChange={(e) => setServicio(e.target.value as ServicioPorPlan)} error={campos.servicio}>
          {SERVICIOS_POR_PLAN.map((s) => (
            <option key={s} value={s}>
              {SERVICIO_ETIQUETA[s]}
            </option>
          ))}
        </SelectField>
        <Field label="Nombre del plan" autoFocus value={nombre} onChange={(e) => setNombre(e.target.value)} error={campos.nombre} hint="Por ejemplo: Cloacas residencial, Línea fija, Internet 100 Mbps." />
        <Field label="Precio por mes ($)" inputMode="decimal" value={precio} onChange={(e) => setPrecio(e.target.value)} error={campos.precio} />
      </form>
    </Modal>
  );
}
