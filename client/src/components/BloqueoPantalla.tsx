// Bloqueo de pantalla del personal de oficina. A los minutos que diga la sesión sin tocar teclado ni
// mouse, la pantalla se tapa y pide la contraseña. Lo que estaba en pantalla sigue ahí: los pedidos
// al servidor esperan (no fallan) hasta que se desbloquea, y el servidor tampoco renueva la sesión
// mientras tanto. Las pestañas de un mismo navegador se bloquean y desbloquean juntas.
import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { createPortal } from 'react-dom';
import { focusManager, useMutation, useQueryClient } from '@tanstack/react-query';
import { LockKeyhole } from 'lucide-react';
import type { Me } from '@shared';
import { api, ApiError, errorMessage, pausarPedidos, reanudarPedidos, setBloqueoHandler } from '../lib/api';
import { useAuth } from '../lib/auth';
import { Button, Field, FormAlert } from './ui';

/** Último uso en cualquier pestaña, y si la pantalla quedó bloqueada (para las otras pestañas). */
export const CLAVE_ACTIVIDAD = 'gc:actividad';
export const CLAVE_BLOQUEO = 'gc:bloqueada';
const EVENTOS_DE_USO = ['pointerdown', 'pointermove', 'keydown', 'wheel', 'touchstart'] as const;
const CADA_CUANTO_SE_MIRA = 15_000;

function leer(clave: string): string | null {
  try {
    return localStorage.getItem(clave);
  } catch {
    return null;
  }
}
function escribir(clave: string, valor: string | null): void {
  try {
    if (valor === null) localStorage.removeItem(clave);
    else localStorage.setItem(clave, valor);
  } catch {
    // Sin almacenamiento (ventana privada estricta): cada pestaña se cuida sola.
  }
}

/** Mientras está bloqueada, nada de la aplicación se puede tocar ni leer con el lector de pantalla. */
function taparAplicacion(tapar: boolean) {
  const raiz = document.getElementById('root');
  if (tapar) raiz?.setAttribute('inert', '');
  else raiz?.removeAttribute('inert');
}

export function BloqueoPantalla() {
  const { me } = useAuth();
  const minutos = me?.sesion?.bloqueoMinutos ?? null;
  if (!me || minutos === null) return null;
  return <Vigilante key={me.user.id} me={me} minutos={minutos} />;
}

function Vigilante({ me, minutos }: { me: Me; minutos: number }) {
  const [bloqueada, setBloqueada] = useState(() => me.sesion.bloqueada || leer(CLAVE_BLOQUEO) === '1');
  // Se anota al montar (lo primero que corre el efecto que cuenta el tiempo).
  const ultimoUso = useRef(0);

  /** Tapa la pantalla y frena los pedidos. `avisar`: además le dice al servidor que no renueve la sesión. */
  const bloquear = useCallback((avisar: boolean) => {
    pausarPedidos();
    focusManager.setFocused(false);
    escribir(CLAVE_BLOQUEO, '1');
    if (avisar) void fetch('/api/v1/auth/bloquear', { method: 'POST', credentials: 'include' }).catch(() => undefined);
    setBloqueada(true);
  }, []);

  const liberar = useCallback(() => {
    const ahora = Date.now();
    ultimoUso.current = ahora;
    escribir(CLAVE_ACTIVIDAD, String(ahora));
    escribir(CLAVE_BLOQUEO, null);
    reanudarPedidos();
    focusManager.setFocused(undefined);
    setBloqueada(false);
  }, []);

  // Si el servidor contesta que la sesión está bloqueada (por ejemplo, la bloqueó otra pestaña).
  useEffect(() => {
    setBloqueoHandler(() => bloquear(false));
    return () => setBloqueoHandler(null);
  }, [bloquear]);

  useEffect(() => {
    taparAplicacion(bloqueada);
    if (bloqueada) {
      pausarPedidos();
      focusManager.setFocused(false);
    }
  }, [bloqueada]);

  // Al irse (salió o cambió de usuario), todo vuelve a la normalidad.
  useEffect(
    () => () => {
      taparAplicacion(false);
      reanudarPedidos();
      focusManager.setFocused(undefined);
    },
    [],
  );

  // Cuenta el tiempo sin uso. Vale el uso de cualquier pestaña del mismo navegador.
  useEffect(() => {
    if (bloqueada) return;
    let anotado = 0;
    const alUsar = () => {
      const ahora = Date.now();
      ultimoUso.current = ahora;
      if (ahora - anotado > 10_000) {
        anotado = ahora;
        escribir(CLAVE_ACTIVIDAD, String(ahora));
      }
    };
    alUsar();
    for (const evento of EVENTOS_DE_USO) window.addEventListener(evento, alUsar, { passive: true });
    const reloj = setInterval(() => {
      const ultimo = Math.max(ultimoUso.current, Number(leer(CLAVE_ACTIVIDAD)) || 0);
      if (Date.now() - ultimo >= minutos * 60_000) bloquear(true);
    }, CADA_CUANTO_SE_MIRA);
    return () => {
      for (const evento of EVENTOS_DE_USO) window.removeEventListener(evento, alUsar);
      clearInterval(reloj);
    };
  }, [bloqueada, minutos, bloquear]);

  // Otra pestaña se bloqueó o se desbloqueó.
  useEffect(() => {
    const alCambiar = (e: StorageEvent) => {
      if (e.key !== CLAVE_BLOQUEO) return;
      if (e.newValue === '1') bloquear(false);
      else liberar();
    };
    window.addEventListener('storage', alCambiar);
    return () => window.removeEventListener('storage', alCambiar);
  }, [bloquear, liberar]);

  if (!bloqueada) return null;
  return createPortal(<Candado me={me} minutos={minutos} alDesbloquear={liberar} />, document.body);
}

function Candado({ me, minutos, alDesbloquear }: { me: Me; minutos: number; alDesbloquear: () => void }) {
  const { logout } = useAuth();
  const qc = useQueryClient();
  const [password, setPassword] = useState('');
  const desbloquear = useMutation({
    mutationFn: () => api.post<Me>('/auth/desbloquear', { password }),
    onSuccess: (nuevo) => {
      qc.setQueryData(['me'], nuevo);
      alDesbloquear();
    },
  });
  const salir = async () => {
    escribir(CLAVE_BLOQUEO, null);
    await logout();
  };
  const error = desbloquear.error;
  const vencida = error instanceof ApiError && error.code === 'sesion_vencida';
  const enviar = (e: FormEvent) => {
    e.preventDefault();
    desbloquear.mutate();
  };
  const nombre = me.user.nombre.split(' ')[0];

  return (
    <div role="dialog" aria-modal="true" aria-labelledby="titulo-bloqueo" className="fixed inset-0 z-[200] grid place-items-center overflow-y-auto bg-fondo px-4 py-8">
      <div className="w-full max-w-sm space-y-5 rounded-2xl border border-linea bg-superficie p-6 shadow-2xl">
        <div className="space-y-2 text-center">
          <span className="mx-auto grid size-12 place-items-center rounded-2xl bg-marca-tenue text-marca-texto">
            <LockKeyhole className="size-6" aria-hidden />
          </span>
          <h2 id="titulo-bloqueo" className="text-xl font-bold text-tinta">
            Pantalla bloqueada
          </h2>
          <p className="text-sm text-tinta-suave">
            {vencida
              ? 'La sesión venció porque pasó mucho tiempo sin uso. Volvé a ingresar.'
              : `Pasaron ${minutos} minutos sin uso. Lo que estabas haciendo sigue ahí: para seguir, escribí tu contraseña.`}
          </p>
        </div>
        {vencida ? (
          <Button className="w-full" onClick={() => void salir()}>
            Ingresar de nuevo
          </Button>
        ) : (
          <form noValidate onSubmit={enviar} className="space-y-4">
            {error && !(error instanceof ApiError && error.fields?.password) && <FormAlert>{errorMessage(error)}</FormAlert>}
            <p className="text-sm font-semibold text-tinta">{me.user.nombre}</p>
            <Field
              label="Contraseña"
              type="password"
              autoFocus
              autoComplete="current-password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              error={error instanceof ApiError ? error.fields?.password : undefined}
            />
            <Button type="submit" className="w-full" loading={desbloquear.isPending}>
              Desbloquear
            </Button>
            <button type="button" onClick={() => void salir()} className="block w-full text-center text-sm font-semibold text-marca-texto underline">
              No soy {nombre}: salir
            </button>
          </form>
        )}
      </div>
    </div>
  );
}
