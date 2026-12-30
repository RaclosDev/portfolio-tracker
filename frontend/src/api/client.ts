import { VISITED_LIST_ID } from '@/shared';
import { forgetPushAccount, rememberPushAccount } from '../lib/pushAccount.ts';
import { createDrawingsVersions } from './drawingsVersion.ts';
import { parseBody, shapes } from './responseBody.ts';
import { noteSave } from './userData.ts';
import type {
  TouchedOrder,
  AlertRecord,
  AnalystTargets,
  Backup,
  Candle,
  IntradayInterval,
  ChartDrawing,
  CarteraImport,
  CarteraView,
  PortfolioQuotes,
  FundComposition,
  HoldingDividends,
  PendingSplit,
  PortfolioHistory,
  Instrument,
  InstrumentInput,
  InstrumentPatch,
  Operation,
  OperationInput,
  HistoryRange,
  ImportRow,
  PricePoint,
  Item,
  ItemInput,
  ItemPatch,
  Quote,
  Settings,
  InstrumentHit,
  Listing,
  SymbolSearchResult,
  WatchList,
  WatchlistView,
  VisitedSymbol,
} from '@/shared';

export const SESSION_LOST = 'watchlist:sin-sesion';
export const AUTH_CHANGED = 'watchlist.auth-changed';
/** Prefijo de `AUTH_CHANGED` mientras no se sabe de quién es la sesión nueva (las cuentas también son UUID). */
export const SESSION_MOVED = 'cambio:';
/** Última primera pantalla recibida (ver `api/bootstrap.ts`); se borra al perder la sesión. */
export const LS_SNAPSHOT = 'watchlist.primeraPantalla';
/** Última gráfica de Evolución (ver `api/savedHistory.ts`); se borra con la anterior. */
export const LS_HISTORY = 'watchlist.evolucion';
/** La misma, con el filtro de Cartera puesto (se guarda en la cuenta, así que es la que ve al entrar quien lo usa). */
export const LS_HISTORY_FILTERED = 'watchlist.evolucion.filtrada';
/** Preferencias elegidas y aún sin guardar en la cuenta (ver `lib/accountPrefs.ts`); se borra con las anteriores. */
export const LS_PENDING_PREFS = 'watchlist.preferencias.pendientes';
/** Dibujos del gráfico aún sin guardar en la cuenta (ver `features/watchlist/drawingsPending.ts`); se borra con las anteriores. */
export const LS_PENDING_DRAWINGS = 'watchlist.dibujos.pendientes';
/** Últimos dividendos y composición de los fondos (ver `api/lastSeen.ts`); se borra con las anteriores. */
export const LS_SEEN = 'watchlist.visto';
/** Valores vinculados a mano al importar (ver `features/cartera/importLinks.ts`); se borra con las anteriores. */
export const LS_IMPORT_LINKS = 'watchlist.importar.vinculos';

/** Al salir: lo guardado en este navegador para pintar antes (primera pantalla, Evolución, velas de `savedCandles.ts` y logos de `lib/logos.ts`: dicen qué valores se siguen). */
export function forgetSavedData() {
  localStorage.removeItem(LS_SNAPSHOT);
  localStorage.removeItem(LS_HISTORY);
  localStorage.removeItem(LS_HISTORY_FILTERED);
  localStorage.removeItem(LS_SEEN);
  localStorage.removeItem(LS_IMPORT_LINKS);
  localStorage.removeItem(LS_PENDING_PREFS);
  localStorage.removeItem(LS_PENDING_DRAWINGS);
  localStorage.removeItem('logo-isin');
  try {
    indexedDB.deleteDatabase('cartera-velas');
    indexedDB.deleteDatabase('cartera-logos');
  } catch {
    /* sin almacenamiento (o bloqueado) no hay nada guardado, y salir no puede fallar por esto */
  }
}

export function reloadSession(to = '/') {
  localStorage.setItem(AUTH_CHANGED, SESSION_MOVED + crypto.randomUUID());
  window.location.replace(to);
}

export interface PushDevice {
  id: number;
  label: string | null;
  createdAt: string;
  lastOkAt: string | null;
  endpointHost: string;
}

export interface SnapshotInfo {
  id: number;
  createdAt: string;
  reason: string;
  items: number;
  operations: number;
}

export interface Issue { path: string; message: string }

/** La API manda cada fallo de validación como «campo: mensaje» (en una operación, «operation · campo: mensaje»); la demo, ya separado. */
const toIssue = (issue: string | Issue): Issue => {
  if (typeof issue !== 'string') return issue;
  const [, path = '', message = issue] = /^(?:(?:operation|instrument) · )?([\w.[\]]+): (.*)$/s.exec(issue) ?? [];
  return { path, message };
};

export class ApiError extends Error {
  constructor(
    public status: number,
    message: string,
    public issues?: Issue[],
  ) {
    super(message);
  }
}

/** En `/demo` la app funciona con datos ficticios en el navegador y no llama al servidor. */
export const DEMO = window.location.pathname.startsWith('/demo');

/**
 * Sesión: el access token (JWT de 15 min) vive solo en memoria; el refresh token, en una cookie HttpOnly que el
 * navegador manda únicamente a /api/auth/session. Al arrancar y ante un 401 se pide uno nuevo, de uno en uno.
 * La marca de localStorage solo indica que hay sesión, para no pedir un refresco que va a fallar.
 */
const SESSION_HINT = 'cartera.session';
/** ¿Hay una sesión apuntada en este navegador? Sin ella, al arrancar solo se pide la configuración del acceso. */
export const sessionHinted = () => localStorage.getItem(SESSION_HINT) !== null;
let accessToken: string | null = null;
let refreshing: Promise<boolean> | null = null;
/** La sesión se ha perdido con la app abierta: no se pide nada más hasta volver a entrar (aquí o en otra pestaña). */
let sessionLost = false;
/** Usuario que llegó con el último token: así arrancar no espera a pedir `/api/users/me`. */
let tokenUser: SessionUser | null = null;
/**
 * La primera cuenta de esta página. Con otra, la página se recarga (ver Gate), pero hasta entonces la cookie ya puede ser
 * de quien ha entrado en otra pestaña: lo que se guarde aquí no puede acabar en su cuenta.
 */
let pageAccount: string | null = null;
let tokenAccount: string | null = null;

interface TokenResponse { accessToken: string; user?: SessionUser | null }

function setAccessToken(token: string | null, user: SessionUser | null = null) {
  accessToken = token;
  tokenUser = token ? user : null;
  if (token && user) {
    tokenAccount = user.id;
    pageAccount ??= user.id;
  }
  if (token) {
    sessionLost = false;
    localStorage.setItem(SESSION_HINT, '1');
    // El service worker solo enseña los avisos de la cuenta con la sesión abierta en este navegador.
    if (user && !DEMO) void rememberPushAccount(user.id);
  } else {
    localStorage.removeItem(SESSION_HINT);
    forgetSavedData();
    if (!DEMO) void forgetPushAccount();
  }
}

/** Lo que espera una lectura, como mucho (el histórico de una cartera grande con las fuentes frías tarda). */
const READ_TIMEOUT_MS = 45_000;
const REFRESH_TIMEOUT_MS = 20_000;
/** Guardar tiene el mismo tope; importar o restaurar una cuenta entera puede tardar minutos y no se corta antes. */
const WRITE_TIMEOUT_MS = 45_000;
const LONG_WRITE_TIMEOUT_MS = 10 * 60_000;
const LONG_WRITE = /^\/api\/(backup|portfolio\/import|snapshots\/\d+\/restore|lists\/\d+\/import)$/;

const timeoutFor = (method: string, url: string) =>
  method === 'GET' ? READ_TIMEOUT_MS : LONG_WRITE.test(url) ? LONG_WRITE_TIMEOUT_MS : WRITE_TIMEOUT_MS;

/**
 * Una escritura que se queda sin respuesta (tiempo agotado, corte, un proxy con su 502) puede haberse guardado: el
 * mensaje no lo afirma ni lo niega. `status` 0: no hubo respuesta del servidor.
 */
const UNCONFIRMED = 'Se ha cortado la conexión y no se sabe si se ha guardado. Compruébalo antes de repetirlo.';
export const isUnconfirmed = (error: unknown) => error instanceof ApiError && error.message === UNCONFIRMED;
const NOT_SENT = 'Sin conexión: no se ha guardado.';
/** Cualquier escritura que salió y se quedó sin respuesta: también cambiar o borrar puede haberse hecho. */
export const isUnanswered = (error: unknown) => error instanceof ApiError && error.status === 0 && error.message !== NOT_SENT;

/** No guardan nada: «no se sabe si se ha guardado» o «no se pudo borrar» no dicen lo que se hacía. Quien llama tiene su texto. */
const OWN_TEXT = /^\/api\/(auth\/|users\/me\/(sessions|delete)$|push\/test$|alerts\/check$)/;

function writeError(error: unknown, method: string, url: string, offline: boolean): unknown {
  if (method === 'GET' || OWN_TEXT.test(url) || error instanceof ApiError) return error;
  // Sin red desde antes de enviar no ha salido nada.
  if (offline) return new ApiError(0, NOT_SENT);
  // Cambiar o borrar lo que ya existe se puede repetir sin miedo: solo un alta podría quedar dos veces.
  return new ApiError(0, method === 'POST' ? UNCONFIRMED : `No se pudo ${method === 'DELETE' ? 'borrar' : 'guardar'}. Vuelve a intentarlo.`);
}

/** Borrar lo que ya no está: se borró antes y se perdió la respuesta. Es lo que se pedía. */
const ifStillThere = (e: unknown) => { if (!(e instanceof ApiError && e.status === 404)) throw e; };

/** Pide un access token con la cookie. Falso si no hay sesión; lanza si no hay conexión. */
function refreshAccessToken(): Promise<boolean> {
  refreshing ??= (async () => {
    try {
      const res = await fetch('/api/auth/session/refresh', {
        method: 'POST', credentials: 'same-origin', signal: AbortSignal.timeout(REFRESH_TIMEOUT_MS),
      });
      if (res.ok) {
        const t = (await res.json()) as TokenResponse;
        setAccessToken(t.accessToken, t.user);
        return true;
      }
      if (res.status === 401) { setAccessToken(null); return false; }
      throw new ApiError(res.status, `Error ${res.status}`);
    } finally {
      refreshing = null;
    }
  })();
  return refreshing;
}

const isAuthRoute = (url: string) => url.startsWith('/api/auth/');

async function send(method: string, url: string, body?: unknown, isForm = false, extra?: Record<string, string>): Promise<Response> {
  if (method !== 'GET' && !isAuthRoute(url) && tokenAccount !== pageAccount) throw new ApiError(401, 'Has entrado con otra cuenta en otra pestaña: no se ha guardado. Recarga la página.');
  if (DEMO) return (await import('../demo/backend.ts')).demoFetch(method, url, body);
  const headers: Record<string, string> = { ...extra };
  if (body !== undefined && !isForm) headers['Content-Type'] = 'application/json';
  if (accessToken && !isAuthRoute(url)) headers.Authorization = `Bearer ${accessToken}`;
  return fetch(url, {
    method,
    headers,
    credentials: 'same-origin',
    // Nada espera sin límite a una red que no contesta: «Guardando…» se quedaba para siempre.
    signal: AbortSignal.timeout(timeoutFor(method, url)),
    // Las preferencias se mandan también al cerrar la página: sin esto, el navegador corta la petición.
    keepalive: url === '/api/prefs' && method === 'PATCH' && document.visibilityState === 'hidden',
    body: body === undefined ? undefined : isForm ? (body as FormData) : JSON.stringify(body),
  });
}

/** Petición autenticada que devuelve la respuesta tal cual (para descargas). */
export async function authorizedFetch(method: string, url: string, body?: unknown, extra?: Record<string, string>): Promise<Response> {
  // Desde ya, no cuando salga: antes puede tener que renovar la sesión, y lo cambiado ya está en pantalla.
  const answered = noteSave(method, url);
  try {
    return await fetchSignedIn(method, url, body, extra);
  } finally {
    answered();
  }
}

async function fetchSignedIn(method: string, url: string, body?: unknown, extra?: Record<string, string>): Promise<Response> {
  // Con la sesión perdida, la pantalla que sigue debajo del aviso (ver Gate) no insiste cada dos segundos.
  if (sessionLost && !isAuthRoute(url) && !localStorage.getItem(SESSION_HINT)) throw new ApiError(401, 'La sesión ha caducado. Vuelve a entrar.');
  if (!DEMO && !accessToken && !isAuthRoute(url) && localStorage.getItem(SESSION_HINT)) await refreshAccessToken();
  let res = await send(method, url, body, false, extra);
  if (!DEMO && res.status === 401 && !isAuthRoute(url) && await refreshAccessToken()) res = await send(method, url, body, false, extra);
  // Sesión caducada o cerrada en otro sitio: la app vuelve a la pantalla de entrada.
  if (res.status === 401 && !isAuthRoute(url)) {
    sessionLost = !DEMO;
    window.dispatchEvent(new Event(SESSION_LOST));
  }
  return res;
}

/** Descarga un fichero de la API con la sesión; el nombre sale de Content-Disposition si lo hay. */
export async function downloadFile(url: string, fallbackName: string): Promise<void> {
  const res = await authorizedFetch('GET', url);
  if (!res.ok) throw new ApiError(res.status, `Error ${res.status}`);
  const name = /filename="?([^";]+)"?/.exec(res.headers.get('Content-Disposition') ?? '')?.[1] ?? fallbackName;
  const href = URL.createObjectURL(await res.blob());
  const link = Object.assign(document.createElement('a'), { href, download: name });
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(href), 0);
}

/**
 * Las horas del servidor, en la hora de este aparato: con el reloj cambiado, unos precios recién llegados salían de hace
 * rato (o de mañana). Solo si se nota: lo que tarda en llegar la respuesta no es un reloj cambiado.
 */
function toLocalClock(data: unknown, headers: Headers) {
  const ahead = Date.now() - Date.parse(headers.get('Date') ?? '');
  if (!(Math.abs(ahead) > 30_000)) return;
  const all = data as Partial<Bootstrap> | null;
  for (const part of [all, all?.portfolio, all?.watchlist] as (Record<string, unknown> | null | undefined)[]) {
    for (const key of ['generatedAt', 'throttledUntil']) {
      if (typeof part?.[key] === 'string') part[key] = new Date(Date.parse(part[key]) + ahead).toISOString();
    }
  }
}

async function requestWithHeaders<T>(
  method: string, url: string, body?: unknown, extra?: Record<string, string>, check?: (data: unknown) => boolean,
): Promise<{ data: T; headers: Headers }> {
  const offline = typeof navigator !== 'undefined' && navigator.onLine === false;
  let res: Response;
  let text: string;
  try {
    res = await authorizedFetch(method, url, body, extra);
    if (res.status === 204) return { data: undefined as T, headers: res.headers };
    text = await res.text();
  } catch (error) {
    throw writeError(error, method, url, offline);
  }
  // Un 200 que no es JSON (la página de acceso de una wifi) o sin la forma esperada es un error: antes entraba
  // como `{}` y la pantalla se rompía después (ver `api/responseBody.ts`).
  const parsed = parseBody(text, res.ok, check);
  if (!parsed.ok) throw new ApiError(res.status, parsed.message);
  const data = parsed.data as { error?: string; issues?: (string | Issue)[] };
  if (!res.ok) {
    if (!data.error && res.status >= 500) throw writeError(new Error(`Error ${res.status}`), method, url, false);
    throw new ApiError(res.status, data.error ?? (res.status === 429 ? 'Demasiados intentos. Espera un momento.' : `Error ${res.status}`), data.issues?.map(toIssue));
  }
  toLocalClock(data, res.headers);
  return { data: data as T, headers: res.headers };
}

async function request<T>(method: string, url: string, body?: unknown, check?: (data: unknown) => boolean): Promise<T> {
  return (await requestWithHeaders<T>(method, url, body, undefined, check)).data;
}

export interface AuthConfig { googleClientId: string | null; registrationEnabled: boolean }
export interface SessionUser { id: string; email: string; googleLinked: boolean; hasPassword?: boolean }
export interface Session extends AuthConfig { authenticated: boolean; user: SessionUser | null }

export interface Bootstrap {
  settings: Settings;
  lists: WatchList[];
  visited: VisitedSymbol[];
  touchedOrders: TouchedOrder[];
  listId: number | null;
  watchlist: WatchlistView | null;
  portfolio: CarteraView;
  /** Preferencias de uso de la cuenta (ver `lib/accountPrefs.ts`); las copias antiguas no las traen. */
  prefs?: Prefs;
}

/** Preferencias de uso de la interfaz guardadas en la cuenta: clave → valor (cada pantalla valida lo suyo). */
export type Prefs = Record<string, unknown>;

/** Versión (ETag) de los dibujos de cada valor (ver `api/drawingsVersion.ts`). */
const drawingsVersion = createDrawingsVersions();

async function loadSession(): Promise<Session> {
  // A la vez: la configuración no depende de la sesión.
  const [config, signedIn] = await Promise.all([
    request<AuthConfig>('GET', '/api/auth/config'),
    DEMO || !!accessToken || (!!localStorage.getItem(SESSION_HINT) && refreshAccessToken()),
  ]);
  // El del token solo vale una vez: después (p. ej. tras vincular Google) se pide de nuevo.
  const fromToken = tokenUser;
  tokenUser = null;
  const user = !signedIn ? null : fromToken ?? await request<SessionUser>('GET', '/api/users/me').catch((error: unknown) => {
    if (error instanceof ApiError && error.status === 401) return null;
    throw error;
  });
  return { ...config, authenticated: !!user, user };
}

/** Id de la cuenta que hay ahora en la cookie, sin fiarse del token en memoria (en otra pestaña puede haber entrado otra). */
async function cookieAccount(): Promise<string | null> {
  if (!await refreshAccessToken()) return null;
  const id = tokenUser?.id;
  tokenUser = null;
  return id ?? (await request<SessionUser>('GET', '/api/users/me')).id;
}

async function startSession(url: string, body: unknown) {
  const t = await request<TokenResponse>('POST', url, body);
  setAccessToken(t.accessToken, t.user);
}

/** Reto de WebAuthn del servidor: `options` va tal cual a `navigator.credentials` (ver features/auth/webauthn.ts). */
export interface PasskeyCeremony { requestId: string; options: { publicKey: Record<string, unknown> } }
/** Llave de acceso de la cuenta, tal como se ve en Ajustes. */
export interface PasskeySummary { id: number; name: string; createdAt: string; lastUsedAt: string | null }

/** Un cambio de ajustes: de cada bloque basta con mandar las claves que cambian (las listas van enteras). */
export type SettingsPatch = {
  [K in keyof Settings]?: Settings[K] extends unknown[] ? Settings[K] : Settings[K] extends object ? Partial<Settings[K]> : Settings[K];
};

export const api = {
  health: () => request<{ ok: boolean; version: string }>('GET', '/api/health'),
  /** La primera pantalla en una sola petición (ver `api/bootstrap.ts`). */
  bootstrap: (list: number | null, page: 'lista' | 'cartera') =>
    request<Bootstrap>('GET', `/api/bootstrap?page=${page}${list != null ? `&list=${list}` : ''}`, undefined, shapes.bootstrap),
  session: loadSession,
  cookieAccount,
  login: (email: string, password: string) => startSession('/api/auth/password/login', { email, password }),
  register: (email: string, password: string) => startSession('/api/auth/password/register', { email, password }),
  loginWithGoogle: (credential: string) => startSession('/api/auth/google/login', { credential }),
  /** Manda el enlace para recuperar la contraseña. Responde igual exista o no la cuenta. */
  forgotPassword: (email: string) => request<{ message: string }>('POST', '/api/auth/password/forgot', { email }),
  /** Fija la contraseña nueva con el token del enlace; el servidor cierra todas las sesiones de la cuenta. */
  resetPassword: (token: string, newPassword: string) =>
    request<void>('POST', '/api/auth/password/reset', { token, newPassword }),
  /** Reto para entrar con una llave de acceso (no hace falta sesión). */
  passkeyLoginOptions: () => request<PasskeyCeremony>('POST', '/api/auth/passkeys/login/options'),
  loginWithPasskey: (requestId: string, credential: unknown) =>
    startSession('/api/auth/passkeys/login', { requestId, credential }),
  passkeys: () => request<PasskeySummary[]>('GET', '/api/users/me/passkeys'),
  /** Reto para añadir una llave: el servidor pide confirmar antes con la contraseña o, sin contraseña, con Google. */
  passkeyRegistrationOptions: (confirmation: { password?: string; credential?: string }) =>
    request<PasskeyCeremony>('POST', '/api/users/me/passkeys/options', confirmation),
  addPasskey: (requestId: string, credential: unknown, name: string) =>
    request<PasskeySummary>('POST', '/api/users/me/passkeys', { requestId, credential, name }),
  /** Borra la llave y devuelve las que quedan. */
  deletePasskey: (id: number) => request<PasskeySummary[]>('DELETE', `/api/users/me/passkeys/${id}`),
  /** Vincula Google a la cuenta: se confirma con la contraseña. */
  linkGoogle: (credential: string, password: string) =>
    request<SessionUser>('POST', '/api/users/me/google', { credential, password }),
  /**
   * Cambia la contraseña: el servidor cierra las demás sesiones y da una nueva a este dispositivo. `nativeToken`: el de
   * los avisos de este móvil, que son los únicos de la app que se quedan.
   */
  changePassword: async (currentPassword: string, newPassword: string, nativeToken: string | null) => {
    const t = await request<TokenResponse>('POST', '/api/users/me/password', { currentPassword, newPassword, nativeToken });
    setAccessToken(t.accessToken, t.user);
  },
  /** Cierra la sesión en todos los dispositivos, también en este: después hay que llamar a `logout`. */
  closeAllSessions: () => request<void>('DELETE', '/api/users/me/sessions'),
  /** Borra la cuenta y todos sus datos: se confirma con la contraseña o, sin contraseña, con Google. */
  deleteAccount: (confirmation: { password?: string; credential?: string }) =>
    request<void>('POST', '/api/users/me/delete', confirmation),
  /** Permiso de solo lectura para el widget de Android; dura lo que esta sesión. */
  widgetToken: () => request<{ token: string }>('POST', '/api/auth/session/widget'),
  logout: async () => {
    try { await request<void>('POST', '/api/auth/session/logout'); } finally { setAccessToken(null); }
  },

  /** `nativeEnabled`: el servidor puede enviar avisos a la app de Android por FCM (ver lib/nativePush.ts). */
  pushKey: () => request<{ publicKey: string | null; enabled: boolean; nativeEnabled?: boolean }>('GET', '/api/push/key'),
  nativeSubscribe: (token: string) => request<{ ok: true }>('POST', '/api/push/native-devices', { token }),
  nativeUnsubscribe: (token: string) => request<{ ok: true }>('DELETE', '/api/push/native-devices', { token }),
  nativeProbe: (token: string) => request<{ probe: string }>('POST', '/api/push/native-devices/probes', { token }),
  nativeProbeResult: (probe: string) =>
    request<{ enabled: boolean | null }>('GET', `/api/push/native-devices/probes/${encodeURIComponent(probe)}`),
  /** Versión de la app de Android con la que se usa la cuenta (ver lib/androidApp.ts). */
  androidAppVersion: (version: number) => request<void>('PUT', '/api/users/me/android-app', { version }),
  pushSubscribe: (subscription: { endpoint: string; keys: { p256dh: string; auth: string } }, label: string) =>
    request<{ ok: true }>('POST', '/api/push/subscribe', { subscription, label }),
  pushUnsubscribe: (endpoint: string) => request<{ ok: true }>('POST', '/api/push/unsubscribe', { endpoint }),
  pushDevices: () => request<PushDevice[]>('GET', '/api/push/devices'),
  /** Cuál de los de la lista es este navegador; `null` si esta cuenta no lo tiene. */
  pushDeviceHere: (endpoint: string) => request<{ id: number | null }>('POST', '/api/push/devices/here', { endpoint }),
  removeDevice: (id: number) => request<void>('DELETE', `/api/push/devices/${id}`),
  pushTest: () => request<{ sent: number; failed: number }>('POST', '/api/push/test', {}),
  checkAlerts: () => request<{ alerts: number }>('POST', '/api/alerts/check', {}),
  touchedOrders: () => request<TouchedOrder[]>('GET', '/api/orders/touched'),
  checkTouchedOrders: () => request<TouchedOrder[]>('POST', '/api/orders/touched/check', {}),
  dismissTouchedOrder: (itemId: number, side: 'buy' | 'sell' = 'buy') =>
    request<void>('DELETE', `/api/orders/touched/${itemId}${side === 'sell' ? '?side=sell' : ''}`),

  snapshots: () => request<SnapshotInfo[]>('GET', '/api/snapshots'),
  restoreSnapshot: (id: number) =>
    request<{ lists: number; items: number; operations: number; savedTo: string | null }>('POST', `/api/snapshots/${id}/restore`, {}),

  settings: () => request<Settings>('GET', '/api/settings'),
  updateSettings: (patch: SettingsPatch) => request<Settings>('PATCH', '/api/settings', patch),
  prefs: () => request<Prefs>('GET', '/api/prefs'),
  /** Solo las claves que cambian; `null` borra la clave. */
  updatePrefs: (patch: Prefs) => request<Prefs>('PATCH', '/api/prefs', patch),

  lists: () => request<WatchList[]>('GET', '/api/lists'),
  createList: (name: string) => request<WatchList>('POST', '/api/lists', { name }),
  renameList: (id: number, name: string) => request<WatchList>('PATCH', `/api/lists/${id}`, { name }),
  deleteList: (id: number) => request<void>('DELETE', `/api/lists/${id}`).catch(ifStillThere),
  /**
   * `live`: precios casi en directo (caché de 1,5 s en el servidor) para la lista en pantalla. `saved`: la primera vez,
   * los últimos conocidos sin esperar a la fuente; con `renew`, se vuelve a pedir enseguida.
   */
  watchlist: (id: number, force = false, live = false, saved = false) =>
    request<WatchlistView>(
      'GET',
      `${id === VISITED_LIST_ID ? '/api/visited' : `/api/lists/${id}`}/watchlist${force ? '?force=1' : live ? `?live=1${saved ? '&saved=1' : ''}` : saved ? '?saved=1' : ''}`,
      undefined,
      shapes.watchlist,
    ),
  /** «Visitados»: lo abierto desde el buscador de la cabecera. */
  visited: () => request<VisitedSymbol[]>('GET', '/api/visited'),
  visit: (r: SymbolSearchResult) => request<VisitedSymbol[]>('POST', '/api/visited', r),
  unvisit: (symbol: string) => request<VisitedSymbol[]>('DELETE', `/api/visited/${encodeURIComponent(symbol)}`),

  /** Los valores de todas las listas (la cartera busca aquí los precios de venta de lo que tienes). */
  items: () => request<Item[]>('GET', '/api/items'),
  createItem: (data: ItemInput) => request<Item>('POST', '/api/items', data),
  updateItem: (id: number, patch: ItemPatch) => request<Item>('PATCH', `/api/items/${id}`, patch),
  deleteItem: (id: number) => request<void>('DELETE', `/api/items/${id}`).catch(ifStillThere),

  /** `saved`: como en `watchlist`. */
  portfolio: (force = false, live = false, saved = false) =>
    request<CarteraView>('GET', `/api/portfolio${force ? '?force=1' : live ? '?live=1' : saved ? '?saved=1' : ''}`, undefined, shapes.portfolio),
  portfolioQuotes: () => request<PortfolioQuotes>('GET', '/api/portfolio/quotes', undefined, shapes.portfolioQuotes),
  portfolioComposition: () => request<Record<string, FundComposition | null>>('GET', '/api/portfolio/composition'),
  portfolioDividends: () => request<Record<string, HoldingDividends>>('GET', '/api/portfolio/dividends'),
  /** `tickers`: solo esos valores (la cartera filtrada); sin ellos, la cartera entera. */
  portfolioHistory: (from: string, to: string, tickers?: string[]) =>
    request<PortfolioHistory>('GET', `/api/portfolio/history?${new URLSearchParams({ from, to, ...(tickers ? { tickers: tickers.join(',') } : {}) })}`),
  portfolioSplits: () => request<PendingSplit[]>('GET', '/api/portfolio/splits'),
  /** `clientId`: el mismo en cada reintento del mismo alta; el servidor devuelve la ya guardada en vez de repetirla.
   *  `before`: al recuperar una borrada, las que iban detrás ese día, para que vuelva a su puesto. */
  createOperation: (operation: OperationInput, instrument?: Partial<InstrumentInput>, clientId?: string, before?: number[]) =>
    request<Operation>('POST', '/api/operations', { operation, instrument, clientId, before }),
  /** `linked`: la otra mitad de un traspaso, como se conoce aquí. Si cambia el importe, cambia en las dos (o 409 si ya es otra). */
  updateOperation: (id: number, operation: OperationInput, instrument?: Partial<InstrumentInput>, linked?: { id: number; version: number }) =>
    request<Operation>('PUT', `/api/operations/${id}`, { operation, instrument, linked }),
  /** Con `version`, responde 409 si otro dispositivo la ha cambiado desde que se abrió aquí. */
  deleteOperation: async (id: number, version?: number) => {
    await requestWithHeaders<void>('DELETE', `/api/operations/${id}`, undefined, version == null ? undefined : { 'If-Match': `"${version}"` })
      .catch(ifStillThere);
  },
  setBroker: (ids: number[], broker: string | null, needsReview = false) =>
    request<{ updated: number }>('POST', '/api/operations/broker', { ids, broker, needsReview }),
  updateInstrument: (ticker: string, patch: InstrumentPatch) =>
    request<Instrument>('PUT', `/api/instruments/${encodeURIComponent(ticker)}`, patch),
  importCartera: (data: CarteraImport) =>
    request<{ imported: number; skipped: number; savedTo: number | null }>('POST', '/api/portfolio/import', data),

  search: (q: string) => request<SymbolSearchResult[]>('GET', `/api/market/search?q=${encodeURIComponent(q)}`),
  instruments: (q: string) => request<InstrumentHit[]>('GET', `/api/market/instruments?q=${encodeURIComponent(q)}`),
  listings: (isin: string) => request<Listing[]>('GET', `/api/market/listings?isin=${encodeURIComponent(isin)}`),
  /** El cambio por 1 € de una divisa en muchos días (hasta 400): los que no tienen dato no vienen. */
  fxDays: (currency: string, dates: string[]) =>
    request<Record<string, number>>('GET', `/api/market/fx/days?currency=${encodeURIComponent(currency)}&dates=${dates.join(',')}`),
  fx: (currencies: string[], date?: string, base?: string) =>
    request<Record<string, number>>('GET', `/api/market/fx?currencies=${encodeURIComponent(currencies.join(','))}${date ? `&date=${date}` : ''}${base ? `&base=${base}` : ''}`),
  quotes: (symbols: string[]) => request<Quote[]>('GET', `/api/market/quotes?symbols=${encodeURIComponent(symbols.join(','))}`),
  importRows: (listId: number, items: ImportRow[]) =>
    request<{ created: number; updated: number }>('POST', `/api/lists/${listId}/import`, { items }),
  quote: (symbol: string) => request<Quote>('GET', `/api/market/quote/${encodeURIComponent(symbol)}`),
  /** Qué lleva dentro un fondo o ETF; undefined (204) si no es un fondo o no se publica. */
  composition: (symbol: string) => request<FundComposition | undefined>('GET', `/api/market/composition/${encodeURIComponent(symbol)}`),
  targets: (symbol: string) => request<{ targets: AnalystTargets | null }>('GET', `/api/market/targets/${encodeURIComponent(symbol)}`),
  /** Cotización casi en directo (caché de 1,5 s en el servidor) para el gráfico abierto. */
  live: (symbol: string) => request<Quote>('GET', `/api/market/live/${encodeURIComponent(symbol)}`),
  history: (symbol: string, range: HistoryRange) =>
    request<{ points: PricePoint[]; stale: boolean }>('GET', `/api/market/history/${encodeURIComponent(symbol)}?range=${range}`),
  /** `ext`: intradía con horario ampliado (preapertura, después del cierre y sesión nocturna). */
  /** Las diarias que el servidor ya tenga, sin esperar a la fuente; con `renew`, conviene pedir después las de ahora. */
  savedCandles: (symbol: string) =>
    request<{ candles: Candle[]; stale: boolean; renew?: boolean }>('GET', `/api/market/candles/${encodeURIComponent(symbol)}?saved=1`),
  candles: (symbol: string, interval: '1d' | IntradayInterval = '1d', ext = false) =>
    request<{ candles: Candle[]; stale: boolean }>(
      'GET',
      `/api/market/candles/${encodeURIComponent(symbol)}${interval === '1d' ? '' : `?interval=${interval}${ext ? '&ext=1' : ''}`}`,
    ),
  /** Velas de toda la historia del valor, diarias o intradía (se piden al alejar el gráfico o con «Máx»). */
  allCandles: (symbol: string, interval: '1d' | IntradayInterval = '1d', ext = false) =>
    request<{ candles: Candle[]; stale: boolean }>(
      'GET',
      `/api/market/candles/${encodeURIComponent(symbol)}?range=max${interval === '1d' ? '' : `&interval=${interval}${ext ? '&ext=1' : ''}`}`,
    ),
  /** Dividendos del valor (fecha ex e importe), para el gráfico ajustado por dividendos. */
  dividends: (symbol: string) =>
    request<{ dividends: { date: string; amount: number }[]; stale: boolean }>('GET', `/api/market/dividends/${encodeURIComponent(symbol)}`),
  drawings: async (symbol: string) => {
    const startedAt = drawingsVersion.readStart(symbol);
    const { data, headers } = await requestWithHeaders<ChartDrawing[]>('GET', `/api/drawings/${encodeURIComponent(symbol)}`, undefined, undefined, shapes.drawings);
    drawingsVersion.readDone(symbol, startedAt, headers.get('ETag'));
    return data;
  },
  /** Sustituye todos los dibujos; el servidor responde 409 si desde que se leyeron los ha cambiado otro dispositivo. */
  saveDrawings: async (symbol: string, drawings: ChartDrawing[]) => {
    drawingsVersion.writeStart(symbol);
    const version = drawingsVersion.get(symbol);
    const { data, headers } = await requestWithHeaders<ChartDrawing[]>(
      'PUT', `/api/drawings/${encodeURIComponent(symbol)}`, drawings, version ? { 'If-Match': version } : undefined, shapes.drawings,
    );
    drawingsVersion.writeDone(symbol, headers.get('ETag'));
    return data;
  },
  sparklines: (symbols: string[], range: '3m' | '1y' = '3m') =>
    request<Record<string, number[]>>(
      'GET',
      `/api/market/sparklines?symbols=${encodeURIComponent(symbols.join(','))}&range=${range}`,
    ),

  alerts: () => request<AlertRecord[]>('GET', '/api/alerts'),
  importBackup: (data: Backup) =>
    request<{ lists: number; items: number; operations: number; savedTo: string | null }>('POST', '/api/backup', data),
};
