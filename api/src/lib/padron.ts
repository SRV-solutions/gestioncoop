// Fichas del padrón: un socio o una conexión con sus servicios, medidores y adherentes, como los ve la oficina.
import {
  SERVICIOS_CONEXION,
  type ConexionDetalle,
  type ConexionFicha,
  type SocioDetalle,
} from '../shared';
import { BeneficiarioSepelio, Conexion, Medidor, Plan, Ruta, ServicioConexionModel, Socio, Zona } from '../models';
import { notFound } from './errors';

const ORDEN_SERVICIOS = new Map<string, number>(SERVICIOS_CONEXION.map((s, i) => [s, i]));
export const ordenarServicios = <T extends { servicio: string }>(lista: T[]): T[] =>
  [...lista].sort((a, b) => (ORDEN_SERVICIOS.get(a.servicio) ?? 9) - (ORDEN_SERVICIOS.get(b.servicio) ?? 9));
export const CON_SERVICIOS = [
  { model: Zona, as: 'zona' },
  { model: Ruta, as: 'ruta' },
  {
    model: ServicioConexionModel,
    as: 'servicios',
    include: [
      { model: Plan, as: 'plan' },
      { model: Medidor, as: 'medidores' },
    ],
  },
];

export function toConexionDetalle(c: Conexion): ConexionDetalle {
  return {
    id: c.id,
    numero: c.numero,
    direccion: c.direccion,
    zonaId: c.zonaId ?? null,
    zona: c.zona?.nombre ?? null,
    tipoZona: c.zona?.tipo ?? null,
    rutaId: c.rutaId ?? null,
    ruta: c.ruta?.nombre ?? null,
    ordenRuta: c.ordenRuta,
    lat: c.lat != null ? Number(c.lat) : null,
    lng: c.lng != null ? Number(c.lng) : null,
    servicios: ordenarServicios(c.servicios ?? []).map((s) => ({
      id: s.id,
      servicio: s.servicio,
      categoria: s.categoria,
      plan: s.plan?.nombre ?? null,
      estado: s.estado,
      fechaAlta: s.fechaAlta,
      fechaBaja: s.fechaBaja,
      tieneSubsidio: s.tieneSubsidio,
      // Primero el medidor colocado; después los retirados, del más nuevo al más viejo.
      medidores: [...(s.medidores ?? [])]
        .sort((a, b) => (a.retiradoEl ? 1 : 0) - (b.retiradoEl ? 1 : 0) || b.instaladoEl.localeCompare(a.instaladoEl))
        .map((m) => ({
          id: m.id,
          numero: m.numero,
          tipo: m.tipo,
          factorMult: m.factorMult,
          instaladoEl: m.instaladoEl,
          retiradoEl: m.retiradoEl,
          lecturaInicial: m.lecturaInicial ?? null,
          lecturaFinal: m.lecturaFinal ?? null,
        })),
    })),
  };
}

/** Ficha completa de un socio: datos, conexiones con sus servicios y medidores, y adherentes de sepelio. */
export async function detalleSocio(id: number): Promise<(SocioDetalle & { facturaDigital: boolean }) | null> {
  const socio = await Socio.findByPk(id, {
    include: [
      { model: Conexion, as: 'conexiones', include: CON_SERVICIOS },
      { model: BeneficiarioSepelio, as: 'beneficiarios' },
    ],
  });
  if (!socio) return null;
  return {
    id: socio.id,
    numero: socio.numero,
    nombre: socio.nombre,
    tipoDoc: socio.tipoDoc,
    nroDoc: socio.nroDoc,
    condicionIva: socio.condicionIva,
    email: socio.email,
    telefono: socio.telefono,
    estado: socio.estado,
    conexiones: [...(socio.conexiones ?? [])].sort((a, b) => a.numero - b.numero).map(toConexionDetalle),
    beneficiarios: [...(socio.beneficiarios ?? [])]
      .sort((a, b) => a.altaEl.localeCompare(b.altaEl))
      .map((b) => ({ id: b.id, nombre: b.nombre, nroDoc: b.nroDoc, parentesco: b.parentesco, altaEl: b.altaEl, bajaEl: b.bajaEl ?? null })),
    facturaDigital: socio.facturaDigital,
  };
}

/** Ficha corta de una conexión (la abre el mapa al tocar una casa). */
export async function fichaDeConexion(id: number): Promise<ConexionFicha> {
  const conexion = await Conexion.findByPk(id, {
    include: [...CON_SERVICIOS, { model: Socio, as: 'socio', attributes: ['id', 'numero', 'nombre'] }],
  });
  if (!conexion || !conexion.socio) throw notFound('No encontramos esa conexión');
  return {
    ...toConexionDetalle(conexion),
    socio: { id: conexion.socio.id, numero: conexion.socio.numero, nombre: conexion.socio.nombre },
  };
}
