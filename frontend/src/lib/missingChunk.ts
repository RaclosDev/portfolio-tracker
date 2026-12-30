import { dismissToast, toast } from '../components/feedback.tsx';
import { hasUnsaved } from '../components/unsaved.ts';
import { reloadWhenSaved } from './saving.ts';
import { serverPage } from './serverPage.ts';

let shown = 0;
let quiet = 0;
const quietFailures = new WeakSet<object>();

/** Baja un trozo por si hace falta luego: si no se puede, nada cambia en la pantalla. */
export async function preloadQuietly(load: () => Promise<unknown>): Promise<void> {
  quiet++;
  try {
    await load();
  } catch (e) { // se volverá a pedir al usarlo
    if (e instanceof Object) quietFailures.add(e);
  } finally {
    quiet--;
  }
}

export const withdrawReload = () => dismissToast(shown);

/** Con algo a medias no se recarga sola: se dice y se ofrece (el navegador pregunta antes de perder lo escrito). */
export function offerReload(message = 'No se ha podido cargar una parte de la app.', duration?: number): void {
  withdrawReload();
  shown = toast(message, { kind: 'error', duration, action: { label: 'Recargar', onClick: reloadWhenSaved } });
}

/**
 * Tras una publicación los trozos de la versión anterior dejan de existir: si uno no carga, se
 * recarga para coger la nueva (una vez por minuto como mucho, para no entrar en bucle). Sin conexión, o si el servidor
 * no contesta aunque el navegador diga que hay red, no: la recarga no arreglaba nada y se perdía lo que hubiera a
 * medias. El fallo llega al límite de errores de esa parte, que avisa y deja reintentar (App.tsx).
 */
export function onMissingChunk(event?: Event & { payload?: unknown }): void {
  const error = event?.payload;
  if (!quiet || !(error instanceof Object)) return void recover();
  // Con algo bajando por adelantado hay que saber cuál ha fallado: el aviso llega antes que el error a quien lo pidió.
  setTimeout(() => { if (!quietFailures.has(error)) void recover(); });
}

let checking = false;

async function recover(): Promise<void> {
  if (checking || navigator.onLine === false) return;
  checking = true;
  const there = await serverPage();
  checking = false;
  if (!there) {
    // Con algo a medias, el límite de errores de esa parte no dice nada (ver `sectionBoundary.tsx`).
    if (hasUnsaved()) toast('No se ha podido cargar una parte de la app.', { kind: 'error' });
    return;
  }
  if (hasUnsaved()) return offerReload();
  const last = Number(sessionStorage.getItem('watchlist.chunkReload') ?? 0);
  if (Date.now() - last < 60_000) return;
  sessionStorage.setItem('watchlist.chunkReload', String(Date.now()));
  // Si no queda apuntado (almacenamiento bloqueado o lleno), recargar sola podría no acabar nunca.
  if (!(sessionStorage instanceof Storage) || Number(sessionStorage.getItem('watchlist.chunkReload') ?? 0) <= last) return offerReload();
  void reloadWhenSaved();
}
