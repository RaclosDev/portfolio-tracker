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
export const MOBILE = '(max-width: 700px), (min-width: 501px) and (max-height: 500px) and (pointer: coarse)';
/** Móvil girado: poca altura, táctil y en horizontal. */
export const LANDSCAPE_PHONE = '(min-width: 501px) and (max-height: 500px) and (pointer: coarse) and (orientation: landscape)';
export const TOUCH = '(pointer: coarse)';
