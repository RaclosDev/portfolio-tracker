import { useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useMemo } from 'react';
import { api, ApiError, DEMO, type Prefs } from '../api/client.ts';
import { keys } from '../api/hooks.ts';
import { toast } from '../components/feedback.tsx';

/**
 * Preferencias de uso que se guardan en la cuenta y son iguales en todos los dispositivos: indicadores y vista
 * del gráfico, orden y filtros de las tablas… El navegador guarda además una copia para pintar al instante y
 * para quien no ha entrado (la demo, sin conexión).
 *
 * Lo que es de cada dispositivo (la última pantalla abierta, el tour, girar a pantalla completa) sigue solo en
 * el navegador. Los dibujos del gráfico van aparte, por valor (`/api/drawings`).
 */

/** Tiempo que se juntan los cambios seguidos (arrastrar un color, varios clics) antes de mandarlos. */
const SEND_DELAY_MS = 600;

let pending: Prefs = {};
/** Mandado y aún sin respuesta: hasta que llega, manda sobre lo que traiga una lectura anterior. */
let inflight: Prefs = {};
/** Lo último elegido en cada preferencia: lo que se reintenta tras un fallo no puede pisar un cambio posterior ya guardado. */
const latest: Prefs = {};
let timer: ReturnType<typeof setTimeout> | undefined;
let client: QueryClient | null = null;
/** Tras un fallo del servidor o de la red, cuánto se espera antes de cada nuevo intento. */
const RETRY_MS = [5_000, 20_000, 60_000];
let failures = 0;

function flush() {
  clearTimeout(timer);
  timer = undefined;
  if (!client || Object.keys(pending).length === 0) return;
  const qc = client;
  const body = pending;
  pending = {};
  inflight = { ...inflight, ...body };
  const done = () => {
    for (const k of Object.keys(body)) if (inflight[k] === body[k]) delete inflight[k];
  };
  api.updatePrefs(body).then(
    (saved) => {
      done();
      failures = 0;
      // Lo que el usuario haya cambiado mientras tanto sigue por encima (va en `pending`).
      qc.setQueryData<Prefs>(keys.prefs, { ...saved, ...inflight, ...pending });
    },
    (e: unknown) => {
      done();
      // Un tropiezo del servidor no deshace lo que se acaba de elegir: se vuelve a intentar sin soltarlo.
      const rejected = e instanceof ApiError && e.status >= 400 && e.status < 500;
      if (!rejected && failures < RETRY_MS.length) {
        const current = Object.entries(body).filter(([k, v]) => latest[k] === v);
        if (!current.length) return;
        pending = { ...Object.fromEntries(current), ...pending };
        timer ??= setTimeout(flush, RETRY_MS[failures++]);
        return;
      }
      failures = 0;
      void qc.invalidateQueries({ queryKey: keys.prefs });
      if (!rejected) toast('No se han podido guardar los últimos cambios de orden o filtros.', { kind: 'error' });
    },
  );
}

function queue(qc: QueryClient, key: string, value: unknown) {
  client = qc;
  pending[key] = value;
  latest[key] = value;
  clearTimeout(timer);
  timer = setTimeout(flush, SEND_DELAY_MS);
}

if (typeof window !== 'undefined') {
  // Al cerrar o cambiar de app se manda ya lo que quede.
  window.addEventListener('pagehide', flush);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') flush();
  });
}

function readLocal(key: string): unknown {
  try {
    const raw = localStorage.getItem(key);
    if (raw == null) return undefined;
    try {
      return JSON.parse(raw) as unknown;
    } catch {
      return raw; // texto suelto de versiones anteriores
    }
  } catch {
    return undefined;
  }
}

function writeLocal(key: string, value: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify(value));
    // Lo tocado en la demo no es de ninguna cuenta: al entrar no se sube (ver `claimLocalPrefs`).
    if (DEMO) localStorage.setItem(LOCAL_OWNER, DEMO_OWNER);
  } catch {
    /* sin almacenamiento: queda en la cuenta */
  }
}

/** Lo que vale ahora la preferencia: lo aún sin guardar, lo de la cuenta, lo de este navegador o el valor de serie. */
function pick<T>(server: Prefs | undefined, loaded: boolean, local: unknown, key: string, fallback: T, valid: (v: unknown) => boolean): T {
  if (key in pending) return pending[key] as T;
  if (key in inflight) return inflight[key] as T;
  const hasServer = loaded && server != null && key in server;
  if (hasServer) return valid(server[key]) ? (server[key] as T) : fallback;
  return local !== undefined && valid(local) ? (local as T) : fallback;
}

/** Lo que se guarda en la cuenta (el resto de claves del navegador son de cada dispositivo). */
const SYNCED_PREFIXES = ['watchlist.velas.', 'watchlist.orden.', 'watchlist.filtros.', 'watchlist.cartera.orden.'];
const SYNCED_KEYS = new Set([
  'cartera.filtros', 'watchlist.ficha.movil', 'watchlist.evolucion.indice', 'watchlist.detalle.vista',
  'watchlist.cartera.reparto', 'watchlist.cartera.evolucion', 'watchlist.cartera.detalle.pestana', 'watchlist.cartera.detalle.resumen',
  'watchlist.cartera.columnaMovil', 'watchlist.cartera.etiquetas',
]);
export const isSyncedKey = (key: string) => SYNCED_KEYS.has(key) || SYNCED_PREFIXES.some((p) => key.startsWith(p));

/** De quién son las copias locales: el id de la cuenta que las dejó, o `demo`. */
export const LOCAL_OWNER = 'watchlist.preferencias.cuenta';
const DEMO_OWNER = 'demo';

/**
 * Antes de usar las copias locales con una cuenta. Si son de otra cuenta (quien entró antes en este navegador) o de
 * la demo, se tiran: si no, al entrar subían a la cuenta nueva como si fueran suyas. Si son de la misma, se quedan y
 * suben como siempre (así el móvil ve los indicadores del ordenador). Las que se guardaron antes de anotar de quién
 * son se dan por de esta cuenta: es lo normal (un navegador, una persona) y es lo que se hacía.
 */
export function claimLocalPrefs(account: string) {
  try {
    const owner = localStorage.getItem(LOCAL_OWNER);
    if (owner !== null && owner !== account) {
      const keys: string[] = [];
      for (let i = 0; i < localStorage.length; i++) {
        const key = localStorage.key(i);
        if (key && isSyncedKey(key)) keys.push(key);
      }
      keys.forEach((key) => localStorage.removeItem(key));
    }
    localStorage.setItem(LOCAL_OWNER, account);
  } catch {
    /* sin almacenamiento: no hay copias */
  }
}

/**
 * Al entrar: lo que este navegador tenía guardado de antes y la cuenta aún no tiene, sube de una vez. Así el
 * móvil ve los indicadores del ordenador sin tener que abrir antes un gráfico en el ordenador. Solo después de
 * `claimLocalPrefs`: lo que quede en el navegador es de esta cuenta.
 */
export function uploadLocalPrefs(qc: QueryClient, server: Prefs) {
  try {
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (!key || !isSyncedKey(key) || key in server || key in pending) continue;
      const value = readLocal(key);
      if (value !== undefined && value !== null) queue(qc, key, value);
    }
  } catch {
    /* sin almacenamiento: nada que subir */
  }
}

/** Preferencias de la cuenta (llegan con el arranque conjunto; se vuelven a pedir al volver a la app). */
export const usePrefs = () => useQuery({ queryKey: keys.prefs, queryFn: api.prefs, staleTime: 30_000 });

/**
 * Como `useState`, pero guardado en la cuenta. `valid` descarta lo que no se entienda (otra versión, datos
 * corruptos) y se usa `fallback`. La primera vez, lo que este navegador ya tenía guardado se sube a la cuenta.
 */
export function useAccountPref<T>(key: string, fallback: T, valid: (v: unknown) => boolean) {
  const qc = useQueryClient();
  const { data: server, isSuccess } = usePrefs();
  const local = useMemo(() => readLocal(key), [key]);
  const hasServer = isSuccess && server != null && key in server;
  const fromServer = hasServer ? server[key] : undefined;

  const value = pick(server, isSuccess, local, key, fallback, valid);

  // Lo de este navegador sube a la cuenta si la cuenta aún no tiene nada para esta clave. Se vuelve a leer ahora:
  // si era de otra cuenta, `claimLocalPrefs` lo ha borrado después de pintar.
  useEffect(() => {
    const now = readLocal(key);
    if (isSuccess && server != null && !(key in server) && !(key in pending) && now !== undefined && valid(now)) {
      queue(qc, key, now);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isSuccess, key]);

  // La copia del navegador sigue a la de la cuenta (la leen partes que no son React, como la precarga de velas).
  useEffect(() => {
    if (hasServer && valid(fromServer) && JSON.stringify(readLocal(key)) !== JSON.stringify(fromServer)) writeLocal(key, fromServer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [hasServer, fromServer, key]);

  const set = useCallback(
    (update: T | ((prev: T) => T)) => {
      // Con una función, parte de lo último puesto (aunque aún no se haya pintado): varios cambios seguidos se suman.
      const next = typeof update === 'function'
        ? (update as (prev: T) => T)(pick(qc.getQueryData<Prefs>(keys.prefs), qc.getQueryState(keys.prefs)?.status === 'success', readLocal(key), key, fallback, valid))
        : update;
      writeLocal(key, next);
      void qc.cancelQueries({ queryKey: keys.prefs });
      qc.setQueryData<Prefs>(keys.prefs, (prev) => ({ ...(prev ?? {}), [key]: next }));
      queue(qc, key, next);
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [qc, key],
  );
  return [value, set] as const;
}
