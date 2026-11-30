import type { CookieOptions, Request, Response } from 'express';
import jwt from 'jsonwebtoken';
import { ROLES, sortRoles, type Me, type Rol } from '../shared';
import { config } from '../config';
import { RolUsuario, Sesion, Usuario } from '../models';
import { writeAudit } from './audit';
import { runUnscoped } from './context';
import { findCooperativaById, findCooperativaBySubdominio, subdominioOf, toCooperativaPublica } from './cooperativas';
import { badRequest, unauthorized } from './errors';
import { randomToken, safeEqualHex, sha256, verifyPassword } from './security';

export const ACCESS_COOKIE = 'cg_access';
export const REFRESH_COOKIE = 'cg_refresh';
const REFRESH_PATH = '/api/v1/auth';

/** Lo que viaja firmado en el token de acceso. */
export interface AuthInfo {
  userId: number;
  /** Cooperativa sobre la que opera (para el superadmin, la que eligió; puede ser null). */
  cooperativaId: number | null;
  roles: Rol[];
  sessionId: string;
}

const WITH_ROLES = { model: RolUsuario, as: 'roles' } as const;

/* ───────────────────────── Tokens y cookies ───────────────────────── */

export function signAccess(auth: AuthInfo): string {
  return jwt.sign({ coop: auth.cooperativaId, roles: auth.roles, sid: auth.sessionId }, config.jwtSecret, {
    algorithm: 'HS256',
    subject: String(auth.userId),
    expiresIn: config.accessTokenMinutes * 60,
  });
}

export function verifyAccess(token: string): AuthInfo | null {
  try {
    const p = jwt.verify(token, config.jwtSecret, { algorithms: ['HS256'] });
    if (typeof p === 'string') return null;
    const userId = Number(p.sub);
    const coop: unknown = p.coop;
    if (!Number.isInteger(userId) || typeof p.sid !== 'string') return null;
    if (coop !== null && !Number.isInteger(coop)) return null;
    const roles = Array.isArray(p.roles) ? (p.roles as unknown[]).filter((r): r is Rol => ROLES.includes(r as Rol)) : [];
    return { userId, cooperativaId: coop as number | null, roles, sessionId: p.sid };
  } catch {
    return null;
  }
}

const cookieBase = (): CookieOptions => ({ httpOnly: true, sameSite: 'lax', secure: config.isProd });

function setAccessCookie(res: Response, auth: AuthInfo): void {
  res.cookie(ACCESS_COOKIE, signAccess(auth), { ...cookieBase(), path: '/', maxAge: config.accessTokenMinutes * 60_000 });
}

const HORA = 3_600_000;
const DIA = 24 * HORA;
const ROLES_DE_OFICINA: readonly Rol[] = ['cajero', 'facturacion', 'admin', 'gerencia', 'superadmin'];

export interface VigenciaDeSesion {
  /** Cuánto dura sin usarse; cada uso vuelve a contar el plazo entero. */
  inactividadMs: number;
  /** Tope desde el ingreso, aunque se la siga usando; `null` = sin tope. */
  maximoMs: number | null;
  /** A cuántos minutos sin tocar nada se bloquea la pantalla; `null` = no se bloquea. */
  bloqueoMinutos: number | null;
}

/**
 * El personal de oficina maneja plata y datos personales: sesión corta y pantalla que se bloquea. El
 * operario trabaja en la calle, a veces sin señal: 30 días. El socio no tiene contraseña: 90 días.
 * Con un rol de oficina, manda la regla de la oficina.
 */
export function vigenciaDeSesion(roles: readonly Rol[]): VigenciaDeSesion {
  if (roles.some((r) => ROLES_DE_OFICINA.includes(r))) {
    const { inactividadHoras, maximoHoras, bloqueoMinutos } = config.sesionOficina;
    return { inactividadMs: inactividadHoras * HORA, maximoMs: maximoHoras * HORA, bloqueoMinutos };
  }
  const dias = roles.length > 0 && roles.every((r) => r === 'socio') ? config.refreshTokenDaysSocio : config.refreshTokenDays;
  return { inactividadMs: dias * DIA, maximoMs: null, bloqueoMinutos: null };
}

/** Hasta cuándo vale la sesión si se la usa ahora: el plazo de inactividad, sin pasar el tope desde el ingreso. */
function vencimientoDe(roles: readonly Rol[], ingreso: Date): Date {
  const { inactividadMs, maximoMs } = vigenciaDeSesion(roles);
  const porInactividad = Date.now() + inactividadMs;
  return new Date(maximoMs === null ? porInactividad : Math.min(porInactividad, ingreso.getTime() + maximoMs));
}

function setRefreshCookie(res: Response, sessionId: string, token: string, vence: Date): void {
  // Solo se manda a /auth: el resto de la API nunca ve el token de renovación.
  res.cookie(REFRESH_COOKIE, `${sessionId}.${token}`, {
    ...cookieBase(),
    path: REFRESH_PATH,
    // En segundos enteros hacia arriba: el navegador la guarda hasta el mismo momento que la base.
    maxAge: Math.max(Math.ceil((vence.getTime() - Date.now()) / 1000) * 1000, 0),
  });
}

function clearCookies(res: Response): void {
  res.clearCookie(ACCESS_COOKIE, { ...cookieBase(), path: '/' });
  res.clearCookie(REFRESH_COOKIE, { ...cookieBase(), path: REFRESH_PATH });
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

function readRefreshCookie(req: Request): { sessionId: string; token: string } | null {
  const raw: unknown = req.cookies?.[REFRESH_COOKIE];
  if (typeof raw !== 'string') return null;
  const cut = raw.indexOf('.');
  if (cut < 0) return null;
  const sessionId = raw.slice(0, cut);
  const token = raw.slice(cut + 1);
  return UUID.test(sessionId) && token.length >= 20 && token.length <= 200 ? { sessionId, token } : null;
}

/** La sesión de la cookie de renovación, si sigue viva (no revocada, no vencida y con el token correcto). */
async function sesionDeLaCookie(req: Request): Promise<{ session: Sesion; token: string } | null> {
  const cookie = readRefreshCookie(req);
  if (!cookie) return null;
  const session = await Sesion.findByPk(cookie.sessionId);
  const viva = session != null && session.revocadaEl == null && session.expiraEl.getTime() > Date.now() && safeEqualHex(session.tokenHash, sha256(cookie.token));
  return viva ? { session, token: cookie.token } : null;
}

/* ───────────────────────── Reglas de acceso ───────────────────────── */

/** Busca un usuario con sus roles, de cualquier cooperativa (código del sistema). */
export function findUserForAuth(where: { id: number } | { email: string }): Promise<Usuario | null> {
  return runUnscoped(() => Usuario.findOne({ where, include: [WITH_ROLES] }));
}

/** Lo que tiene que cumplir un usuario para tener sesión. */
export async function canSignIn(user: Usuario, req: Request): Promise<boolean> {
  if (!user.activo || user.rolesList.length === 0) return false;
  if (user.esDemo && !config.demoMode) return false;
  const isSuperadmin = user.rolesList.includes('superadmin');
  if (user.cooperativaId == null) return isSuperadmin;
  const coop = await findCooperativaById(user.cooperativaId);
  if (!coop?.activa) return false;
  // Si la dirección es la de una cooperativa, solo entra su gente (o el superadmin).
  const sub = subdominioOf(req);
  if (sub && !isSuperadmin) {
    const fromAddress = await findCooperativaBySubdominio(sub);
    if (!fromAddress || fromAddress.id !== user.cooperativaId) return false;
  }
  return true;
}

/* ───────────────────────── Ciclo de vida de la sesión ───────────────────────── */

export async function startSession(user: Usuario, req: Request, res: Response): Promise<AuthInfo> {
  const token = randomToken();
  const ingreso = new Date();
  const vence = vencimientoDe(user.rolesList, ingreso);
  const session = await Sesion.create({
    usuarioId: user.id,
    tokenHash: sha256(token),
    cooperativaActivaId: null,
    expiraEl: vence,
    userAgent: req.get('user-agent')?.slice(0, 300) ?? null,
    ip: req.ip?.slice(0, 64) ?? null,
  });
  const auth: AuthInfo = {
    userId: user.id,
    cooperativaId: user.cooperativaId,
    roles: user.rolesList,
    sessionId: session.id,
  };
  setAccessCookie(res, auth);
  setRefreshCookie(res, session.id, token, vence);
  await runUnscoped(() => user.update({ ultimoIngresoEl: new Date() }));
  await writeAudit({
    accion: 'ingresar',
    entidad: 'usuario',
    entidadId: user.id,
    cooperativaId: user.cooperativaId,
    usuarioId: user.id,
  });
  return auth;
}

/**
 * Renueva el token de acceso. Roles y cooperativa se releen de la base, así un cambio de
 * permisos (o desactivar a alguien) rige como mucho a los 15 minutos. Cada uso vuelve a contar el
 * plazo entero (ver vigenciaDeSesion).
 */
export async function refreshSession(req: Request, res: Response): Promise<AuthInfo> {
  const viva = await sesionDeLaCookie(req);
  if (!viva) {
    clearCookies(res);
    throw unauthorized();
  }
  // Bloqueada: no se renueva, pero la cookie queda para poder desbloquear con la contraseña.
  if (viva.session.bloqueadaEl) throw unauthorized('La pantalla está bloqueada', 'sesion_bloqueada');
  return renovar(viva.session, viva.token, req, res);
}

/** Vuelve a contar el plazo de la sesión y entrega un token de acceso nuevo (releyendo roles y cooperativa). */
async function renovar(session: Sesion, token: string, req: Request, res: Response): Promise<AuthInfo> {
  const user = await findUserForAuth({ id: session.usuarioId });
  if (!user || !(await canSignIn(user, req))) {
    await session.update({ revocadaEl: new Date() });
    clearCookies(res);
    throw unauthorized();
  }

  const auth: AuthInfo = {
    userId: user.id,
    cooperativaId: user.rolesList.includes('superadmin') ? session.cooperativaActivaId : user.cooperativaId,
    roles: user.rolesList,
    sessionId: session.id,
  };
  const vence = vencimientoDe(user.rolesList, session.creadoEl);
  await session.update({ usadoEl: new Date(), expiraEl: vence, bloqueadaEl: null });
  setAccessCookie(res, auth);
  setRefreshCookie(res, session.id, token, vence);
  return auth;
}

/** La pantalla quedó sin uso: la sesión deja de renovarse hasta que se escriba la contraseña. */
export async function bloquearSesion(req: Request): Promise<void> {
  const viva = await sesionDeLaCookie(req);
  if (viva && !viva.session.bloqueadaEl) await viva.session.update({ bloqueadaEl: new Date() });
}

/** Con la contraseña de quien la estaba usando, la sesión vuelve a andar. Si venció mientras tanto, hay que ingresar de nuevo. */
export async function desbloquearSesion(req: Request, res: Response, password: string): Promise<AuthInfo> {
  const viva = await sesionDeLaCookie(req);
  if (!viva) {
    clearCookies(res);
    throw unauthorized('Tu sesión venció: volvé a ingresar', 'sesion_vencida');
  }
  const user = await findUserForAuth({ id: viva.session.usuarioId });
  if (!user || !(await verifyPassword(password, user.hash))) throw badRequest('Revisá los datos marcados', { password: 'La contraseña no es correcta' });
  return renovar(viva.session, viva.token, req, res);
}

export async function endSession(req: Request, res: Response): Promise<void> {
  const cookie = readRefreshCookie(req);
  if (cookie) {
    await Sesion.update(
      { revocadaEl: new Date() },
      { where: { id: cookie.sessionId, tokenHash: sha256(cookie.token), revocadaEl: null } },
    );
  }
  clearCookies(res);
}

/** El superadmin elige en qué cooperativa trabajar (o vuelve a su panel con `null`). */
export async function setActiveCooperativa(auth: AuthInfo, cooperativaId: number | null, res: Response): Promise<AuthInfo> {
  await Sesion.update({ cooperativaActivaId: cooperativaId }, { where: { id: auth.sessionId, usuarioId: auth.userId } });
  const next: AuthInfo = { ...auth, cooperativaId };
  setAccessCookie(res, next);
  await writeAudit({
    accion: 'elegir_cooperativa',
    entidad: 'cooperativa',
    entidadId: cooperativaId,
    cooperativaId,
    usuarioId: auth.userId,
  });
  return next;
}

/** Arma la respuesta de "quién soy" para el client. */
export async function buildMe(auth: AuthInfo): Promise<Me> {
  const user = await findUserForAuth({ id: auth.userId });
  if (!user || !user.activo) throw unauthorized();
  const coop = auth.cooperativaId != null ? await findCooperativaById(auth.cooperativaId) : null;
  const sesion = await Sesion.findByPk(auth.sessionId, { attributes: ['bloqueadaEl'] });
  return {
    user: { id: user.id, nombre: user.nombre, email: user.email, roles: sortRoles(user.rolesList), esDemo: user.esDemo },
    cooperativa: coop ? toCooperativaPublica(coop) : null,
    sesion: { bloqueoMinutos: vigenciaDeSesion(user.rolesList).bloqueoMinutos, bloqueada: sesion?.bloqueadaEl != null },
  };
}
