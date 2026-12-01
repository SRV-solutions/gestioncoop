// El catálogo de servicios. Cada servicio se define una sola vez, acá; el resto del sistema usa las
// listas que salen de este catálogo. Para sumar un servicio: un renglón al final de los de conexión
// (el mapa guarda el estado de cada servicio por su posición) y una migración que lo admita en la base.

/**
 * Cómo se calcula lo que se cobra:
 * - `medidor`: cuota fija + consumo leído, por escalones de un cuadro tarifario;
 * - `adherentes`: cuota del titular + cuota por cada adherente, con un cuadro tarifario;
 * - `plan`: el abono mensual del plan que tiene la conexión;
 * - `mostrador`: no va en una factura; se vende en la caja, con recibo.
 */
export const FORMAS_DE_COBRO = ['medidor', 'adherentes', 'plan', 'mostrador'] as const;
export type FormaDeCobro = (typeof FORMAS_DE_COBRO)[number];

interface DefinicionServicio {
  etiqueta: string;
  forma: FormaDeCobro;
  /** Como le dice la gente, si es distinto de la etiqueta. */
  nombreCorto?: string;
  /** En qué se mide lo que cobra su cuadro tarifario. */
  unidad?: string;
}

const CATALOGO = {
  energia: { etiqueta: 'Energía eléctrica', nombreCorto: 'Luz', forma: 'medidor', unidad: 'kWh' },
  agua: { etiqueta: 'Agua potable', nombreCorto: 'Agua', forma: 'medidor', unidad: 'm³' },
  internet: { etiqueta: 'Internet', forma: 'plan' },
  tv: { etiqueta: 'TV', forma: 'plan' },
  sepelio: { etiqueta: 'Sepelio', forma: 'adherentes', unidad: 'adherentes' },
  cloacas: { etiqueta: 'Cloacas', forma: 'plan' },
  telefonia: { etiqueta: 'Telefonía fija', nombreCorto: 'Teléfono', forma: 'plan' },
  // Servicios sociales: cuota del titular + una por cada adherente del grupo familiar, como el sepelio.
  emergencias: { etiqueta: 'Ambulancia y enfermería', nombreCorto: 'Ambulancia', forma: 'adherentes', unidad: 'adherentes' },
  banco_sangre: { etiqueta: 'Banco de sangre', forma: 'adherentes', unidad: 'adherentes' },
  nichos: { etiqueta: 'Nichos y cementerio', nombreCorto: 'Nichos', forma: 'adherentes', unidad: 'adherentes' },
  gas: { etiqueta: 'Gas envasado', forma: 'mostrador' },
} as const satisfies Record<string, DefinicionServicio>;

export type Servicio = keyof typeof CATALOGO;
type ServicioDeForma<F extends FormaDeCobro> = { [S in Servicio]: (typeof CATALOGO)[S]['forma'] extends F ? S : never }[Servicio];
type Lista<S> = readonly [S, ...S[]];

export const SERVICIOS = Object.keys(CATALOGO) as unknown as Lista<Servicio>;

export const formaDeCobro = (servicio: Servicio): FormaDeCobro => CATALOGO[servicio].forma;

const deForma = <F extends FormaDeCobro>(...formas: F[]) =>
  SERVICIOS.filter((s) => (formas as FormaDeCobro[]).includes(formaDeCobro(s))) as unknown as Lista<ServicioDeForma<F>>;

/** Servicios que se asocian a una conexión (lo de mostrador no va en el padrón). */
export const SERVICIOS_CONEXION = deForma('medidor', 'adherentes', 'plan');
export type ServicioConexion = (typeof SERVICIOS_CONEXION)[number];

/** Servicios con medidor. */
export const SERVICIOS_MEDIDOS = deForma('medidor');
export type ServicioMedido = (typeof SERVICIOS_MEDIDOS)[number];
export const esMedido = (servicio: string): servicio is ServicioMedido => (SERVICIOS_MEDIDOS as readonly string[]).includes(servicio);

/** Servicios que se cobran con un cuadro tarifario (cuota fija + escalones). */
export const SERVICIOS_CON_CUADRO = deForma('medidor', 'adherentes');
export type ServicioConCuadro = (typeof SERVICIOS_CON_CUADRO)[number];

/** Servicios que se cobran con el abono de un plan. */
export const SERVICIOS_POR_PLAN = deForma('plan');

/** Los servicios sociales: titular y grupo familiar, con carencia (`shared/carencia.ts`). */
export const SERVICIOS_POR_ADHERENTES = deForma('adherentes');
export type ServicioPorPlan = (typeof SERVICIOS_POR_PLAN)[number];

/** Servicios que llegan por una red: son los que pueden tener un corte programado o un reclamo técnico. */
export const SERVICIOS_DE_RED = deForma('medidor', 'plan');
export type ServicioDeRed = (typeof SERVICIOS_DE_RED)[number];

export const SERVICIO_ETIQUETA = Object.fromEntries(SERVICIOS.map((s) => [s, CATALOGO[s].etiqueta])) as Record<Servicio, string>;

const definicion = (servicio: Servicio): DefinicionServicio => CATALOGO[servicio];
export const SERVICIO_NOMBRE_CORTO = Object.fromEntries(SERVICIOS.map((s) => [s, definicion(s).nombreCorto ?? definicion(s).etiqueta])) as Record<Servicio, string>;

/** En qué se mide lo que cobra cada cuadro. En sepelio, el «consumo» es la cantidad de adherentes. */
export const UNIDAD_SERVICIO = Object.fromEntries(SERVICIOS_CON_CUADRO.map((s) => [s, CATALOGO[s].unidad])) as Record<ServicioConCuadro, string>;
