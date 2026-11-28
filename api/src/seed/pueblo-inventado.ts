// Un pueblo inventado, calle por calle, para la cooperativa de la demo que no corresponde a ninguna
// localidad real: un casco en cuadrícula con su plaza, avenidas cada cinco cuadras, tres barrios
// apartados unidos por un acceso, una ruta que pasa al costado y caminos rurales con sus parajes.
// Es una función pura y sin azar: devuelve siempre el mismo pueblo.
// Sale en dos formas: las calles tramo por tramo, para repartir las casas (generar-padron.ts), y el
// plano liviano que dibuja el mapa (PlanoPropio), con cada calle de punta a punta.
import type { ClaseCalle, PlanoPropio, TipoZona } from '../shared';
import type { DatosCalles } from './generar-padron';

export interface PuebloInventado {
  datos: DatosCalles;
  plano: PlanoPropio;
}

export interface OpcionesPueblo {
  nombre: string;
  /** [lng, lat] de la esquina de la plaza. */
  centro: [number, number];
  /** Cuánto está girada la cuadrícula respecto del norte, en grados. */
  giro: number;
}

type XY = [number, number];
type CalleDatos = DatosCalles['calles'][number];

/** De centro de calle a centro de calle. */
const CUADRA = 110;
/** Radio medio del casco, en metros. */
const RADIO = 1150;
/** Hasta dónde se prueba la cuadrícula (en cuadras desde el centro). */
const ALCANCE = 16;
const MEDIA_CALZADA = 9;

const grados = (g: number) => (g * Math.PI) / 180;
const polar = (r: number, angulo: number): XY => [r * Math.cos(grados(angulo)), r * Math.sin(grados(angulo))];
const mas = (a: XY, b: XY, k = 1): XY => [a[0] + b[0] * k, a[1] + b[1] * k];
const dist = (a: XY, b: XY) => Math.hypot(a[0] - b[0], a[1] - b[1]);
const medio = (a: XY, b: XY): XY => [(a[0] + b[0]) / 2, (a[1] + b[1]) / 2];

/** Borde del casco: un círculo deformado, para que el pueblo no termine en una línea recta. */
function radioDelCasco(angulo: number): number {
  return RADIO * (1 + 0.16 * Math.sin(2 * angulo + 0.6) + 0.1 * Math.sin(3 * angulo + 2.1) + 0.06 * Math.sin(5 * angulo + 4));
}
const enElCasco = (p: XY) => Math.hypot(p[0], p[1]) <= radioDelCasco(Math.atan2(p[1], p[0]));

// Calles del casco: se reparten desde el centro hacia afuera (0, 1, −1, 2, −2…).
const CALLES_A = [
  'San Martín', 'Belgrano', 'Sarmiento', 'Rivadavia', 'Moreno', 'Mitre', 'Güemes', 'Alberdi', 'Urquiza', 'Almirante Brown', 'Saavedra',
  'Dorrego', 'Pueyrredón', 'Las Heras', 'Castelli', 'Juan José Paso', 'Alvear', 'Azcuénaga', 'Larrea', 'Monteagudo', 'Balcarce', 'Lavalle',
  'Laprida', 'Pringles', 'Chacabuco', 'Maipú', 'Ayacucho', 'Ituzaingó', 'Suipacha', 'Tacuarí', 'Esmeralda', 'Florida', 'Cerrito',
];
const CALLES_B = [
  '9 de Julio', '25 de Mayo', 'Misiones', 'Corrientes', 'Entre Ríos', 'Santa Fe', 'Córdoba', 'Mendoza', 'Salta', 'Jujuy', 'Tucumán',
  'Chaco', 'Formosa', 'La Pampa', 'Neuquén', 'Río Negro', 'Chubut', 'Santa Cruz', 'San Juan', 'San Luis', 'La Rioja', 'Catamarca',
  'Santiago del Estero', 'Buenos Aires', 'Tierra del Fuego', 'Islas Malvinas', '20 de Junio', '1° de Mayo', '12 de Octubre', 'Independencia',
  'Constitución', 'Libertad', 'Los Inmigrantes',
];
const nombreDe = (lista: string[], indice: number) => {
  const nombre = lista[indice <= 0 ? -2 * indice : 2 * indice - 1]!;
  return indice % 5 === 0 ? `Av. ${nombre}` : nombre;
};

/** Barrios apartados: cuadrículas chicas, cada una con su giro y sus nombres de calles. */
const BARRIOS: { nombre: string; angulo: number; distancia: number; giro: number; ancho: number; alto: number; calles: string[] }[] = [
  {
    nombre: 'Los Lapachos',
    angulo: 75,
    distancia: 2180,
    giro: 31,
    ancho: 6,
    alto: 5,
    calles: ['Los Lapachos', 'Los Cedros', 'Las Araucarias', 'Los Timbós', 'Los Inciensos', 'Los Ceibos', 'Los Pinos', 'Los Paraísos', 'Las Palmeras', 'Los Naranjos', 'Los Guatambúes', 'Los Laureles', 'Las Tacuaras'],
  },
  {
    nombre: 'Las Aves',
    angulo: 150,
    distancia: 2200,
    giro: -22,
    ancho: 6,
    alto: 5,
    calles: ['Los Tucanes', 'Los Zorzales', 'El Hornero', 'Los Colibríes', 'Las Calandrias', 'Los Teros', 'Las Golondrinas', 'Los Benteveos', 'El Cardenal', 'Las Torcazas', 'Los Jilgueros', 'Las Urracas', 'El Surucuá'],
  },
  {
    nombre: 'Jardín',
    angulo: 215,
    distancia: 2120,
    giro: 8,
    ancho: 5,
    alto: 5,
    calles: ['Las Orquídeas', 'Los Jazmines', 'Las Rosas', 'Las Azaleas', 'Los Claveles', 'Las Hortensias', 'Las Margaritas', 'Los Malvones', 'Las Violetas', 'Los Lirios', 'Las Dalias', 'Los Girasoles'],
  },
];

/** Barrios del casco: hacen de centro de cada zona (y de cada ruta de lectura). */
const ANILLO_1 = ['Norte', 'Villa Nueva', 'San José', 'Sur', 'Santa Rita', 'El Progreso'];
const ANILLO_2 = ['La Estación', 'Itatí', 'San Cayetano', 'Obrero', 'El Mirador', 'Parque'];

/** Caminos rurales: salen del borde del casco, cada uno hacia su paraje. */
const CAMINOS: { nombre: string; paraje: string; angulo: number; largo: number; fase: number }[] = [
  { nombre: 'Picada Maestra', paraje: 'Colonia Norte', angulo: 112, largo: 5200, fase: 0.4 },
  { nombre: 'Camino Viejo', paraje: 'Paraje Tres Esquinas', angulo: 182, largo: 5600, fase: 1.9 },
  { nombre: 'Picada del Yerbal', paraje: 'Colonia El Yerbal', angulo: 252, largo: 5000, fase: 3.1 },
  { nombre: 'Camino de la Costa', paraje: 'Paraje La Costa', angulo: 298, largo: 5400, fase: 4.4 },
  { nombre: 'Picada San Luis', paraje: 'Colonia La Esperanza', angulo: 338, largo: 5800, fase: 5.2 },
  { nombre: 'Camino del Alto', paraje: 'Paraje El Alto', angulo: 28, largo: 5300, fase: 0.9 },
];

/** Dónde corta un rayo (origen + t·dir, t > 0) a una línea quebrada: el cruce más cercano. */
function cruce(origen: XY, dir: XY, linea: XY[]): XY | null {
  let mejor: number | null = null;
  for (let i = 1; i < linea.length; i++) {
    const a = linea[i - 1]!;
    const b = linea[i]!;
    const s: XY = [b[0] - a[0], b[1] - a[1]];
    const det = dir[0] * s[1] - dir[1] * s[0];
    if (Math.abs(det) < 1e-9) continue;
    const t = ((a[0] - origen[0]) * s[1] - (a[1] - origen[1]) * s[0]) / det;
    const u = ((a[0] - origen[0]) * dir[1] - (a[1] - origen[1]) * dir[0]) / det;
    if (t > 0 && u >= 0 && u <= 1 && (mejor === null || t < mejor)) mejor = t;
  }
  return mejor === null ? null : mas(origen, dir, mejor);
}

export function puebloInventado(o: OpcionesPueblo): PuebloInventado {
  const kx = 111_320 * Math.cos(grados(o.centro[1]));
  const ky = 110_540;
  const ll = ([x, y]: XY): [number, number] => [Math.round((o.centro[0] + x / kx) * 1e6) / 1e6, Math.round((o.centro[1] + y / ky) * 1e6) / 1e6];

  const calles: CalleDatos[] = [];
  const plano: PlanoPropio['calles'] = [];
  const verdes: PlanoPropio['verdes'] = [];
  const casco: PlanoPropio['casco'] = [];
  const zonas: { nombre: string; tipo: TipoZona; ancla: XY }[] = [];
  /** Tramos que dan a una plaza: de ese lado no van casas. */
  const frentes = new Map<string, XY>();
  const clave = (a: XY, b: XY) => `${Math.round(a[0])},${Math.round(a[1])}|${Math.round(b[0])},${Math.round(b[1])}`;

  /** Una cuadra de calle, con casas de los dos lados (o de uno, si del otro hay una plaza). */
  const tramo = (nombre: string, clase: ClaseCalle, a: XY, b: XY) => {
    const plaza = frentes.get(clave(a, b));
    let lado: 1 | -1 | undefined;
    if (plaza) {
      const m = medio(a, b);
      // Normal a la izquierda del sentido a → b: si apunta a la plaza, las casas van a la derecha.
      const haciaLaPlaza = -(b[1] - a[1]) * (plaza[0] - m[0]) + (b[0] - a[0]) * (plaza[1] - m[1]);
      lado = haciaLaPlaza > 0 ? -1 : 1;
    }
    calles.push({ n: nombre, t: clase === 'avenida' ? 'tertiary' : 'residential', u: 1, g: [ll(a), ll(b)], ...(lado ? { l: lado } : {}) });
  };

  /** Una plaza en una manzana: el contorno para el mapa y sus cuatro frentes sin casas. */
  const plaza = (nombre: string, esquinas: [XY, XY, XY, XY]) => {
    const c: XY = [esquinas.reduce((t, p) => t + p[0], 0) / 4, esquinas.reduce((t, p) => t + p[1], 0) / 4];
    esquinas.forEach((p, i) => {
      const q = esquinas[(i + 1) % 4]!;
      frentes.set(clave(p, q), c);
      frentes.set(clave(q, p), c);
    });
    const adentro = esquinas.map((p): XY => {
      const d = dist(p, c);
      return mas(p, [(c[0] - p[0]) / d, (c[1] - p[1]) / d], MEDIA_CALZADA * Math.SQRT2);
    });
    verdes.push({ n: nombre, g: [...adentro, adentro[0]!].map(ll) });
  };

  /**
   * Una cuadrícula: `hay(a, b)` dice si esa cuadra existe. Cada calle va tramo por tramo a `calles`
   * y de punta a punta (por cada trecho seguido) a `plano`.
   */
  const cuadricula = (
    origen: XY,
    giro: number,
    rango: { i: [number, number]; j: [number, number] },
    hay: (a: XY, b: XY) => boolean,
    nombre: (eje: 'a' | 'b', indice: number) => { nombre: string; clase: ClaseCalle },
  ) => {
    const ea = polar(CUADRA, giro);
    const eb = polar(CUADRA, giro + 90);
    const punto = (i: number, j: number): XY => mas(mas(origen, ea, i), eb, j);
    const recorrer = (eje: 'a' | 'b', lineas: [number, number], pasos: [number, number]) => {
      for (let k = lineas[0]; k <= lineas[1]; k++) {
        const { nombre: n, clase } = nombre(eje, k);
        let desde: XY | null = null;
        let hasta: XY | null = null;
        const cerrar = () => {
          if (desde && hasta) plano.push({ n, c: clase, g: [ll(desde), ll(hasta)] });
          desde = hasta = null;
        };
        for (let s = pasos[0]; s < pasos[1]; s++) {
          const a = eje === 'a' ? punto(s, k) : punto(k, s);
          const b = eje === 'a' ? punto(s + 1, k) : punto(k, s + 1);
          if (!hay(a, b)) {
            cerrar();
            continue;
          }
          tramo(n, clase, a, b);
          desde ??= a;
          hasta = b;
        }
        cerrar();
      }
    };
    return { punto, trazar: () => (recorrer('a', rango.j, rango.i), recorrer('b', rango.i, rango.j)) };
  };

  /* ── 1. El casco: cuadrícula con plaza central y tres plazas de barrio ── */
  const hayCuadra = (a: XY, b: XY) => enElCasco(medio(a, b));
  const centro = cuadricula(
    [0, 0],
    o.giro,
    { i: [-ALCANCE, ALCANCE], j: [-ALCANCE, ALCANCE] },
    hayCuadra,
    (eje, k) => ({ nombre: nombreDe(eje === 'a' ? CALLES_A : CALLES_B, k), clase: k % 5 === 0 ? 'avenida' : 'calle' }),
  );
  const manzana = (i: number, j: number): [XY, XY, XY, XY] => [centro.punto(i, j), centro.punto(i + 1, j), centro.punto(i + 1, j + 1), centro.punto(i, j + 1)];
  const PLAZAS: [string, number, number][] = [
    ['Plaza San Martín', 0, 0],
    ['Plaza de los Colonos', -6, 3],
    ['Plaza Itatí', 5, -5],
    ['Plaza del Maestro', 2, 6],
  ];
  for (const [nombre, i, j] of PLAZAS) {
    const e = manzana(i, j);
    // Solo si la manzana entera quedó dentro del pueblo.
    if (e.every((p, k) => hayCuadra(p, e[(k + 1) % 4]!))) plaza(nombre, e);
  }
  centro.trazar();
  casco.push(Array.from({ length: 49 }, (_, k) => ll(polar(radioDelCasco(grados(k * 7.5)) + 70, k * 7.5))));

  zonas.push({ nombre: 'Centro', tipo: 'urbana', ancla: [0, 0] });
  const anillo = (nombres: string[], radio: number, desfase: number) =>
    nombres.forEach((nombre, k) => {
      const angulo = k * 60 + desfase + o.giro;
      zonas.push({ nombre, tipo: 'urbana', ancla: polar(Math.min(radio, radioDelCasco(grados(angulo)) * 0.86), angulo) });
    });
  anillo(ANILLO_1, 600, 20);
  anillo(ANILLO_2, 1060, 50);

  /** La esquina del casco más cercana a un punto: ahí empalman los accesos y los caminos. */
  const esquinas: XY[] = [];
  for (let i = -ALCANCE; i <= ALCANCE; i++) {
    for (let j = -ALCANCE; j <= ALCANCE; j++) {
      const p = centro.punto(i, j);
      if (hayCuadra(p, centro.punto(i + 1, j)) || hayCuadra(centro.punto(i - 1, j), p) || hayCuadra(p, centro.punto(i, j + 1)) || hayCuadra(centro.punto(i, j - 1), p)) esquinas.push(p);
    }
  }
  const esquinaCercana = (p: XY) => esquinas.reduce((mejor, e) => (dist(e, p) < dist(mejor, p) ? e : mejor));

  /* ── 2. Los barrios apartados, cada uno con su plazoleta y su acceso al casco ── */
  for (const b of BARRIOS) {
    const medioBarrio = polar(b.distancia, b.angulo);
    const origen = mas(mas(medioBarrio, polar(CUADRA, b.giro), -b.ancho / 2), polar(CUADRA, b.giro + 90), -b.alto / 2);
    const g = cuadricula(
      origen,
      b.giro,
      { i: [0, b.ancho], j: [0, b.alto] },
      () => true,
      (eje, k) => ({ nombre: b.calles[eje === 'a' ? k : b.alto + 1 + k]!, clase: 'calle' }),
    );
    const pi = Math.floor((b.ancho - 1) / 2);
    const pj = Math.floor((b.alto - 1) / 2);
    plaza(`Plazoleta ${b.nombre}`, [g.punto(pi, pj), g.punto(pi + 1, pj), g.punto(pi + 1, pj + 1), g.punto(pi, pj + 1)]);
    g.trazar();

    const borde = [g.punto(0, 0), g.punto(b.ancho, 0), g.punto(b.ancho, b.alto), g.punto(0, b.alto)];
    const fuera = (p: XY): XY => mas(p, [(p[0] - medioBarrio[0]) / dist(p, medioBarrio), (p[1] - medioBarrio[1]) / dist(p, medioBarrio)], 70);
    casco.push([...borde.map(fuera), fuera(borde[0]!)].map(ll));
    zonas.push({ nombre: b.nombre, tipo: 'urbana', ancla: medioBarrio });

    // Acceso: de la esquina del barrio que mira al pueblo a la esquina del casco que le queda más cerca.
    let salida = borde[0]!;
    for (let i = 0; i <= b.ancho; i++) for (let j = 0; j <= b.alto; j++) if (Math.hypot(...g.punto(i, j)) < Math.hypot(...salida)) salida = g.punto(i, j);
    const llegada = esquinaCercana(salida);
    const nombre = `Acceso ${b.nombre}`;
    calles.push({ n: nombre, t: 'tertiary', u: 1, g: [ll(salida), ll(llegada)] });
    plano.push({ n: nombre, c: 'avenida', g: [ll(salida), ll(llegada)] });
  }

  /* ── 3. La ruta, que pasa al este, y los dos accesos que salen de las avenidas ── */
  const haciaLaRuta = polar(1, o.giro);
  const aLoLargo = polar(1, o.giro + 90);
  const ruta: XY[] = [];
  for (let s = -9000; s <= 9000; s += 750) ruta.push(mas(mas([0, 0], haciaLaRuta, 1950 + 260 * Math.sin(s / 2800)), aLoLargo, s));
  calles.push({ n: 'Ruta Provincial', t: 'primary', u: 0, g: ruta.map(ll) });
  plano.push({ n: 'Ruta Provincial', c: 'ruta', g: ruta.map(ll) });
  for (const j of [0, -5]) {
    // La última esquina de esa avenida hacia el lado de la ruta.
    let ultima: XY | null = null;
    for (let i = 0; i < ALCANCE; i++) if (hayCuadra(centro.punto(i, j), centro.punto(i + 1, j))) ultima = centro.punto(i + 1, j);
    const fin = ultima && cruce(ultima, haciaLaRuta, ruta);
    if (!ultima || !fin) continue;
    const nombre = j === 0 ? 'Acceso Principal' : 'Acceso Sur';
    calles.push({ n: nombre, t: 'tertiary', u: 1, g: [ll(ultima), ll(fin)] });
    plano.push({ n: nombre, c: 'avenida', g: [ll(ultima), ll(fin)] });
  }

  /* ── 4. Caminos rurales con su paraje, y un desvío a mitad de camino ── */
  for (const c of CAMINOS) {
    const angulo = c.angulo + o.giro;
    const rumbo = polar(1, angulo);
    const costado = polar(1, angulo + 90);
    const inicio = esquinaCercana(polar(radioDelCasco(grados(angulo)), angulo));
    const puntos: XY[] = [inicio];
    for (let d = 350; d <= c.largo; d += 350) puntos.push(mas(mas(inicio, rumbo, d), costado, 140 * Math.sin(d / 900 + c.fase) + 60 * Math.sin(d / 370 + 2 * c.fase)));
    calles.push({ n: c.nombre, t: 'unclassified', u: 0, g: puntos.map(ll) });
    plano.push({ n: c.nombre, c: 'camino', g: puntos.map(ll) });
    zonas.push({ nombre: c.paraje, tipo: 'rural', ancla: puntos[Math.round(puntos.length * 0.62)]! });

    const desde = puntos[Math.round(puntos.length * 0.55)]!;
    const sentido = Math.sin(c.fase * 3) > 0 ? 1 : -1;
    const desvio: XY[] = [desde];
    for (let d = 300; d <= 1500; d += 300) desvio.push(mas(mas(desde, costado, d * sentido), rumbo, 90 * Math.sin(d / 500 + c.fase)));
    calles.push({ n: null, t: 'track', u: 0, g: desvio.map(ll) });
    plano.push({ n: null, c: 'camino', g: desvio.map(ll) });
  }

  return {
    datos: { centro: o.centro, zonas: zonas.map((z) => ({ nombre: z.nombre, tipo: z.tipo, ancla: ll(z.ancla) })), calles },
    plano: { nombre: o.nombre, centro: o.centro, calles: plano, verdes, casco },
  };
}

/** Arroyo del Monte: la localidad de la cooperativa inventada de la demo. */
export const puebloArroyoDelMonte = () => puebloInventado({ nombre: 'Arroyo del Monte', centro: [-54.95, -27.33], giro: 17 });
