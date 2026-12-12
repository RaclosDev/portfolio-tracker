import { useLocation, type Location } from 'react-router';
import { AUTH_PATHS } from './safeNext.ts';

/**
 * Acceso por encima de la portada: «Iniciar sesión» y «Crear cuenta» llevan a /login o /registro con la página de
 * la que salen en `state.background`. Así la dirección cambia (se puede compartir y «Atrás» lo cierra) pero la
 * portada sigue montada debajo, sin recargarse. Quien entra directamente en /login ve la página de acceso sola.
 */
export interface OverlayState {
  background?: Location;
}

/** La página que queda debajo del acceso, si el acceso se ha abierto encima de una. */
export function authBackground(location: Location): Location | undefined {
  if (!AUTH_PATHS.includes(location.pathname)) return undefined;
  const background = (location.state as OverlayState | null)?.background;
  return background && !AUTH_PATHS.includes(background.pathname) ? background : undefined;
}

/** Estado para un enlace al acceso: abre encima de la página actual (o mantiene la de debajo). */
export function useAuthLinkState(): OverlayState {
  const location = useLocation();
  return { background: authBackground(location) ?? location };
}
