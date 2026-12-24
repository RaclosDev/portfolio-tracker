import { useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useMemo, useSyncExternalStore } from 'react';
import { api, ApiError, AUTH_CHANGED, DEMO, type Prefs } from '../api/client.ts';
import { keys } from '../api/hooks.ts';
import { toast } from '../components/feedback.tsx';
import { trackSaving } from './saving.ts';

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
/** Cuenta que ha elegido lo pendiente: a otra que entre en este navegador no se le manda. */
let owner: string | null = null;
let timer: ReturnType<typeof setTimeout> | undefined;
let client: QueryClient | null = null;
/** Cuánto se espera antes de cada nuevo intento (después, siempre lo último). */
const RETRY_MS = [5_000, 20_000, 60_000];
/** Intentos seguidos sin guardar. */
let tries = 0;
/** Veces seguidas que el servidor ha contestado con un fallo suyo: tras estas se deja y se avisa. */
let broken = 0;
const MAX_BROKEN = 3;

const listeners = new Set<() => void>();
const subscribe = (listener: () => void) => {
  listeners.add(listener);
  return () => { listeners.delete(listener); };
};
const changed = () => listeners.forEach((listener) => listener());

/** Lo elegido en esta sesión que el servidor aún no ha confirmado. */
const unsent = (key: string) => (key in pending ? pending[key] : inflight[key]);
trackSaving(() => Object.keys(pending).length + Object.keys(inflight).length > 0);

const account = () => (DEMO ? DEMO_OWNER : localStorage.getItem(AUTH_CHANGED));

function flush() {
  clearTimeout(timer);
  timer = undefined;
  if (!client || Object.keys(pending).length === 0) return;
  // Se está cambiando de cuenta en otra pestaña: esta se va a recargar.
  if (owner !== account()) return later();
  const body = pending;
  pending = {};
  send(client, body);
}

function later() {
  timer ??= setTimeout(flush, RETRY_MS[Math.min(tries++, RETRY_MS.length - 1)]);
}

/** Repetirlo no arregla nada: datos no válidos, tope de la cuenta… */
const isRejected = (status: number) => status >= 400 && status < 500 && ![401, 408, 429].includes(status);

function send(qc: QueryClient, body: Prefs) {
  inflight = { ...inflight, ...body };
  const done = () => {
    for (const k of Object.keys(body)) if (inflight[k] === body[k]) delete inflight[k];
  };
  api.updatePrefs(body).then(
    (saved) => {
      done();
      tries = broken = 0;
      // Una lectura que salió antes traería lo de antes. Lo que se haya cambiado mientras tanto sigue por encima.
      void qc.cancelQueries({ queryKey: keys.prefs });
      qc.setQueryData<Prefs>(keys.prefs, { ...saved, ...inflight, ...pending });
      changed();
    },
    (e: unknown) => {
      done();
      const status = e instanceof ApiError ? e.status : 0;
      const current = Object.fromEntries(Object.entries(body).filter(([k, v]) => latest[k] === v));
      const names = Object.keys(current);
      if (isRejected(status)) {
        // Si iban varias juntas, de una en una: solo se descarta la que el servidor no admite.
        if (Object.keys(body).length > 1) return names.forEach((k) => send(qc, { [k]: current[k] }));
      } else if (status < 500 || ++broken <= MAX_BROKEN) {
        // Sin red (o con la sesión caducada) lo elegido sigue pendiente lo que haga falta.
        pending = { ...current, ...pending };
        if (names.length) later();
        return changed();
      }
      broken = 0;
      void qc.invalidateQueries({ queryKey: keys.prefs });
      changed();
      if (status >= 500) toast('No se han podido guardar los últimos cambios de orden o filtros.', { kind: 'error' });
    },
  );
}

function queue(qc: QueryClient, key: string, value: unknown) {
  client = qc;
  if (owner !== account()) {
    pending = {};
    owner = account();
  }
  pending[key] = value;
  latest[key] = value;
  clearTimeout(timer);
  timer = setTimeout(flush, SEND_DELAY_MS);
  changed();
}

if (typeof window !== 'undefined') {
  // Al cerrar o cambiar de app se manda ya lo que quede; al volver, o al volver la red, se prueba sin esperar.
  window.addEventListener('pagehide', flush);
  const retry = () => {
    tries = 0;
    flush();
  };
  window.addEventListener('online', retry);
  document.addEventListener('visibilitychange', retry);
}

function parseLocal(raw: string | null): unknown {
  if (raw == null) return undefined;
  try {
    return JSON.parse(raw) as unknown;
  } catch {
    return raw; // texto suelto de versiones anteriores
  }
}

function rawLocal(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

const readLocal = (key: string) => parseLocal(rawLocal(key));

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
function pick<T>(server: Prefs | undefined, local: unknown, key: string, fallback: T, valid: (v: unknown) => boolean): T {
  const mine = unsent(key);
  if (mine !== undefined) return mine as T;
  if (server && key in server) return valid(server[key]) ? (server[key] as T) : fallback;
  return local !== undefined && valid(local) ? (local as T) : fallback;
}

/** Lo que se guarda en la cuenta (el resto de claves del navegador son de cada dispositivo). */
const SYNCED_PREFIXES = ['watchlist.velas.', 'watchlist.orden.', 'watchlist.filtros.', 'watchlist.cartera.orden.'];
const SYNCED_KEYS = new Set([
  'cartera.filtros', 'cartera.dividendos.ocultos', 'cartera.splits.ocultos', 'watchlist.ficha.movil', 'watchlist.evolucion.indice', 'watchlist.detalle.vista',
  'watchlist.cartera.reparto', 'watchlist.cartera.evolucion', 'watchlist.cartera.detalle.pestana', 'watchlist.cartera.detalle.resumen',
  'watchlist.cartera.columnaMovil', 'watchlist.cartera.etiquetas',
]);
export const isSyncedKey = (key: string) => SYNCED_KEYS.has(key) || SYNCED_PREFIXES.some((p) => key.startsWith(p));

/** De quién son las copias locales: el id de la cuenta que las dejó, o `demo`. */
export const LOCAL_OWNER = 'watchlist.preferencias.cuenta';
const DEMO_OWNER = 'demo';

/**
 * Fuera las copias locales. También al restaurar una copia de seguridad: mandan las preferencias que trae, y lo que ella
 * no tenía volvía a subir desde este navegador.
 */
export function dropLocalPrefs() {
  try {
    const keys: string[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const key = localStorage.key(i);
      if (key && isSyncedKey(key)) keys.push(key);
    }
    keys.forEach((key) => localStorage.removeItem(key));
  } catch {
    /* sin almacenamiento: no hay copias */
  }
}

/**
 * Antes de usar las copias locales con una cuenta. Si son de otra cuenta (quien entró antes en este navegador) o de
 * la demo, se tiran: si no, al entrar subían a la cuenta nueva como si fueran suyas. Si son de la misma, se quedan y
 * suben como siempre (así el móvil ve los indicadores del ordenador). Las que se guardaron antes de anotar de quién
 * son se dan por de esta cuenta: es lo normal (un navegador, una persona) y es lo que se hacía.
 */
export function claimLocalPrefs(account: string) {
  try {
    const owner = localStorage.getItem(LOCAL_OWNER);
    if (owner !== null && owner !== account) dropLocalPrefs();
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
  // Lo último que se sabe de la cuenta, aunque la última lectura haya fallado (sin red).
  const { data: server } = usePrefs();
  const loaded = server !== undefined;
  const read = () => unsent(key);
  const mine = useSyncExternalStore(subscribe, read, read);
  const known = mine !== undefined ? mine : server?.[key];
  const raw = known === undefined ? rawLocal(key) : null;
  const local = useMemo(() => parseLocal(raw), [raw]);

  const value = pick(server, local, key, fallback, valid);

  // Lo de este navegador sube a la cuenta si la cuenta aún no tiene nada para esta clave. Se vuelve a leer ahora:
  // si era de otra cuenta, `claimLocalPrefs` lo ha borrado después de pintar.
  useEffect(() => {
    const now = readLocal(key);
    if (server && !(key in server) && unsent(key) === undefined && now !== undefined && valid(now)) {
      queue(qc, key, now);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [loaded, key]);

  // La copia del navegador sigue a la de la cuenta (la leen partes que no son React, como la precarga de velas).
  useEffect(() => {
    if (known !== undefined && valid(known) && JSON.stringify(readLocal(key)) !== JSON.stringify(known)) writeLocal(key, known);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [known, key]);

  const set = useCallback(
    (update: T | ((prev: T) => T)) => {
      // Con una función, parte de lo último puesto (aunque aún no se haya pintado): varios cambios seguidos se suman.
      const next = typeof update === 'function'
        ? (update as (prev: T) => T)(pick(qc.getQueryData<Prefs>(keys.prefs), readLocal(key), key, fallback, valid))
        : update;
      writeLocal(key, next);
      // Una lectura en camino traería lo de antes; la primera se deja llegar, que aún no se sabe nada de la cuenta.
      if (qc.getQueryData(keys.prefs)) void qc.cancelQueries({ queryKey: keys.prefs });
      // Sin saber aún lo de la cuenta no se inventa: parecería que no tiene nada más. Se ve por lo pendiente.
      qc.setQueryData<Prefs>(keys.prefs, (prev) => prev && { ...prev, [key]: next });
      queue(qc, key, next);
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [qc, key],
  );
  return [value, set] as const;
}
