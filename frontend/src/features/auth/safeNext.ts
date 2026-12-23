/** Rutas de acceso: tras entrar no tiene sentido volver a ellas. */
export const AUTH_PATHS = ['/login', '/registro'];
/** Recuperar la contraseña: se abren con sesión o sin ella (ver Gate) y tampoco son un destino tras entrar. */
export const RECOVERY_PATHS = ['/recuperar', '/reset-password'];
/** En sessionStorage: el correo ya escrito, si recuperar la contraseña se abre en otra pestaña. */
export const RECOVERY_EMAIL = 'cartera.recuperar.correo';

/**
 * Destino tras entrar a partir de `?next=`. Solo vale una ruta de esta misma web («/algo»); cualquier otra cosa
 * (otra web, «//evil.com», «/\evil.com», «javascript:») se descarta y se va a la portada de la app, para que el
 * enlace de acceso no sirva de redirección abierta.
 */
export function safeNext(raw: string | null | undefined, origin = window.location.origin): string {
  if (!raw || !raw.startsWith('/') || raw.startsWith('//') || raw.startsWith('/\\')) return '/';
  try {
    const url = new URL(raw, origin);
    if (url.origin !== origin || AUTH_PATHS.includes(url.pathname) || RECOVERY_PATHS.includes(url.pathname)) return '/';
    return url.pathname + url.search + url.hash;
  } catch {
    return '/';
  }
}
