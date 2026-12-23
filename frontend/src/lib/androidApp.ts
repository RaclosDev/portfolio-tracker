/**
 * Detecta si la web se abre dentro de la app de Android de Google Play (una Trusted Web Activity,
 * `android/` en el repositorio).
 *
 * La app abre `/?app=android&login=nativo&version=N` y Chrome pone `android-app://<paquete>` como
 * referrer, pero solo en la primera carga: se guarda en `sessionStorage` para el resto de la visita.
 *
 * Una ventana nueva de la app (al tocar un aviso) no trae ninguna de las dos señales. Por eso también
 * se recuerda en `localStorage`, que la app comparte con Chrome, y solo cuenta si la página va a
 * pantalla completa (`display-mode: standalone`) en Android: una pestaña normal de Chrome no lo
 * cumple. La única ventana que se confunde es la de la web instalada desde Chrome en el mismo móvil,
 * que también se comporta como una app.
 */
export const ANDROID_PACKAGE = 'es.raclos.cartera.twa';
/** Esquema de las pantallas nativas de la app (`android/native-login/`). */
export const ANDROID_SCHEME = 'cartera-app';
const STORAGE_KEY = 'watchlist.androidApp';
const VERSION_KEY = 'watchlist.androidAppVersion';
/** La versión de la app trae el selector de cuentas de Google nativo (`?login=nativo`). */
export const NATIVE_LOGIN_KEY = 'watchlist.androidNativeLogin';

/**
 * Última versión de la app (versionCode) aprobada en Google Play. Se sube al publicar cada versión,
 * cuando Google la aprueba: las que estén por debajo verán el aviso para actualizar.
 */
export const LATEST_ANDROID_VERSION = 4;

function launchedAsStandalone(): boolean {
  return /Android/i.test(navigator.userAgent) && Boolean(window.matchMedia?.('(display-mode: standalone)').matches);
}

/** Antes de pintar: anota si la web va dentro de la app y con qué versión. */
export function rememberAndroidApp(): void {
  try {
    const query = new URLSearchParams(window.location.search);
    const fromQuery = query.get('app') === 'android';
    const fromReferrer = document.referrer.startsWith(`android-app://${ANDROID_PACKAGE}`);
    if (fromQuery || fromReferrer) {
      sessionStorage.setItem(STORAGE_KEY, '1');
      localStorage.setItem(STORAGE_KEY, '1');
    }
    const version = Number(query.get('version'));
    if (fromQuery && Number.isInteger(version) && version > 0) localStorage.setItem(VERSION_KEY, String(version));
    if (fromQuery && query.get('login') === 'nativo') localStorage.setItem(NATIVE_LOGIN_KEY, '1');
    if (fromQuery) {
      // La URL de arranque de la app no se queda en la barra ni en el historial.
      const url = new URL(window.location.href);
      for (const name of ['app', 'version', 'login']) url.searchParams.delete(name);
      window.history.replaceState(window.history.state, '', url.pathname + url.search + url.hash);
    }
  } catch {
    // Sin almacenamiento (modo privado estricto) se queda como en la web.
  }
}

export function isAndroidApp(): boolean {
  try {
    if (sessionStorage.getItem(STORAGE_KEY) === '1') return true;
    return localStorage.getItem(STORAGE_KEY) === '1' && launchedAsStandalone();
  } catch {
    return false;
  }
}

/** Versión de la app instalada (versionCode), o `null` si no se sabe. */
export function androidAppVersion(): number | null {
  try {
    const version = Number(localStorage.getItem(VERSION_KEY));
    return Number.isInteger(version) && version > 0 ? version : null;
  } catch {
    return null;
  }
}

/** Si la app instalada es más antigua que la última publicada en Google Play. */
export function androidAppOutdated(): boolean {
  if (!isAndroidApp()) return false;
  const version = androidAppVersion();
  return version !== null && version < LATEST_ANDROID_VERSION;
}

/** Abre la ficha de la app en Google Play (o en la web de Play si no está la tienda). */
export function openAndroidStoreListing(): void {
  const web = `https://play.google.com/store/apps/details?id=${ANDROID_PACKAGE}`;
  window.location.assign(
    `intent://details?id=${ANDROID_PACKAGE}#Intent;scheme=market;package=com.android.vending;` +
      `S.browser_fallback_url=${encodeURIComponent(web)};end`,
  );
}

/**
 * Abre los ajustes de notificaciones de la app en Android (la pantalla nativa
 * `NotificationSettingsActivity`). Tiene que llamarse desde un toque. Al volver, la web vuelve a
 * preguntar a la app por sus avisos (ver `nativePush.ts`).
 */
export function openAndroidNotificationSettings(): void {
  const here = window.location.pathname + window.location.search;
  window.location.assign(
    `intent://avisos#Intent;scheme=${ANDROID_SCHEME};package=${ANDROID_PACKAGE};` +
      `S.browser_fallback_url=${encodeURIComponent(window.location.origin + here)};end`,
  );
}

/** Primera versión de la app que trae el widget de la pantalla de inicio. */
const WIDGET_VERSION = 4;

export function androidWidgetAvailable(): boolean {
  return isAndroidApp() && (androidAppVersion() ?? 0) >= WIDGET_VERSION;
}

/** Le pasa a la app el permiso del widget (`WidgetSetupActivity`), que lo guarda y ofrece ponerlo en la pantalla de inicio. */
export function openWidgetSetup(token: string): void {
  window.location.assign(
    `intent://widget?token=${encodeURIComponent(token)}#Intent;scheme=${ANDROID_SCHEME};package=${ANDROID_PACKAGE};end`,
  );
}

/** Primera versión de la app que sabe quitar del widget lo que enseña. */
const WIDGET_DISCONNECT_VERSION = 5;

/**
 * Tras cerrar la sesión: el widget deja de enseñar la cartera ya, sin esperar a su próxima consulta. Hay que llamarla
 * poco después de un toque y antes de recargar, que cortaría la apertura de la pantalla nativa.
 */
export async function disconnectWidget(): Promise<void> {
  if (!isAndroidApp() || (androidAppVersion() ?? 0) < WIDGET_DISCONNECT_VERSION) return;
  window.location.assign(`intent://widget?desconectar=1#Intent;scheme=${ANDROID_SCHEME};package=${ANDROID_PACKAGE};end`);
  await new Promise((resolve) => setTimeout(resolve, 500));
}

/** Cómo llegar a mano a los ajustes de notificaciones de la app. */
export const ANDROID_NOTIFICATION_STEPS =
  'Ajustes del móvil → Aplicaciones → Cartera → Notificaciones, y actívalas.';

const REPORTED_KEY = 'watchlist.androidAppVersionEnviada';

/**
 * Con la sesión iniciada en la app, apunta en la cuenta qué versión de la app usa, para saber quién
 * la tiene y quién no la ha actualizado. Una vez por visita, cuenta y versión.
 */
export function reportAndroidAppVersion(userId: string, send: (version: number) => Promise<unknown>): void {
  const version = androidAppVersion();
  if (!isAndroidApp() || version === null) return;
  const mark = `${userId}:${version}`;
  try {
    if (sessionStorage.getItem(REPORTED_KEY) === mark) return;
    sessionStorage.setItem(REPORTED_KEY, mark);
  } catch {
    return;
  }
  void send(version).catch(() => {
    try {
      sessionStorage.removeItem(REPORTED_KEY);
    } catch {
      // Se volverá a intentar en la próxima visita.
    }
  });
}
