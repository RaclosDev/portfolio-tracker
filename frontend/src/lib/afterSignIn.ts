import { AUTH_CHANGED } from '../api/client.ts';
import { trackSaving } from './saving.ts';

/** Lo que el servidor ha rechazado porque la sesión ha caducado: se repite al volver a entrar con la misma cuenta. */
export function afterSignIn(run: () => void): void {
  const account = localStorage.getItem(AUTH_CHANGED);
  const stop = trackSaving(() => localStorage.getItem(AUTH_CHANGED) === account, () => { stop(); run(); });
}
