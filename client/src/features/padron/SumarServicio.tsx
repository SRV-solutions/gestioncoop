// Sumarle un servicio a una conexión: con su plan (internet, TV, cloacas, telefonía), con su categoría
// y el medidor que se coloca (luz, agua), o sin nada más (sepelio).
import { useState, type FormEvent } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import {
  CATEGORIA_ETIQUETA,
  CATEGORIAS,
  formaDeCobro,
  formatMoney,
  SERVICIO_ETIQUETA,
  SERVICIOS_CONEXION,
  type AltaServicioInput,
  type Categoria,
  type ConexionDetalle,
  type ConexionFicha,
  type PlanDetalle,
  type ServicioConexion,
  type TarifasResumen,
} from '@shared';
import { api, errorMessage } from '../../lib/api';
import { useAuth } from '../../lib/auth';
import { Check, ErrorState, Field, FormAlert, SelectField, Skeleton } from '../../components/ui';
import { CamposMedidor, erroresDe, Marco, MEDIDOR_VACIO, medidorParaEnviar, Pie } from './formularios';

interface Props {
  conexion: ConexionDetalle;
  alCerrar: () => void;
  alSumar: () => void;
}

/**
 * Los servicios que la cooperativa presta y la conexión todavía no tiene. Los que van por plan, solo si
 * hay algún plan activo para elegir.
 */
function serviciosParaSumar(conexion: ConexionDetalle, planes: PlanDetalle[], presta: readonly string[]): ServicioConexion[] {
  const yaTiene = (servicio: ServicioConexion) => conexion.servicios.some((s) => s.servicio === servicio && s.estado !== 'baja');
  const sePuedeCobrar = (servicio: ServicioConexion) => formaDeCobro(servicio) !== 'plan' || planes.some((p) => p.servicio === servicio && p.activo);
  return SERVICIOS_CONEXION.filter((s) => presta.includes(s) && !yaTiene(s) && sePuedeCobrar(s));
}

export function SumarServicio({ conexion, alCerrar, alSumar }: Props) {
  const { me } = useAuth();
  const tarifas = useQuery({ queryKey: ['tarifas'], queryFn: () => api.get<TarifasResumen>('/tarifas') });

  if (tarifas.isPending) return <Skeleton className="h-40 w-full" />;
  if (tarifas.isError) return <ErrorState message={errorMessage(tarifas.error)} onRetry={() => void tarifas.refetch()} />;

  const disponibles = serviciosParaSumar(conexion, tarifas.data.planes, me?.cooperativa?.servicios ?? []);
  if (disponibles.length === 0) {
    return (
      <div className="space-y-3 rounded-2xl border border-linea bg-superficie px-4 py-4">
        <p className="text-sm text-tinta">
          Esta conexión ya tiene todos los servicios que presta la cooperativa. Para ofrecer otro que va por plan, primero creá su plan en{' '}
          <Link to="/tarifas?vista=planes" className="font-semibold text-marca-texto underline">
            Tarifas
          </Link>
          .
        </p>
        <Pie guardando={false} texto="" alCancelar={alCerrar} soloCancelar />
      </div>
    );
  }
  return (
    <div className="rounded-2xl border border-linea bg-superficie px-4 py-4">
      <Formulario conexion={conexion} planes={tarifas.data.planes} disponibles={disponibles} hoy={tarifas.data.hoy} alCerrar={alCerrar} alSumar={alSumar} />
    </div>
  );
}

interface FormularioProps extends Props {
  planes: PlanDetalle[];
  disponibles: ServicioConexion[];
  hoy: string;
}

function Formulario({ conexion, planes, disponibles, hoy, alCerrar, alSumar }: FormularioProps) {
  const planesDe = (servicio: ServicioConexion) => planes.filter((p) => p.servicio === servicio && p.activo);
  const [servicio, setServicio] = useState<ServicioConexion>(disponibles[0]!);
  const [planId, setPlanId] = useState<number | null>(planesDe(disponibles[0]!)[0]?.id ?? null);
  const [categoria, setCategoria] = useState<Categoria>('residencial');
  const [tieneSubsidio, setTieneSubsidio] = useState(false);
  const [medidor, setMedidor] = useState(MEDIDOR_VACIO);
  const [fechaAlta, setFechaAlta] = useState(hoy);
  const forma = formaDeCobro(servicio);
  const puedeTenerSubsidio = servicio === 'energia' && categoria === 'residencial';

  const sumar = useMutation({
    mutationFn: (alta: AltaServicioInput) => api.post<ConexionFicha>(`/padron/conexiones/${conexion.id}/servicios`, alta),
    onSuccess: alSumar,
  });
  const { campos, general } = erroresDe(sumar.error);
  const errorDelMedidor = campos.medidor;

  const elegirServicio = (elegido: ServicioConexion) => {
    setServicio(elegido);
    setPlanId(planesDe(elegido)[0]?.id ?? null);
    setMedidor(MEDIDOR_VACIO);
  };
  const enviar = (e: FormEvent) => {
    e.preventDefault();
    const alta: AltaServicioInput = { servicio, fechaAlta };
    if (forma === 'plan' && planId !== null) alta.planId = planId;
    if (forma === 'medidor') {
      Object.assign(alta, {
        categoria,
        tieneSubsidio: puedeTenerSubsidio && tieneSubsidio,
        medidor: medidorParaEnviar(medidor),
      });
    }
    sumar.mutate(alta);
  };

  return (
    <Marco titulo={`Sumar un servicio a la conexión ${conexion.numero}`} onSubmit={enviar}>
      {(general || errorDelMedidor) && <FormAlert>{general ?? errorDelMedidor}</FormAlert>}
      <SelectField label="Servicio" value={servicio} onChange={(e) => elegirServicio(e.target.value as ServicioConexion)} error={campos.servicio}>
        {disponibles.map((s) => (
          <option key={s} value={s}>
            {SERVICIO_ETIQUETA[s]}
          </option>
        ))}
      </SelectField>

      {forma === 'plan' && (
        <SelectField label="Plan" value={planId ?? ''} onChange={(e) => setPlanId(Number(e.target.value))} error={campos.planId}>
          {planesDe(servicio).map((p) => (
            <option key={p.id} value={p.id}>
              {p.nombre} · {formatMoney(p.precio)}
            </option>
          ))}
        </SelectField>
      )}

      {forma === 'medidor' && (
        <>
          <SelectField label="Categoría" value={categoria} onChange={(e) => setCategoria(e.target.value as Categoria)} error={campos.categoria}>
            {CATEGORIAS.map((c) => (
              <option key={c} value={c}>
                {CATEGORIA_ETIQUETA[c]}
              </option>
            ))}
          </SelectField>
          {puedeTenerSubsidio && <Check label="Tiene subsidio" checked={tieneSubsidio} onChange={(e) => setTieneSubsidio(e.target.checked)} />}
          {campos.tieneSubsidio && <FormAlert>{campos.tieneSubsidio}</FormAlert>}
          <CamposMedidor servicio={servicio} valor={medidor} onChange={setMedidor} campos={campos} titulo="Medidor que se coloca" />
        </>
      )}

      {forma === 'adherentes' && <p className="text-sm text-tinta-suave">Se cobra la cuota del titular y la de cada adherente del grupo familiar, que se carga en la ficha del socio.</p>}

      <Field
        label="Fecha de alta"
        type="date"
        max={hoy}
        value={fechaAlta}
        onChange={(e) => setFechaAlta(e.target.value)}
        error={campos.fechaAlta}
        hint="El primer mes paga la parte proporcional a los días."
      />
      <Pie guardando={sumar.isPending} texto="Sumar servicio" alCancelar={alCerrar} />
    </Marco>
  );
}
