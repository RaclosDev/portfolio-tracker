import { AUTH_CHANGED } from '../api/client.ts';

/**
 * Lo que aún se está guardando sin que haya un formulario abierto que lo diga: dibujos y preferencias pendientes, y los
 * pasos que van detrás de una operación. Recargar entonces lo perdería.
 */
const saving = new Map<() => boolean, (() => void) | undefined>();

/** Apunta cómo saber si queda algo por guardar y, si espera a otro intento, cómo probar ya. Devuelve cómo quitarlo. */
export function trackSaving(check: () => boolean, retry?: () => void): () => void {
  saving.set(check, retry);
  return () => { saving.delete(check); };
}

const discards = new Set<() => void>();
/** Qué hacer con lo pendiente cuando ya no debe enviarse (al restaurar una copia de seguridad). */
export const onDiscard = (discard: () => void) => { discards.add(discard); };
export const discardAll = () => discards.forEach((discard) => discard());

export const isSaving = () => [...saving.keys()].some((check) => check());

/** Cuenta como guardado en curso hasta que `work` termine, también entre una petición y la siguiente. */
export function whileSaving<T>(work: Promise<T>): Promise<T> {
  return work.finally(trackSaving(() => true));
}

/** Lo que el servidor ha rechazado porque la sesión ha caducado: se repite al volver a entrar con la misma cuenta. */
export function afterSignIn(run: () => void): void {
  const account = localStorage.getItem(AUTH_CHANGED);
  const stop = trackSaving(() => localStorage.getItem(AUTH_CHANGED) === account, () => { stop(); run(); });
}

/** Lo más que se espera a que termine de guardarse. */
const RELOAD_WAIT_MS = 3_000;

/** Prueba a guardar ya lo que falta y espera un momento. Falso si algo se perdería al dejar la página. */
export async function savedInTime(): Promise<boolean> {
  if (isSaving() && navigator.onLine !== false) for (const retry of saving.values()) retry?.();
  const until = Date.now() + RELOAD_WAIT_MS;
  while (isSaving() && navigator.onLine !== false && Date.now() < until) await new Promise((done) => setTimeout(done, 100));
  return !isSaving();
}

/** Recarga pedida por el usuario: espera un momento a lo que se está guardando y, si no llega, el navegador pregunta. */
export async function reloadWhenSaved(): Promise<void> {
  if (!await savedInTime()) window.addEventListener('beforeunload', (e) => e.preventDefault(), { once: true });
  location.reload();
}
