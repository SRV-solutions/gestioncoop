// Lo que la oficina hace con un servicio de una conexión: cambiar el plan o la categoría, cambiar el
// medidor, cortarlo o reconectarlo, y darlo de baja. Cada cosa con su formulario chico.
import { useState, type FormEvent } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { ArrowLeftRight, Gauge, PlugZap, Power, X } from 'lucide-react';
import {
  CATEGORIA_ETIQUETA,
  CATEGORIAS,
  formaDeCobro,
  formatMoney,
  SERVICIO_ETIQUETA,
  type BajaServicioInput,
  type CambioMedidorInput,
  type CambioServicioInput,
  type Categoria,
  type ConexionDetalle,
  type ConexionFicha,
  type EstadoServicioInput,
  type ServicioDetalle,
  type TarifasResumen,
} from '@shared';
import { api, errorMessage } from '../../lib/api';
import { EstadoServicioBadge, SERVICIO_ICON } from '../../components/servicios';
import { Button, Check, ErrorState, Field, FormAlert, SelectField, Skeleton } from '../../components/ui';
import { CamposMedidor, erroresDe, Marco, MEDIDOR_VACIO, medidorParaEnviar, Pie } from './formularios';

type Accion = 'cambiar' | 'medidor' | 'estado' | 'baja';

interface Props {
  conexion: ConexionDetalle;
  servicio: ServicioDetalle;
  alCerrar: () => void;
  alGuardar: () => void;
}

export function GestionServicio({ conexion, servicio, alCerrar, alGuardar }: Props) {
  const tarifas = useQuery({ queryKey: ['tarifas'], queryFn: () => api.get<TarifasResumen>('/tarifas') });
  const [accion, setAccion] = useState<Accion | null>(null);
  const forma = formaDeCobro(servicio.servicio);
  const Icon = SERVICIO_ICON[servicio.servicio];
  const colocado = servicio.medidores.find((m) => m.retiradoEl === null) ?? null;

  const opciones: { accion: Accion; texto: string; icon: typeof Gauge }[] = [
    ...(forma === 'plan' ? [{ accion: 'cambiar' as const, texto: 'Cambiar el plan', icon: ArrowLeftRight }] : []),
    ...(forma === 'medidor' ? [{ accion: 'cambiar' as const, texto: 'Cambiar la categoría', icon: ArrowLeftRight }] : []),
    ...(forma === 'medidor' ? [{ accion: 'medidor' as const, texto: colocado ? 'Cambiar el medidor' : 'Colocar medidor', icon: Gauge }] : []),
    { accion: 'estado', texto: servicio.estado === 'activo' ? 'Cortar o suspender' : 'Reconectar', icon: PlugZap },
    { accion: 'baja', texto: 'Dar de baja', icon: Power },
  ];

  return (
    <div className="space-y-4 rounded-2xl border border-linea bg-superficie px-4 py-4">
      <div className="flex items-start gap-3">
        <span className="grid size-9 shrink-0 place-items-center rounded-lg bg-marca-tenue text-marca-texto">
          <Icon className="size-[1.1rem]" aria-hidden />
        </span>
        <div className="min-w-0 flex-1">
          <p className="flex flex-wrap items-center gap-2 font-semibold text-tinta">
            {SERVICIO_ETIQUETA[servicio.servicio]} <EstadoServicioBadge estado={servicio.estado} />
          </p>
          <p className="text-sm text-tinta-suave">
            Conexión {conexion.numero} · {conexion.direccion}
          </p>
        </div>
        <button type="button" aria-label="Cerrar" onClick={alCerrar} className="grid size-11 shrink-0 place-items-center rounded-xl text-tinta-suave hover:bg-marca-tenue hover:text-marca-texto">
          <X className="size-5" aria-hidden />
        </button>
      </div>

      {accion === null ? (
        <div className="grid gap-2 sm:grid-cols-2">
          {opciones.map((o) => (
            <Button key={o.accion} variant={o.accion === 'baja' ? 'ghost' : 'secondary'} icon={o.icon} onClick={() => setAccion(o.accion)} className="justify-start">
              {o.texto}
            </Button>
          ))}
        </div>
      ) : tarifas.isPending ? (
        <Skeleton className="h-40 w-full" />
      ) : tarifas.isError ? (
        <ErrorState message={errorMessage(tarifas.error)} onRetry={() => void tarifas.refetch()} />
      ) : accion === 'cambiar' ? (
        <Cambio servicio={servicio} tarifas={tarifas.data} alVolver={() => setAccion(null)} alGuardar={alGuardar} />
      ) : accion === 'medidor' ? (
        <CambioDeMedidor servicio={servicio} tieneColocado={colocado !== null} hoy={tarifas.data.hoy} alVolver={() => setAccion(null)} alGuardar={alGuardar} />
      ) : accion === 'estado' ? (
        <CambioDeEstado servicio={servicio} alVolver={() => setAccion(null)} alGuardar={alGuardar} />
      ) : (
        <Baja servicio={servicio} tieneColocado={colocado !== null} hoy={tarifas.data.hoy} alVolver={() => setAccion(null)} alGuardar={alGuardar} />
      )}
    </div>
  );
}

interface FormProps {
  servicio: ServicioDetalle;
  alVolver: () => void;
  alGuardar: () => void;
}

/** Los pedidos de este panel: todos devuelven la ficha de la conexión. */
function usePedido<T>(enviar: (datos: T) => Promise<ConexionFicha>, alGuardar: () => void) {
  const pedido = useMutation({ mutationFn: enviar, onSuccess: alGuardar });
  return { ...pedido, ...erroresDe(pedido.error) };
}

function Cambio({ servicio, tarifas, alVolver, alGuardar }: FormProps & { tarifas: TarifasResumen }) {
  const planes = tarifas.planes.filter((p) => p.servicio === servicio.servicio && p.activo);
  const actual = planes.find((p) => p.nombre === servicio.plan);
  const [planId, setPlanId] = useState<number | null>(actual?.id ?? planes[0]?.id ?? null);
  const [categoria, setCategoria] = useState<Categoria>(servicio.categoria ?? 'residencial');
  const [tieneSubsidio, setTieneSubsidio] = useState(servicio.tieneSubsidio);
  const porPlan = formaDeCobro(servicio.servicio) === 'plan';
  const puedeTenerSubsidio = servicio.servicio === 'energia' && categoria === 'residencial';
  const pedido = usePedido((datos: CambioServicioInput) => api.put<ConexionFicha>(`/padron/servicios/${servicio.id}`, datos), alGuardar);

  const enviar = (e: FormEvent) => {
    e.preventDefault();
    pedido.mutate(porPlan ? { planId: planId ?? undefined } : { categoria, tieneSubsidio: puedeTenerSubsidio && tieneSubsidio });
  };
  return (
    <Marco titulo={porPlan ? 'Cambiar el plan' : 'Cambiar la categoría'} onSubmit={enviar}>
      {pedido.general && <FormAlert>{pedido.general}</FormAlert>}
      {porPlan ? (
        <SelectField label="Plan" value={planId ?? ''} onChange={(e) => setPlanId(Number(e.target.value))} error={pedido.campos.planId}>
          {planes.map((p) => (
            <option key={p.id} value={p.id}>
              {p.nombre} · {formatMoney(p.precio)}
            </option>
          ))}
        </SelectField>
      ) : (
        <>
          <SelectField label="Categoría" value={categoria} onChange={(e) => setCategoria(e.target.value as Categoria)} error={pedido.campos.categoria}>
            {CATEGORIAS.map((c) => (
              <option key={c} value={c}>
                {CATEGORIA_ETIQUETA[c]}
              </option>
            ))}
          </SelectField>
          {puedeTenerSubsidio && <Check label="Tiene subsidio" checked={tieneSubsidio} onChange={(e) => setTieneSubsidio(e.target.checked)} />}
          {pedido.campos.tieneSubsidio && <FormAlert>{pedido.campos.tieneSubsidio}</FormAlert>}
        </>
      )}
      <p className="text-sm text-tinta-suave">Rige desde la próxima facturación.</p>
      <Pie guardando={pedido.isPending} texto="Guardar el cambio" alCancelar={alVolver} />
    </Marco>
  );
}

function CambioDeMedidor({ servicio, tieneColocado, hoy, alVolver, alGuardar }: FormProps & { tieneColocado: boolean; hoy: string }) {
  const [fecha, setFecha] = useState(hoy);
  const [lecturaFinal, setLecturaFinal] = useState('');
  const [medidor, setMedidor] = useState(MEDIDOR_VACIO);
  const pedido = usePedido((datos: CambioMedidorInput) => api.post<ConexionFicha>(`/padron/servicios/${servicio.id}/medidor`, datos), alGuardar);
  const enviar = (e: FormEvent) => {
    e.preventDefault();
    pedido.mutate({ fecha, ...(tieneColocado ? { lecturaFinal } : {}), medidor: medidorParaEnviar(medidor) });
  };
  return (
    <Marco titulo={tieneColocado ? 'Cambiar el medidor' : 'Colocar medidor'} onSubmit={enviar}>
      {(pedido.general ?? pedido.campos.medidor) && <FormAlert>{pedido.general ?? pedido.campos.medidor}</FormAlert>}
      <Field label="Fecha" type="date" max={hoy} value={fecha} onChange={(e) => setFecha(e.target.value)} error={pedido.campos.fecha} />
      {tieneColocado && (
        <Field
          label="Lectura del medidor que se retira"
          inputMode="decimal"
          value={lecturaFinal}
          onChange={(e) => setLecturaFinal(e.target.value)}
          error={pedido.campos.lecturaFinal}
          hint="Lo que marca al sacarlo. Ese último tramo se cobra en la factura de este mes."
        />
      )}
      <CamposMedidor servicio={servicio.servicio} valor={medidor} onChange={setMedidor} campos={pedido.campos} titulo="Medidor que se coloca" />
      <Pie guardando={pedido.isPending} texto={tieneColocado ? 'Cambiar el medidor' : 'Colocar medidor'} alCancelar={alVolver} />
    </Marco>
  );
}

function CambioDeEstado({ servicio, alVolver, alGuardar }: FormProps) {
  const pedido = usePedido((datos: EstadoServicioInput) => api.post<ConexionFicha>(`/padron/servicios/${servicio.id}/estado`, datos), alGuardar);
  const conCuadro = formaDeCobro(servicio.servicio) !== 'plan';
  return (
    <div className="space-y-4">
      <p className="font-semibold text-tinta">{servicio.estado === 'activo' ? 'Cortar o suspender' : 'Reconectar'}</p>
      {pedido.general && <FormAlert>{pedido.general}</FormAlert>}
      <p className="text-sm text-tinta-suave">
        {servicio.estado === 'activo'
          ? conCuadro
            ? 'Mientras esté cortado o suspendido se sigue cobrando la cuota fija.'
            : 'Mientras esté cortado o suspendido no se cobra el abono.'
          : 'Vuelve a quedar activo desde hoy.'}
      </p>
      <div className="flex flex-wrap gap-3">
        {servicio.estado === 'activo' ? (
          <>
            <Button variant="danger" loading={pedido.isPending && pedido.variables?.estado === 'cortado'} onClick={() => pedido.mutate({ estado: 'cortado' })}>
              Cortar
            </Button>
            <Button variant="secondary" loading={pedido.isPending && pedido.variables?.estado === 'suspendido'} onClick={() => pedido.mutate({ estado: 'suspendido' })}>
              Suspender
            </Button>
          </>
        ) : (
          <Button loading={pedido.isPending} onClick={() => pedido.mutate({ estado: 'activo' })}>
            Reconectar
          </Button>
        )}
        <Button variant="secondary" onClick={alVolver}>
          Cancelar
        </Button>
      </div>
    </div>
  );
}

function Baja({ servicio, tieneColocado, hoy, alVolver, alGuardar }: FormProps & { tieneColocado: boolean; hoy: string }) {
  const [fechaBaja, setFechaBaja] = useState(hoy);
  const [lecturaFinal, setLecturaFinal] = useState('');
  const pedido = usePedido((datos: BajaServicioInput) => api.post<ConexionFicha>(`/padron/servicios/${servicio.id}/baja`, datos), alGuardar);
  const enviar = (e: FormEvent) => {
    e.preventDefault();
    pedido.mutate({ fechaBaja, ...(tieneColocado ? { lecturaFinal } : {}) });
  };
  return (
    <Marco titulo={`Dar de baja ${SERVICIO_ETIQUETA[servicio.servicio].toLowerCase()}`} onSubmit={enviar}>
      {pedido.general && <FormAlert>{pedido.general}</FormAlert>}
      <Field
        label="Último día con servicio"
        type="date"
        min={servicio.fechaAlta}
        max={hoy}
        value={fechaBaja}
        onChange={(e) => setFechaBaja(e.target.value)}
        error={pedido.campos.fechaBaja}
        hint="La última factura cobra la parte proporcional hasta este día."
      />
      {tieneColocado && (
        <Field
          label="Lectura del medidor al retirarlo"
          inputMode="decimal"
          value={lecturaFinal}
          onChange={(e) => setLecturaFinal(e.target.value)}
          error={pedido.campos.lecturaFinal}
          hint="El consumo hasta acá se cobra en la última factura."
        />
      )}
      <Pie guardando={pedido.isPending} texto="Dar de baja" alCancelar={alVolver} />
    </Marco>
  );
}
