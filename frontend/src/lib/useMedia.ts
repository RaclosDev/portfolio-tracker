import { useCallback, useSyncExternalStore } from 'react';
import { flushSync } from 'react-dom';

let printing = false;
const printers = new Set<() => void>();
// Al momento y todos a la vez: el navegador cuenta las hojas en cuanto acaba el aviso.
const setPrinting = (now: boolean) => { printing = now; flushSync(() => { for (const change of printers) change(); }); };
let spots: [Element, number][] = [];
const startPrint = () => {
  spots = [document.documentElement, ...document.querySelectorAll('.row-expand .xp')].map((e) => [e, e.scrollTop]);
  setPrinting(true);
};
// En el papel la página es más corta y la ficha no sale: después, cada una vuelve a donde estaba.
const endPrint = () => { setPrinting(false); for (const [e, y] of spots) e.scrollTop = y; };
function onPrint(change: () => void) {
  if (!printers.size) {
    window.addEventListener('beforeprint', startPrint);
    window.addEventListener('afterprint', endPrint);
  }
  printers.add(change);
  return () => {
    printers.delete(change);
    if (printers.size) return;
    window.removeEventListener('beforeprint', startPrint);
    window.removeEventListener('afterprint', endPrint);
  };
}

/** La hoja (A4 con sus márgenes) en píxeles. */
const PAPER = { width: 703, height: 1016 };
/** La media query en el papel: el ancho y el alto son los de la hoja; lo demás (dedo, tema), lo del aparato. */
export const matchesPaper = (query: string) => query.split(',').some((option) => option.split(' and ').every((condition) => {
  const [, limit, side, px] = /\((min|max)-(width|height): ([\d.]+)px\)/.exec(condition) ?? [];
  if (!px) return window.matchMedia(condition.trim()).matches;
  return limit === 'min' ? PAPER[side as 'width'] >= Number(px) : PAPER[side as 'width'] <= Number(px);
}));

/**
 * Si la pantalla cumple la media query, al día cuando cambia (girar el móvil, estrechar la ventana). Al imprimir, si la
 * cumple el papel: el navegador no cambia las consultas de ancho hasta después de contar las hojas, y al recolocarse
 * entonces sobraba una en blanco y las tablas salían cortadas.
 */
export function useMedia(query: string): boolean {
  const subscribe = useCallback(
    (onChange: () => void) => {
      const mq = window.matchMedia(query);
      mq.addEventListener('change', onChange);
      const off = onPrint(onChange);
      return () => {
        mq.removeEventListener('change', onChange);
        off();
      };
    },
    [query],
  );
  return useSyncExternalStore(subscribe, () => (printing ? matchesPaper(query) : window.matchMedia(query).matches), () => false);
}

/** Si se está imprimiendo. */
export const usePrinting = () => useSyncExternalStore(onPrint, () => printing, () => false);

/**
 * El mismo corte que usa la hoja de estilos para el móvil: estrecho, o bajo y táctil (un móvil girado mide más de
 * 700 px de ancho y recibía el diseño de escritorio).
 */
export const MOBILE = '(max-width: 700px), (min-width: 501px) and (max-height: 500px) and (pointer: coarse)';
/** Móvil girado: poca altura, táctil y en horizontal. */
export const LANDSCAPE_PHONE = '(min-width: 501px) and (max-height: 500px) and (pointer: coarse) and (orientation: landscape)';
export const TOUCH = '(pointer: coarse)';
