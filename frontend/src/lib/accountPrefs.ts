import { useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useMemo, useSyncExternalStore } from 'react';
import { api, ApiError, AUTH_CHANGED, DEMO, LS_PENDING_PREFS, sessionHinted, type Prefs, type Session } from '../api/client.ts';
import { keys } from '../api/hooks.ts';
import { beforeAsking } from '../api/userData.ts';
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

/** Lo elegido que la cuenta aún no ha confirmado. `at`: cuándo se eligió. */
interface Entry {
  value: unknown;
  at: number;
  /** Lo que la cuenta puede tener sin que nadie más lo haya tocado: lo de antes y lo que se le ha mandado. Sin saberlo, nada. */
  seen?: (string | null)[];
}
interface Stored { account: string; values: Record<string, Entry> }

let entries: Record<string, Entry> = {};
/** Lo que viaja ahora. Va un envío cada vez: con dos a la vez, el primero podía contestar o guardarse el último. */
let sending: Prefs | null = null;
/** Las que iban con una que el servidor no ha admitido: se mandan de una en una. */
let alone = new Set<string>();
/** Guardadas en el navegador: si luego no están, las ha enviado otra pestaña. */
const kept = new Set<string>();
/** Recuperadas de otra visita y aún sin comparar con lo que tiene ahora la cuenta. */
let unchecked = new Set<string>();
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

/** Lo elegido que el servidor aún no ha confirmado. */
const unsent = (key: string) => entries[key]?.value;
export const unsentAll = (): Prefs => Object.fromEntries(Object.entries(entries).map(([k, e]) => [k, e.value]));
trackSaving(() => Object.keys(entries).length > 0, flush);

const account = () => (DEMO ? DEMO_OWNER : localStorage.getItem(AUTH_CHANGED));

/** Texto para comparar: la cuenta puede devolver las claves de un objeto en otro orden. `null`: no lo tiene. */
const text = (value: unknown): string | null => JSON.stringify(value, (_, v: unknown) =>
  v && typeof v === 'object' && !Array.isArray(v) ? Object.fromEntries(Object.entries(v).sort(([a], [b]) => (a < b ? -1 : 1))) : v) ?? null;

/** Lo pendiente que hay en el navegador, si es de quien lo ha elegido aquí. */
function readStored(): Stored | null {
  try {
    const stored = JSON.parse(localStorage.getItem(LS_PENDING_PREFS) ?? 'null') as Stored | null;
    return stored?.values && stored.account === owner && typeof stored.values === 'object' ? stored : null;
  } catch {
    return null;
  }
}

/** Cada pestaña toca solo sus claves. En la demo, o con la sesión cerrada (que lo borra), no se guarda nada. */
function store(edit: (values: Stored['values']) => void) {
  if (DEMO || !owner || owner === 'anonymous' || owner !== account() || !sessionHinted()) return;
  const values = readStored()?.values ?? {};
  edit(values);
  try {
    localStorage.setItem(LS_PENDING_PREFS, JSON.stringify({ account: owner, values } satisfies Stored));
    for (const key of Object.keys(values)) if (values[key] === entries[key]) kept.add(key);
  } catch {
    /* sin hueco: queda pendiente mientras la página siga abierta */
  }
}
const keep = (key: string) => store((values) => { values[key] = entries[key]!; });

function forget(key: string) {
  const entry = entries[key];
  delete entries[key];
  kept.delete(key);
  unchecked.delete(key);
  alone.delete(key);
  if (entry) store((values) => { if (values[key]?.at === entry.at) delete values[key]; });
}

/** Otra pestaña ha podido enviar lo mismo, o cambiarlo después: vale lo último. */
function followOtherTabs(qc: QueryClient) {
  const stored = readStored();
  let gone = false;
  for (const [key, entry] of Object.entries(entries)) {
    const other = stored?.values[key];
    if (stored && !other && kept.has(key)) {
      forget(key);
      gone = true;
    } else if (!other) keep(key);
    else if (other.at > entry.at) entries[key] = other;
  }
  if (!gone) return;
  void qc.invalidateQueries({ queryKey: keys.prefs });
  changed();
}

function flush() {
  clearTimeout(timer);
  timer = undefined;
  const qc = client;
  if (!qc || sending || Object.keys(entries).length === 0) return;
  // Se está cambiando de cuenta en otra pestaña: esta se va a recargar.
  if (owner !== account()) return later();
  if (unchecked.size) return check(qc);
  followOtherTabs(qc);
  const names = Object.keys(entries);
  const one = names.find((k) => alone.has(k));
  if (names.length) send(qc, one ? { [one]: entries[one]!.value } : unsentAll());
}

function later() {
  timer ??= setTimeout(flush, RETRY_MS[Math.min(tries++, RETRY_MS.length - 1)]);
}

/** Repetirlo no arregla nada: datos no válidos, tope de la cuenta… */
const isRejected = (status: number) => status >= 400 && status < 500 && ![401, 408, 429].includes(status);

function send(qc: QueryClient, body: Prefs) {
  sending = body;
  for (const [key, value] of Object.entries(body)) {
    // Si la respuesta se pierde, lo que se encuentre luego en la cuenta puede ser esto.
    const entry = entries[key]!;
    const sent = text(value);
    if (!entry.seen || entry.seen.includes(sent)) continue;
    entry.seen = [...entry.seen, sent];
    keep(key);
  }
  const put = beforeAsking(qc, { own: 1 });
  /** Las que no se han vuelto a cambiar mientras viajaban. */
  const same = () => Object.keys(body).filter((k) => k in entries && entries[k]!.value === body[k]);
  api.updatePrefs(body).then(
    (saved) => {
      sending = null;
      tries = broken = 0;
      const done = same();
      done.forEach(forget);
      for (const k of Object.keys(body)) if (k in entries) { entries[k]!.seen = [text(body[k])]; keep(k); }
      // Una lectura que salió antes traería lo de antes. Lo que se haya cambiado mientras tanto sigue por encima.
      void qc.cancelQueries({ queryKey: keys.prefs });
      // Con otro guardado cruzado (el efectivo), lo demás de la respuesta puede ser de antes: solo lo de aquí.
      if (!put(keys.prefs, { ...saved, ...unsentAll() }).put) {
        qc.setQueryData<Prefs>(keys.prefs, (prev) => prev && { ...prev, ...body, ...unsentAll() });
      }
      changed();
      if (timer === undefined) flush();
    },
    (e: unknown) => {
      sending = null;
      const status = e instanceof ApiError ? e.status : 0;
      const names = same();
      if (isRejected(status)) {
        // Si iban varias juntas, de una en una: solo se descarta la que el servidor no admite.
        if (Object.keys(body).length > 1) {
          alone = new Set(names);
          return flush();
        }
      } else if (status < 500 || ++broken <= MAX_BROKEN) {
        // Sin red (o con la sesión caducada) lo elegido sigue pendiente lo que haga falta.
        return later();
      }
      broken = 0;
      names.forEach(forget);
      void qc.invalidateQueries({ queryKey: keys.prefs });
      changed();
      if (status >= 500) toast('No se han podido guardar los últimos cambios de orden o filtros.', { kind: 'error' });
      if (timer === undefined) flush();
    },
  );
}

/** `before`: las preferencias de la cuenta antes de este cambio, si se saben. */
function queue(qc: QueryClient, key: string, value: unknown, before: Prefs | undefined) {
  client = qc;
  if (owner !== account()) disown();
  owner = account();
  entries[key] = { value, at: Date.now(), seen: entries[key]?.seen ?? (before && [text(before[key])]) };
  unchecked.delete(key);
  keep(key);
  clearTimeout(timer);
  timer = setTimeout(flush, SEND_DELAY_MS);
  changed();
}

/** Lo pendiente en esta página es de otra cuenta: aquí se olvida (lo suyo guardado no se toca). */
function disown() {
  entries = {};
  kept.clear();
  unchecked.clear();
  alone.clear();
}

/** Al restaurar una copia de seguridad: lo elegido antes y aún sin enviar la pisaría. */
export function discardPending() {
  Object.keys(entries).forEach(forget);
  changed();
}

/** Al abrir: lo que quedó sin enviar en este navegador, si es de esta cuenta. Se ve ya; se envía tras `settlePending`. */
export function restorePending(qc: QueryClient, id: string) {
  if (DEMO || owner === id) return;
  disown();
  client = qc;
  owner = id;
  const stored = readStored();
  // Lo que dejó otra cuenta se borra, como sus demás copias.
  if (!stored) return localStorage.removeItem(LS_PENDING_PREFS);
  for (const [key, entry] of Object.entries(stored.values)) {
    if (!isSyncedKey(key) || typeof entry?.at !== 'number') continue;
    entries[key] = entry;
    kept.add(key);
    unchecked.add(key);
  }
  if (!unchecked.size) return;
  changed();
  later();
}

/**
 * Lo recuperado de otra visita, ante lo que la cuenta tiene ahora. Si sigue como se dejó, se envía. Si alguien lo ha
 * cambiado desde entonces (otro dispositivo), se queda lo de la cuenta: no se sabe cuál es más nuevo, y lo de la cuenta
 * ya se está usando en los demás. Lo que se elige con la app abierta se envía siempre.
 */
export function settlePending(qc: QueryClient, server: Prefs) {
  if (!unchecked.size) return;
  const from = [...unchecked];
  unchecked = new Set();
  for (const key of from) {
    const entry = entries[key];
    if (!entry) continue;
    const now = text(server[key]);
    if (now === text(entry.value) || (entry.seen && !entry.seen.includes(now))) forget(key);
  }
  client = qc;
  changed();
  flush();
}

/** El arranque conjunto no ha llegado a compararlo (sin red): se pregunta antes de enviar, y solo con la sesión de esa cuenta. */
function check(qc: QueryClient) {
  if (qc.getQueryData<Session>(['session'])?.user?.id !== owner) return later();
  const put = beforeAsking(qc);
  api.prefs().then((server) => {
    put(keys.prefs, server);
    settlePending(qc, server);
  }, later);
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
  'cartera.filtros', 'watchlist.ficha.movil', 'watchlist.evolucion.indice', 'watchlist.detalle.vista',
  'watchlist.cartera.reparto', 'watchlist.cartera.evolucion', 'watchlist.cartera.detalle.pestana', 'watchlist.cartera.detalle.resumen',
  'watchlist.cartera.columnaMovil', 'watchlist.cartera.etiquetas', 'cartera.dividendos.ocultos', 'cartera.splits.ocultos',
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
      if (!key || !isSyncedKey(key) || key in server || key in entries) continue;
      const value = readLocal(key);
      if (value !== undefined && value !== null) queue(qc, key, value, server);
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
      queue(qc, key, now, server);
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
      const before = qc.getQueryData<Prefs>(keys.prefs);
      // Una lectura en camino traería lo de antes; la primera se deja llegar, que aún no se sabe nada de la cuenta.
      if (before) void qc.cancelQueries({ queryKey: keys.prefs });
      // Sin saber aún lo de la cuenta no se inventa: parecería que no tiene nada más. Se ve por lo pendiente.
      qc.setQueryData<Prefs>(keys.prefs, (prev) => prev && { ...prev, [key]: next });
      queue(qc, key, next, before);
    },
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [qc, key],
  );
  return [value, set] as const;
}
