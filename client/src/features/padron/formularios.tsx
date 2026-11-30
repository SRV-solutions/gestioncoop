// Formularios del padrón: los datos de un socio y el domicilio de una conexión. Sirven para el alta y para editar.
import { useState, type FormEvent, type ReactNode } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import {
  CONDICION_IVA_ETIQUETA,
  CONDICIONES_IVA,
  TIPOS_DOC,
  type ConexionDetalle,
  type ConexionFicha,
  type ConexionInput,
  type CondicionIva,
  type MedidorNuevoInput,
  type OpcionesPadron,
  type ServicioConexion,
  type SocioDetalle,
  type SocioInput,
  type TipoDoc,
} from '@shared';
import { api, ApiError, errorMessage } from '../../lib/api';
import { Button, ErrorState, Field, FormAlert, SelectField, Skeleton } from '../../components/ui';

/** Errores de un envío: los de cada campo y, si no vino ninguno, el general. */
export function erroresDe(error: unknown): { campos: Record<string, string>; general?: string } {
  const campos = error instanceof ApiError ? (error.fields ?? {}) : {};
  const general = error && Object.keys(campos).length === 0 ? errorMessage(error) : undefined;
  return { campos, general };
}

export function Pie({ guardando, texto, alCancelar, soloCancelar }: { guardando: boolean; texto: string; alCancelar: () => void; soloCancelar?: boolean }) {
  return (
    <div className="flex flex-wrap gap-3">
      {!soloCancelar && (
        <Button type="submit" loading={guardando}>
          {texto}
        </Button>
      )}
      <Button variant="secondary" onClick={alCancelar}>
        {soloCancelar ? 'Cerrar' : 'Cancelar'}
      </Button>
    </div>
  );
}

export function Marco({ titulo, children, onSubmit }: { titulo?: string; children: ReactNode; onSubmit: (e: FormEvent) => void }) {
  return (
    <form noValidate onSubmit={onSubmit} className="space-y-4">
      {titulo && <p className="font-semibold text-tinta">{titulo}</p>}
      {children}
    </form>
  );
}

/* ───────────────────────── Socio ───────────────────────── */

interface SocioFormProps {
  /** Sin socio, es un alta. */
  socio?: SocioDetalle;
  titulo?: string;
  alGuardar: (socio: SocioDetalle) => void;
  alCancelar: () => void;
}

export function SocioForm({ socio, titulo, alGuardar, alCancelar }: SocioFormProps) {
  const [nombre, setNombre] = useState(socio?.nombre ?? '');
  const [tipoDoc, setTipoDoc] = useState<TipoDoc>((socio?.tipoDoc as TipoDoc | undefined) ?? 'DNI');
  const [nroDoc, setNroDoc] = useState(socio?.nroDoc ?? '');
  const [condicionIva, setCondicionIva] = useState<CondicionIva>(socio?.condicionIva ?? 'consumidor_final');
  const [email, setEmail] = useState(socio?.email ?? '');
  const [telefono, setTelefono] = useState(socio?.telefono ?? '');

  const guardar = useMutation({
    mutationFn: (datos: SocioInput) => (socio ? api.put<SocioDetalle>(`/padron/socios/${socio.id}`, datos) : api.post<SocioDetalle>('/padron/socios', datos)),
    onSuccess: alGuardar,
  });
  const { campos, general } = erroresDe(guardar.error);
  const enviar = (e: FormEvent) => {
    e.preventDefault();
    guardar.mutate({ nombre, tipoDoc, nroDoc, condicionIva, email, telefono });
  };

  return (
    <Marco titulo={titulo} onSubmit={enviar}>
      {general && <FormAlert>{general}</FormAlert>}
      <Field label="Nombre" autoFocus value={nombre} onChange={(e) => setNombre(e.target.value)} error={campos.nombre} hint="Apellido, Nombres. Para empresas y entidades, la razón social." />
      <div className="grid gap-4 sm:grid-cols-[9rem_1fr]">
        <SelectField label="Documento" value={tipoDoc} onChange={(e) => setTipoDoc(e.target.value as TipoDoc)} error={campos.tipoDoc}>
          {TIPOS_DOC.map((t) => (
            <option key={t} value={t}>
              {t}
            </option>
          ))}
        </SelectField>
        <Field label="Número" inputMode="numeric" value={nroDoc} onChange={(e) => setNroDoc(e.target.value)} error={campos.nroDoc} />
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
      <Pie guardando={guardar.isPending} texto={socio ? 'Guardar cambios' : 'Dar de alta'} alCancelar={alCancelar} />
    </Marco>
  );
}

/* ───────────────────────── Conexión ───────────────────────── */

/** Un número escrito a mano: vacío es `null`; si no se entiende, va como texto y la API marca el campo. */
export const numeroEscrito = (texto: string): number | string | null => {
  const limpio = texto.trim().replace(',', '.');
  if (limpio === '') return null;
  return Number.isFinite(Number(limpio)) ? Number(limpio) : limpio;
};

interface ConexionFormProps {
  socioId: number;
  /** Sin conexión, es un alta. */
  conexion?: ConexionDetalle;
  titulo?: string;
  alGuardar: (conexion: ConexionFicha) => void;
  alCancelar: () => void;
}

export function ConexionForm(props: ConexionFormProps) {
  const opciones = useQuery({ queryKey: ['padron-opciones'], queryFn: () => api.get<OpcionesPadron>('/padron/opciones'), staleTime: 300_000 });
  if (opciones.isPending) return <Skeleton className="h-64 w-full" />;
  if (opciones.isError) return <ErrorState message={errorMessage(opciones.error)} onRetry={() => void opciones.refetch()} />;
  return <FormularioConexion {...props} opciones={opciones.data} />;
}

function FormularioConexion({ socioId, conexion, titulo, opciones, alGuardar, alCancelar }: ConexionFormProps & { opciones: OpcionesPadron }) {
  const [direccion, setDireccion] = useState(conexion?.direccion ?? '');
  const [zonaId, setZonaId] = useState<number | null>(conexion?.zonaId ?? null);
  const [rutaId, setRutaId] = useState<number | null>(conexion?.rutaId ?? null);
  const [parada, setParada] = useState(conexion?.ordenRuta?.toString() ?? '');
  const [lat, setLat] = useState(conexion?.lat?.toString() ?? '');
  const [lng, setLng] = useState(conexion?.lng?.toString() ?? '');
  const rutas = opciones.rutas.filter((r) => zonaId === null || r.zonaId === zonaId);

  const guardar = useMutation({
    mutationFn: (datos: ConexionInput) =>
      conexion ? api.put<ConexionFicha>(`/padron/conexiones/${conexion.id}`, datos) : api.post<ConexionFicha>(`/padron/socios/${socioId}/conexiones`, datos),
    onSuccess: alGuardar,
  });
  const { campos, general } = erroresDe(guardar.error);
  const enviar = (e: FormEvent) => {
    e.preventDefault();
    // Lo que no es un número viaja tal cual: la API lo marca en su campo.
    guardar.mutate({ direccion, zonaId, rutaId, ordenRuta: numeroEscrito(parada), lat: numeroEscrito(lat), lng: numeroEscrito(lng) } as ConexionInput);
  };
  const elegirZona = (valor: string) => {
    const nueva = Number(valor) || null;
    setZonaId(nueva);
    if (nueva !== null && rutaId !== null && opciones.rutas.find((r) => r.id === rutaId)?.zonaId !== nueva) setRutaId(null);
  };

  return (
    <Marco titulo={titulo} onSubmit={enviar}>
      {general && <FormAlert>{general}</FormAlert>}
      <Field label="Dirección" autoFocus value={direccion} onChange={(e) => setDireccion(e.target.value)} error={campos.direccion} hint="Calle y número, o el nombre de la chacra o el paraje." />
      <div className="grid gap-4 sm:grid-cols-2">
        <SelectField label="Zona" value={zonaId ?? ''} onChange={(e) => elegirZona(e.target.value)} error={campos.zonaId}>
          <option value="">Sin zona</option>
          {opciones.zonas.map((z) => (
            <option key={z.id} value={z.id}>
              {z.nombre}
            </option>
          ))}
        </SelectField>
        <SelectField label="Ruta de lectura" value={rutaId ?? ''} onChange={(e) => setRutaId(Number(e.target.value) || null)} error={campos.rutaId}>
          <option value="">Sin ruta</option>
          {rutas.map((r) => (
            <option key={r.id} value={r.id}>
              {r.nombre}
            </option>
          ))}
        </SelectField>
      </div>
      {rutaId !== null && (
        <Field label="Parada en la ruta (opcional)" inputMode="numeric" value={parada} onChange={(e) => setParada(e.target.value)} error={campos.ordenRuta} hint="Vacío: va al final de la ruta." />
      )}
      <fieldset className="space-y-2">
        <legend className="text-sm font-semibold text-tinta">Ubicación en el mapa (opcional)</legend>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Latitud" inputMode="decimal" value={lat} onChange={(e) => setLat(e.target.value)} error={campos.lat} placeholder="Ej.: -27,0234" />
          <Field label="Longitud" inputMode="decimal" value={lng} onChange={(e) => setLng(e.target.value)} error={campos.lng} placeholder="Ej.: -54,9812" />
        </div>
      </fieldset>
      <Pie guardando={guardar.isPending} texto={conexion ? 'Guardar cambios' : 'Dar de alta'} alCancelar={alCancelar} />
    </Marco>
  );
}

/* ───────────────────────── Medidor ───────────────────────── */

/** Tipos de medidor más comunes, como sugerencia (se puede escribir otro). */
const TIPOS_DE_MEDIDOR: Partial<Record<ServicioConexion, string[]>> = {
  energia: ['Monofásico', 'Trifásico', 'Monofásico electrónico', 'Trifásico con transformador'],
  agua: ['Chorro único', 'Chorro múltiple', 'Volumétrico'],
};

export interface DatosMedidor {
  numero: string;
  tipo: string;
  lecturaInicial: string;
  digitos: string;
  factorMult: string;
}
export const MEDIDOR_VACIO: DatosMedidor = { numero: '', tipo: '', lecturaInicial: '', digitos: '5', factorMult: '1' };

/** Lo que se manda a la API. Lo que no es un número viaja tal cual y la API marca el campo. */
export const medidorParaEnviar = (m: DatosMedidor): MedidorNuevoInput => ({
  numero: m.numero,
  tipo: m.tipo,
  lecturaInicial: m.lecturaInicial,
  digitos: (Number(m.digitos) || m.digitos) as number,
  factorMult: m.factorMult.replace(',', '.'),
});

interface CamposMedidorProps {
  servicio: ServicioConexion;
  valor: DatosMedidor;
  onChange: (valor: DatosMedidor) => void;
  campos: Record<string, string>;
  titulo: string;
}

export function CamposMedidor({ servicio, valor, onChange, campos, titulo }: CamposMedidorProps) {
  const poner = (campo: keyof DatosMedidor) => (e: { target: { value: string } }) => onChange({ ...valor, [campo]: e.target.value });
  const lista = `tipos-de-medidor-${servicio}`;
  return (
    <fieldset className="space-y-4">
      <legend className="text-sm font-semibold text-tinta">{titulo}</legend>
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Número" value={valor.numero} onChange={poner('numero')} error={campos['medidor.numero']} />
        <Field label="Tipo" list={lista} value={valor.tipo} onChange={poner('tipo')} error={campos['medidor.tipo']} />
        <datalist id={lista}>
          {(TIPOS_DE_MEDIDOR[servicio] ?? []).map((t) => (
            <option key={t} value={t} />
          ))}
        </datalist>
      </div>
      <Field
        label="Lectura al colocarlo"
        inputMode="decimal"
        value={valor.lecturaInicial}
        onChange={poner('lecturaInicial')}
        error={campos['medidor.lecturaInicial']}
        hint="Lo que marca hoy. La primera lectura del mes cobra el consumo desde acá."
      />
      <details>
        <summary className="min-h-11 cursor-pointer py-2 text-sm font-semibold text-marca-texto">Dígitos y multiplicador</summary>
        <div className="grid gap-4 pt-2 sm:grid-cols-2">
          <Field label="Dígitos del contador" inputMode="numeric" value={valor.digitos} onChange={poner('digitos')} error={campos['medidor.digitos']} />
          <Field label="Multiplicador" inputMode="decimal" value={valor.factorMult} onChange={poner('factorMult')} error={campos['medidor.factorMult']} hint="1 en los medidores comunes." />
        </div>
      </details>
    </fieldset>
  );
}
