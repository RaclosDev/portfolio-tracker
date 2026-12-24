import { useCallback, useSyncExternalStore } from 'react';
import { flushSync } from 'react-dom';

/** Si la pantalla cumple la media query, al día cuando cambia (girar el móvil, estrechar la ventana). */
export function useMedia(query: string): boolean {
  const subscribe = useCallback(
    (onChange: () => void) => {
      const mq = window.matchMedia(query);
      mq.addEventListener('change', onChange);
      return () => mq.removeEventListener('change', onChange);
    },
    [query],
  );
  return useSyncExternalStore(subscribe, () => window.matchMedia(query).matches, () => false);
}

let printing = false;
function onPrint(change: () => void) {
  // Al momento: el navegador cuenta las hojas en cuanto acaba el aviso.
  const set = (now: boolean) => () => { printing = now; flushSync(change); };
  const [start, end] = [set(true), set(false)];
  window.addEventListener('beforeprint', start);
  window.addEventListener('afterprint', end);
  return () => {
    window.removeEventListener('beforeprint', start);
    window.removeEventListener('afterprint', end);
  };
}
/**
 * Si se está imprimiendo. Lo que se coloca con `useMedia` tiene que ir ya como en el papel: las consultas de ancho no
 * cambian hasta después de contar las hojas, y al recolocarse entonces sobraba una en blanco.
 */
export const usePrinting = () => useSyncExternalStore(onPrint, () => printing, () => false);

/**
 * El mismo corte que usa la hoja de estilos para el móvil: estrecho, o bajo y táctil (un móvil girado mide más de
 * 700 px de ancho y recibía el diseño de escritorio).
 */
export const MOBILE = '(max-width: 700px), (min-width: 501px) and (max-height: 500px) and (pointer: coarse)';
/** Móvil girado: poca altura, táctil y en horizontal. */
export const LANDSCAPE_PHONE = '(min-width: 501px) and (max-height: 500px) and (pointer: coarse) and (orientation: landscape)';
export const TOUCH = '(pointer: coarse)';
