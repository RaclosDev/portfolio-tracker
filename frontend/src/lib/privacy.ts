import { useSyncExternalStore } from 'react';

/**
 * Modo privado: oculta tus importes (euros, número de acciones, totales) y deja a la vista los %, los precios por
 * acción y los gráficos de precio. Para abrir la app en público o enseñar la pantalla en una reunión. Es de cada
 * dispositivo. Lo aplican `money()` y `qty()` al formatear, así que llega a todas las pantallas a la vez.
 */
const KEY = 'watchlist.privado';
export const HIDDEN = '•••';

let on = (() => {
  try {
    return localStorage.getItem(KEY) === '1';
  } catch {
    return false;
  }
})();
const listeners = new Set<() => void>();

export const isPrivate = () => on;

/** «Se venden 100 acciones pero solo hay 40.» (de la app o del servidor) dice cuántas tienes: en privado, sin cifras. */
export const privateText = (text: string) =>
  on ? text.replace(/([Ss]e venden )\S+( acciones pero solo hay )\S+(?=\.(\s|$))/g, `$1${HIDDEN}$2${HIDDEN}`) : text;

export function setPrivate(next: boolean) {
  if (next === on) return;
  try {
    localStorage.setItem(KEY, next ? '1' : '0');
  } catch {
    /* sin almacenamiento: solo esta sesión */
  }
  apply(next);
}

function apply(next: boolean) {
  if (next === on) return;
  on = next;
  document.documentElement.classList.toggle('is-private', next);
  listeners.forEach((l) => l());
}

const subscribe = (l: () => void) => {
  listeners.add(l);
  return () => listeners.delete(l);
};

/** El estado del modo privado, al día (vuelve a pintar quien lo use al cambiarlo). */
export const usePrivate = () => useSyncExternalStore(subscribe, isPrivate, () => false);

if (typeof document !== 'undefined') {
  document.documentElement.classList.toggle('is-private', on);
  // Puesto o quitado en otra pestaña: aquí también, sin volver a guardarlo.
  if (typeof window !== 'undefined') window.addEventListener('storage', (e) => {
    if (e.key === KEY) apply(e.newValue === '1');
  });
}
