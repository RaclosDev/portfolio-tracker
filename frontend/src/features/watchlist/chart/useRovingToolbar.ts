import { useEffect, useRef, type RefObject } from 'react';
import { arrowTarget } from './keyNav.ts';

/** Lo que no es un botón de la barra: la cabecera de la ficha, los menús desplegados y sus formularios. */
const OUTSIDE = '.xp-candles__head, [role="menu"], [role="dialog"], form';

const itemsOf = (bar: HTMLElement) =>
  [...bar.querySelectorAll<HTMLElement>('button, a[href], select')].filter(
    (el) => !(el as HTMLButtonElement).disabled && !el.closest(OUTSIDE) && el.getClientRects().length > 0,
  );

/**
 * Barra de herramientas con una sola parada de Tab (tabindex móvil de ARIA): el resto de botones se recorren con las
 * flechas, Inicio y Fin. Las barras del gráfico tienen decenas de botones y, con Tab, había que pasar por todos para
 * llegar al lienzo. Recuerda el último botón usado y se rehace en cada render (los botones cambian con el estado).
 */
export function useRovingToolbar(ref: RefObject<HTMLElement | null>): void {
  const current = useRef(0);
  /** Barra con los manejadores puestos: la de dibujo cambia de elemento al plegarla y desplegarla. */
  const bound = useRef<{ el: HTMLElement; off: () => void } | null>(null);
  useEffect(() => {
    const bar = ref.current;
    if (bound.current?.el !== bar) {
      bound.current?.off();
      bound.current = bar ? { el: bar, off: listen(bar, current) } : null;
    }
    if (!bar) return;
    const items = itemsOf(bar);
    const at = Math.min(current.current, items.length - 1);
    items.forEach((el, i) => { el.tabIndex = i === at ? 0 : -1; });
  });
  useEffect(() => () => { bound.current?.off(); bound.current = null; }, []);
}

function listen(bar: HTMLElement, current: { current: number }): () => void {
  const onFocus = (e: FocusEvent) => {
    const items = itemsOf(bar);
    const i = items.indexOf(e.target as HTMLElement);
    if (i < 0) return;
    current.current = i;
    items.forEach((el, k) => { el.tabIndex = k === i ? 0 : -1; });
  };
  const onKey = (e: KeyboardEvent) => {
    const t = e.target as HTMLElement;
    // Los campos y los menús abiertos usan las flechas para lo suyo.
    if (e.altKey || e.ctrlKey || e.metaKey || t.closest(OUTSIDE) || /^(INPUT|SELECT|TEXTAREA)$/.test(t.tagName)) return;
    const items = itemsOf(bar);
    const i = items.indexOf(t);
    const to = i < 0 ? null : arrowTarget(e.key, i, items.length);
    if (to == null) return;
    e.preventDefault();
    // Que no llegue al gráfico, que usa las flechas para moverse vela a vela.
    e.stopPropagation();
    items[to]!.focus();
  };
  bar.addEventListener('focusin', onFocus);
  bar.addEventListener('keydown', onKey);
  return () => {
    bar.removeEventListener('focusin', onFocus);
    bar.removeEventListener('keydown', onKey);
  };
}
