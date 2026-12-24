/** Notificaciones del navegador (Web Push): activar o desactivar en ESTE dispositivo. */
import { api, AUTH_CHANGED, DEMO, sessionHinted } from '../api/client.ts';
import { clearBadge } from './pushAccount.ts';

export const pushSupported = () =>
  typeof window !== 'undefined' && 'serviceWorker' in navigator && 'PushManager' in window && 'Notification' in window;

/** Safari en iPad dice ser un Mac: lo distingue la pantalla táctil. */
const onIos = () => /iphone|ipad|ipod/i.test(navigator.userAgent) || (/macintosh/i.test(navigator.userAgent) && navigator.maxTouchPoints > 1);

/** En iPhone/iPad solo funcionan con la web añadida a la pantalla de inicio. */
export const needsHomeScreen = () =>
  onIos() && !window.matchMedia('(display-mode: standalone)').matches;

/** `open` lleva a la dirección del aviso que se toque con la app abierta (ver `openPath.ts`). */
export function registerServiceWorker(open: (path: string) => void) {
  if (!('serviceWorker' in navigator)) return;
  void navigator.serviceWorker.register('/sw.js').catch(() => {});
  keepShell();
  // Con la app delante ya no hay nada por ver en el icono. La demo no es la cuenta: no toca su número.
  const seen = () => { if (!DEMO && document.visibilityState === 'visible') void clearBadge(); };
  seen();
  document.addEventListener('visibilitychange', seen);
  // Al pulsar un aviso con la app abierta, el service worker pide ir a su dirección (public/sw.js).
  navigator.serviceWorker.addEventListener('message', (event: MessageEvent) => {
    const path = notificationPath(event.data, location.origin);
    if (path == null || path === location.pathname + location.search) return;
    open(path);
  });
  navigator.serviceWorker.startMessages();
}

/**
 * Pide al service worker que guarde la app (sus ficheros, nunca datos) para abrirla sin conexión: al rato de cargar y al
 * dejarla, que para entonces ya ha bajado Cartera, la ficha y el gráfico. Solo con una cuenta abierta.
 */
function keepShell() {
  if (DEMO) return;
  // De serie se apuntan 250 y los precios de cada dos segundos lo llenan: lo abierto después no se guardaba.
  performance.setResourceTimingBufferSize?.(20_000);
  const send = () => {
    const entry = document.querySelector<HTMLScriptElement>('script[type="module"][src^="/assets/"]')?.getAttribute('src');
    if (!entry || !sessionHinted() || navigator.onLine === false) return;
    const loaded = performance.getEntriesByType('resource').map((r) => new URL(r.name)).filter((u) => u.origin === location.origin && u.pathname.startsWith('/assets/'));
    const urls = [...new Set([entry, ...loaded.map((u) => u.pathname)])];
    void navigator.serviceWorker.ready.then((reg) => reg.active?.postMessage({ type: 'save-shell', entry, urls }), () => undefined);
  };
  window.setTimeout(send, 12_000);
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'hidden') send(); });
}

/** Ruta de la app a la que lleva el mensaje de un aviso pulsado; null si no es eso o es de otro sitio. */
export function notificationPath(data: unknown, origin: string): string | null {
  if (typeof data !== 'object' || data == null || (data as { type?: unknown }).type !== 'notification-open') return null;
  const raw = (data as { url?: unknown }).url;
  if (typeof raw !== 'string') return null;
  try {
    const url = new URL(raw, origin);
    return url.origin === origin ? url.pathname + url.search + url.hash : null;
  } catch {
    return null;
  }
}

function keyToBytes(base64: string) {
  const padded = (base64 + '='.repeat((4 - (base64.length % 4)) % 4)).replace(/-/g, '+').replace(/_/g, '/');
  return Uint8Array.from(atob(padded), (c) => c.charCodeAt(0));
}

export async function currentSubscription() {
  if (!pushSupported()) return null;
  const reg = await navigator.serviceWorker.getRegistration('/');
  return (await reg?.pushManager.getSubscription()) ?? null;
}

/** El dispositivo de esta cuenta que es `sub`; `null` si el servidor no lo tiene en ella, `undefined` si no se sabe. */
async function registeredId(sub: PushSubscription): Promise<number | null | undefined> {
  try {
    return (await api.pushDeviceHere(sub.endpoint)).id;
  } catch {
    return undefined;
  }
}

/**
 * La suscripción de este navegador si recibe los avisos de esta cuenta. No basta con tenerla: se ha podido quitar desde
 * otro dispositivo o ser de otra cuenta que usó este navegador. Si no se puede preguntar, se da por buena.
 */
export async function activeSubscription(): Promise<PushSubscription | null> {
  const sub = await currentSubscription();
  return sub && (await registeredId(sub)) !== null ? sub : null;
}

/** Nombre del dispositivo para la lista de Ajustes («Android · Chrome»). */
export function deviceLabel() {
  const ua = navigator.userAgent;
  const os = /android/i.test(ua) ? 'Android' : onIos() ? 'iPhone/iPad' : /windows/i.test(ua) ? 'Windows' : /mac os/i.test(ua) ? 'Mac' : 'Otro';
  const browser = /edg\//i.test(ua) ? 'Edge' : /firefox/i.test(ua) ? 'Firefox' : /chrome|crios/i.test(ua) ? 'Chrome' : /safari/i.test(ua) ? 'Safari' : 'Navegador';
  return `${os} · ${browser}`;
}

const keysOf = (sub: PushSubscription) => sub.toJSON() as { endpoint: string; keys: { p256dh: string; auth: string } };

/** Pide permiso, se suscribe y lo registra en el servidor. Devuelve un texto de error o null. */
export async function enablePush(): Promise<string | null> {
  if (needsHomeScreen()) return 'En iPhone o iPad, primero añade la web a la pantalla de inicio (Compartir → Añadir a pantalla de inicio) y ábrela desde ahí.';
  if (!pushSupported()) return 'Este navegador no admite notificaciones.';
  const { publicKey, enabled } = await api.pushKey();
  if (!enabled || !publicKey) return 'El servidor aún no tiene configuradas las notificaciones.';
  const permission = await Notification.requestPermission();
  if (permission !== 'granted') return 'Has bloqueado las notificaciones. Actívalas en los permisos del navegador para esta web.';
  const reg = await navigator.serviceWorker.register('/sw.js');
  await navigator.serviceWorker.ready;
  let sub: PushSubscription;
  try {
    let old = await reg.pushManager.getSubscription();
    // El servidor no la tiene: puede estar caducada o ser de otra cuenta, así que se pide una nueva.
    if (old && (await registeredId(old)) === null) {
      await old.unsubscribe();
      old = null;
    }
    sub =
      old ??
      (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyToBytes(publicKey) }));
  } catch {
    // Brave trae el servicio de notificaciones desactivado de serie.
    const isBrave = !!(navigator as Navigator & { brave?: unknown }).brave;
    return isBrave
      ? 'Brave tiene desactivadas las notificaciones push. Ve a brave://settings/privacy, activa «Usar los servicios de Google para la mensajería push», reinicia Brave y vuelve a pulsar.'
      : 'El navegador no ha podido registrar las notificaciones. Inténtalo de nuevo o prueba con Chrome.';
  }
  await api.pushSubscribe(keysOf(sub), deviceLabel());
  return null;
}

/** La cuenta que tenía los avisos en este navegador al cerrar sesión. */
const REARM_KEY = 'watchlist.avisos.reactivar';
const forgetRearm = () => { try { localStorage.removeItem(REARM_KEY); } catch { /* sin almacenamiento, tampoco se apuntó */ } };

/** Da de baja los avisos en este dispositivo. */
export async function disablePush() {
  forgetRearm();
  const sub = await currentSubscription();
  if (!sub) return;
  await api.pushUnsubscribe(sub.endpoint).catch(() => {});
  await sub.unsubscribe();
}

/**
 * Al cerrar sesión, con ella aún abierta: el servidor deja de mandar los avisos a este navegador, y se recuerda que los
 * tenía para reactivarlos solos al volver a entrar (el permiso del navegador no se pierde al salir). La suscripción del
 * navegador se quita con `drop`, ya cerrada la sesión; si no se ha podido cerrar, `restore` lo deja como estaba.
 */
export async function pausePush() {
  const sub = await currentSubscription();
  if (!sub) return undefined;
  const id = await registeredId(sub);
  // Si ya no los recibía (se quitó desde otro sitio, o la suscripción es de otra cuenta), no vuelven solos.
  if (id !== null) {
    try {
      localStorage.setItem(REARM_KEY, localStorage.getItem(AUTH_CHANGED) ?? '1');
    } catch { /* sin almacenamiento: al volver se ofrecerá activarlos con un toque */ }
  }
  await api.pushUnsubscribe(sub.endpoint).catch(() => {});
  return {
    drop: async () => { await sub.unsubscribe(); },
    restore: async () => {
      if (id == null) return;
      // Si tampoco se puede, queda apuntado y vuelven solos en la próxima carga.
      await api.pushSubscribe(keysOf(sub), deviceLabel());
      localStorage.removeItem(REARM_KEY);
    },
  };
}

/** Quita de la cuenta un dispositivo de la lista; si es este navegador, también su suscripción. */
export async function removePushDevice(id: number): Promise<void> {
  const sub = await currentSubscription();
  const here = sub && (await registeredId(sub)) === id;
  await api.removeDevice(id);
  if (here) {
    forgetRearm();
    await sub.unsubscribe().catch(() => false);
  }
}

/**
 * Tras volver a entrar: si este dispositivo recibía los avisos al cerrar sesión y el permiso del
 * navegador sigue concedido, y ha entrado la misma cuenta, se vuelve a suscribir sin preguntar nada. Devuelve si quedó activado.
 */
export async function rearmPush(account: string): Promise<boolean> {
  let pending: boolean;
  try {
    // «1», de antes: no se sabía de quién era.
    pending = ['1', account].includes(localStorage.getItem(REARM_KEY) ?? '');
    localStorage.removeItem(REARM_KEY);
  } catch {
    return false;
  }
  if (!pending || !pushSupported() || Notification.permission !== 'granted') return false;
  return (await enablePush().catch(() => 'error')) === null;
}
