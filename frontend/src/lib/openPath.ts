import { closeAll } from '../components/backClose.ts';
import { confirmLeave } from '../components/unsaved.ts';
import { parseRoute } from '../routes.ts';

/** Va a la dirección de un aviso sin recargar; antes cierra lo abierto, preguntando si hay algo a medias. */
export async function openPath(url: string) {
  await unlocked();
  if (!(await closeAll()) || !(await confirmLeave())) return;
  // «/» es «donde estés»: con un valor que no está en ninguna lista, su ficha sale sobre la pantalla de ahora.
  const path = url.startsWith('/?') && parseRoute(location.pathname) ? location.pathname + url.slice(1) : url;
  // El enrutador (BrowserRouter) sigue el historial: basta con cambiar la entrada y avisarle. En la pantalla en la que
  // ya se está no se añade otra: «Atrás» habría que pulsarlo dos veces.
  if (path.split('?')[0] === location.pathname) history.replaceState(history.state, '', path);
  else history.pushState(null, '', path);
  window.dispatchEvent(new PopStateEvent('popstate'));
}

/** Con el bloqueo de la app puesto, espera a que se quite. */
export async function unlocked(): Promise<void> {
  await new Promise((r) => window.setTimeout(r, 0));
  while (document.documentElement.hasAttribute('data-locked')) await new Promise((r) => window.setTimeout(r, 200));
}
