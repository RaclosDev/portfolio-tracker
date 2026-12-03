import { useCallback, useSyncExternalStore } from 'react';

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

/**
 * El mismo corte que usa la hoja de estilos para el móvil: estrecho, o bajo y táctil (un móvil girado mide más de
 * 700 px de ancho y recibía el diseño de escritorio).
 */
export const MOBILE = '(max-width: 700px), (max-height: 500px) and (pointer: coarse)';
/** Móvil girado: poca altura, táctil y en horizontal. */
export const LANDSCAPE_PHONE = '(max-height: 500px) and (pointer: coarse) and (orientation: landscape)';
/**
 * Dos columnas (lista a la izquierda, ficha a la derecha) en tabletas y móviles plegables abiertos, en vertical
 * y en horizontal: pantalla táctil de 720 px o más de ancho que no sea un móvil en horizontal (A1, max-height 500).
 */
export const TWO_COL = '(min-width: 720px) and (min-height: 501px) and (pointer: coarse)';
export const TOUCH = '(pointer: coarse)';
