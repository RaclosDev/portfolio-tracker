/**
 * Avisos nativos de la app de Android de Google Play.
 *
 * Dentro de la app, los avisos web los muestra Chrome, que guarda su propia copia del permiso de
 * notificaciones y no se entera de que se han activado en los ajustes del móvil hasta que se
 * reinicia. Por eso los muestra la propia app (Firebase Cloud Messaging), con el permiso de Android
 * al momento:
 *
 * - Al abrir la web, la app le dice en la URL cómo están los avisos (`?avisos=si|no|preguntar`) y su
 *   token de FCM (`#avisos-token=…`). La web los guarda y los quita de la URL. Una app compilada sin
 *   Firebase no manda nada y la web sigue con los avisos de Chrome.
 * - El token solo se acepta si la carga la ha hecho la app (referrer `android-app://…`); la app
 *   borra los valores que traiga un enlace antes de poner los suyos. Así nadie puede colar su token
 *   en la cuenta de otro con un enlace.
 * - Con la sesión iniciada, el token se registra en el servidor (`/api/push/native-devices`), a nombre de la
 *   cuenta abierta y en cada carga de la web: es el servidor quien sabe si sigue apuntado. Y se da
 *   de baja la suscripción web de Chrome de este móvil, para no recibir cada aviso dos veces.
 * - Para activarlos, la web abre la pantalla nativa `NativePushActivity`, que muestra el diálogo de
 *   Android o los ajustes y vuelve a la web por la app, con el estado nuevo en la URL.
 * - Al volver a la app desde los ajustes, el código nativo no se ejecuta: la web le pregunta a la app
 *   por el servidor con un mensaje silencioso de FCM (`recheckNativeState`).
 */
import { api } from '../api/client.ts';
import { ANDROID_PACKAGE, ANDROID_SCHEME, isAndroidApp } from './androidApp.ts';
import { disablePush } from './push.ts';

const STATE_KEY = 'watchlist.avisosNativos';
const TOKEN_KEY = 'watchlist.avisosToken';
const REGISTERED_KEY = 'watchlist.avisosTokenRegistrado';
/** Cuenta en la que se ha quitado este móvil a propósito: no se vuelve a registrar hasta que se pida. */
const REMOVED_KEY = 'watchlist.avisosMovilQuitado';
const STATE_PARAM = 'avisos';
const TOKEN_RE = /^[A-Za-z0-9_:-]{20,4096}$/;
const TOKEN_PATTERN = /^#avisos-token=([A-Za-z0-9_:-]{20,4096})$/;
const RETURN_MARK = 'vuelta-avisos';

export type NativeState = 'si' | 'no' | 'preguntar';

/** Evento de `window` cuando cambia el estado de los avisos de la app. */
export const NATIVE_PUSH_CHANGED = 'watchlist:avisos-nativos';

function read(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

function write(key: string, value: string | null): void {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  } catch {
    // Sin almacenamiento se queda como en la web.
  }
}

function safeDecode(text: string): string {
  try {
    return decodeURIComponent(text);
  } catch {
    return text;
  }
}

/**
 * La carga la ha hecho esta app: el referrer es exactamente el de su paquete. Con solo el prefijo, otra app
 * instalada como `es.raclos.cartera.twa.loquesea` abriría la web con su propio token y recibiría los avisos de
 * la cuenta de otro.
 */
function launchedByApp(): boolean {
  const app = `android-app://${ANDROID_PACKAGE}`;
  const referrer = document.referrer;
  return referrer === app || referrer.startsWith(`${app}/`);
}

/** Antes de pintar: guarda lo que la app cuenta en la URL sobre los avisos y lo quita de ella. */
export function captureNativePushLaunch(): void {
  const url = new URL(window.location.href);
  const state = url.searchParams.get(STATE_PARAM);
  const hash = safeDecode(url.hash);
  const token = TOKEN_PATTERN.exec(hash)?.[1] ?? null;
  const hadMark = url.searchParams.has(RETURN_MARK);
  if (state === null && token === null && !hadMark) return;

  if (state === 'si' || state === 'no' || state === 'preguntar') write(STATE_KEY, state);
  if (token && launchedByApp()) write(TOKEN_KEY, token);

  url.searchParams.delete(STATE_PARAM);
  url.searchParams.delete(RETURN_MARK);
  if (TOKEN_PATTERN.test(hash)) url.hash = '';
  window.history.replaceState(window.history.state, '', url.pathname + url.search + url.hash);
}

/**
 * Si esta app de Android muestra los avisos ella misma (y no Chrome): la app trae Firebase (ha
 * contado su estado) y el servidor tiene FCM configurado (`nativeEnabled` de `/api/push/key`).
 */
export function nativePushActive(serverNative: boolean | undefined): boolean {
  return !!serverNative && isAndroidApp() && read(STATE_KEY) !== null;
}

export function nativeState(): NativeState {
  const state = read(STATE_KEY);
  return state === 'si' || state === 'no' ? state : 'preguntar';
}

/** El permiso de avisos de la app, con los mismos valores que el del navegador. */
export function nativePermission(): NotificationPermission {
  const state = nativeState();
  if (state === 'si') return 'granted';
  return state === 'no' ? 'denied' : 'default';
}

export function nativeToken(): string | null {
  const token = read(TOKEN_KEY);
  return token && TOKEN_RE.test(token) ? token : null;
}

/**
 * Lo último que se registró en el servidor: «cuenta token». Las versiones anteriores guardaban solo el token, y con él
 * no se sabía de qué cuenta era: al entrar con otra se daba por hecho y los avisos seguían siendo de la primera.
 */
const registration = (accountId: string, token: string) => `${accountId} ${token}`;

/** Lo registrado en esta carga de la web. El dispositivo se puede quitar desde otro sitio, así que lo guardado no basta. */
let confirmed: string | null = null;
/** El alta de esta carga ya ha terminado, bien o mal (o tarda demasiado): hasta entonces no se dice que falta. */
let settled = false;
const SETTLE_MS = 5_000;

const changed = () => window.dispatchEvent(new Event(NATIVE_PUSH_CHANGED));

function settle(): void {
  if (settled) return;
  settled = true;
  changed();
}

/** El servidor no tiene este móvil: lo guardado aquí ya no vale. */
function dropRegistration(): void {
  write(REGISTERED_KEY, null);
  confirmed = null;
  settled = true;
  changed();
}

const statusOf = (e: unknown) => (e as { status?: number } | null)?.status ?? 0;

/** Si este móvil está registrado en el servidor, con su token actual, en la cuenta abierta. */
export function nativeRegistered(): boolean {
  const token = nativeToken();
  return !!token && confirmed !== null && confirmed === read(REGISTERED_KEY) && confirmed.endsWith(` ${token}`);
}

/**
 * Si este móvil recibe de verdad los avisos de la cuenta, con los valores del permiso. Con el permiso concedido pero sin
 * registrar en el servidor (el alta ha fallado o su token ha cambiado) es `default`: se ofrece activarlos y la pantalla
 * nativa vuelve con el token de ahora. Un móvil quitado a propósito sigue en `granted` (ver {@link nativeRemoved}).
 */
export function nativeDelivery(accountId: string | undefined): NotificationPermission {
  const permission = nativePermission();
  if (permission !== 'granted' || !accountId || !settled || nativeRemoved(accountId)) return permission;
  const token = nativeToken();
  return token && read(REGISTERED_KEY) === registration(accountId, token) ? 'granted' : 'default';
}

/** La sesión se ha cerrado en otro sitio con la app abierta: al volver a entrar hay que registrar el móvil otra vez. */
export function nativeSessionLost(): void {
  confirmed = null;
}

/**
 * Abre la pantalla nativa que activa los avisos (diálogo de Android o, si ya no se puede, los
 * ajustes). Al terminar, la app vuelve a cargar esta página con el estado nuevo. Tiene que llamarse
 * desde un toque.
 */
export function startNativePush(): void {
  write(REMOVED_KEY, null);
  const here = new URL(window.location.href);
  here.searchParams.delete(RETURN_MARK);
  const back = new URL(here.pathname + here.search, window.location.origin);
  // Una URL distinta de la abierta, para que la app la cargue de verdad al volver.
  back.searchParams.set(RETURN_MARK, Date.now().toString(36));
  const query = new URLSearchParams({ return: back.pathname + back.search });
  const fallback = `${window.location.origin}${here.pathname}${here.search}`;
  window.location.assign(
    `intent://avisos-nativos?${query.toString()}#Intent;scheme=${ANDROID_SCHEME};package=${ANDROID_PACKAGE};` +
      `S.browser_fallback_url=${encodeURIComponent(fallback)};end`,
  );
}

/** Si en esta cuenta se ha quitado este móvil desde aquí (Ajustes → Notificaciones → «Quitar»). */
export function nativeRemoved(accountId: string | undefined): boolean {
  return !!accountId && read(REMOVED_KEY) === accountId;
}

/**
 * Tras quitar un dispositivo de la lista: si era este móvil, se recuerda para no volver a registrarlo solo. La lista
 * no dice cuál es cada uno (el token no sale del servidor), pero el servidor contesta 404 a la consulta de un móvil
 * que no está registrado en la cuenta.
 * @return si era este
 */
export async function noteDeviceRemoved(accountId: string): Promise<boolean> {
  const token = nativeToken();
  if (!token || !nativeRegistered()) return false;
  try {
    await api.nativeProbe(token);
    return false;
  } catch (e) {
    if (statusOf(e) !== 404) throw e;
  }
  write(REMOVED_KEY, accountId);
  write(REGISTERED_KEY, null);
  confirmed = null;
  return true;
}

/** Volver a recibir los avisos en un móvil que se había quitado. Lo pide la persona con un botón. */
export function restoreNativeDevice(accountId: string): Promise<boolean> {
  write(REMOVED_KEY, null);
  return syncNativeDevice(accountId);
}

/**
 * Con los avisos activados en el móvil, registra su token en la cuenta abierta (una vez por carga: repetirlo no
 * cambia nada en el servidor, y así vuelve si se había perdido el registro), salvo que se haya quitado aquí, y da de baja la suscripción web de Chrome, que
 * repetiría cada aviso. Requiere sesión.
 * @return si este móvil queda registrado
 */
export async function syncNativeDevice(accountId: string): Promise<boolean> {
  const token = nativeToken();
  if (nativeState() !== 'si' || nativeRemoved(accountId)) return false;
  if (!token) {
    settle();
    return false;
  }
  const wanted = registration(accountId, token);
  if (confirmed !== wanted) {
    const isNew = read(REGISTERED_KEY) !== wanted;
    const late = setTimeout(settle, SETTLE_MS);
    try {
      await api.nativeSubscribe(token);
    } catch (e) {
      // Rechazado por el servidor. Sin red o con el servidor caído, el alta de la última vez sigue valiendo.
      const status = statusOf(e);
      if (status >= 400 && status < 500 && status !== 429) dropRegistration();
      else settle();
      throw e;
    } finally {
      clearTimeout(late);
    }
    write(REGISTERED_KEY, wanted);
    confirmed = wanted;
    settled = true;
    changed();
    // La consulta le dice también a la app qué cuenta hay abierta (CarteraMessagingService.java).
    if (isNew) void recheckNativeState().catch(() => undefined);
  }
  await disablePush().catch(() => undefined);
  return true;
}

const PROBE_INTERVAL_MS = 600;
const PROBE_ATTEMPTS = 8;
const PROBE_MIN_GAP_MS = 5_000;
let lastProbe = 0;

const sleep = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

/**
 * Al volver a la app, el código nativo no se ejecuta (se reanuda la ventana de Chrome) y la web no
 * sabe si se han cambiado los avisos en los ajustes del móvil. Se lo pregunta a la app a través del
 * servidor, con un mensaje silencioso de FCM, y si ha cambiado lo guarda y avisa con
 * {@link NATIVE_PUSH_CHANGED}. Requiere sesión y el móvil registrado.
 */
export async function recheckNativeState(): Promise<void> {
  const token = nativeToken();
  if (!isAndroidApp() || !token || !nativeRegistered()) return;
  if (Date.now() - lastProbe < PROBE_MIN_GAP_MS) return;
  lastProbe = Date.now();
  let probe: string;
  try {
    ({ probe } = await api.nativeProbe(token));
  } catch (e) {
    // 404: este móvil ya no está registrado. 410: estaba, con un token que Firebase ya no reconoce.
    if ((statusOf(e) === 404 || statusOf(e) === 410) && nativeRegistered()) dropRegistration();
    throw e;
  }
  for (let attempt = 0; attempt < PROBE_ATTEMPTS; attempt++) {
    await sleep(PROBE_INTERVAL_MS);
    const { enabled } = await api.nativeProbeResult(probe);
    if (enabled == null) continue;
    const current = nativeState();
    const next: NativeState = enabled ? 'si' : current === 'si' ? 'no' : current;
    if (next !== current) {
      write(STATE_KEY, next);
      changed();
    }
    return;
  }
}

/** Comprueba los avisos de la app cada vez que se vuelve a ella. Devuelve cómo dejar de hacerlo. */
export function installNativePushRecheck(): () => void {
  const recheck = () => {
    if (document.visibilityState === 'visible') void recheckNativeState().catch(() => undefined);
  };
  document.addEventListener('visibilitychange', recheck);
  window.addEventListener('focus', recheck);
  return () => {
    document.removeEventListener('visibilitychange', recheck);
    window.removeEventListener('focus', recheck);
  };
}

/**
 * Al cerrar sesión: este móvil deja de recibir los avisos de la cuenta. Se llama antes de cerrar la
 * sesión, que la petición necesita.
 * @return cómo dejarlo como estaba, si al final la sesión no se cierra
 */
export async function forgetNativeDevice(): Promise<() => Promise<void>> {
  const registered = read(REGISTERED_KEY);
  const wasConfirmed = confirmed;
  // El token es lo último, también en lo que guardaban las versiones anteriores (solo el token).
  const token = registered?.split(' ').pop();
  write(REGISTERED_KEY, null);
  confirmed = null;
  if (!token) return async () => undefined;
  const removed = await api.nativeUnsubscribe(token).then(() => true, () => false);
  return async () => {
    if (removed) await api.nativeSubscribe(token);
    write(REGISTERED_KEY, registered);
    confirmed = wasConfirmed;
    changed();
  };
}
