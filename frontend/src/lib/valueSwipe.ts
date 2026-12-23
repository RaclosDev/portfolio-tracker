import { useEffect, useRef, type RefObject } from 'react';

/** Los valores de al lado en la lista de la que se abrió la ficha; sin uno, por ese lado no hay más. */
export interface Neighbours { prev?: () => void; next?: () => void }

/** Los de al lado de `at` en `list`; `go` recibe el elegido y hacia dónde se va (1, el siguiente). */
export function neighboursOf<T>(list: T[], at: number, go: (to: T, dir: 1 | -1) => void): Neighbours {
  const to = (i: number, dir: 1 | -1) => (at >= 0 && i >= 0 && i < list.length ? () => go(list[i]!, dir) : undefined);
  return { prev: to(at - 1, -1), next: to(at + 1, 1) };
}

/** Cerca del borde manda el gesto de volver del móvil. */
const EDGE = 24;
/** Hasta aquí no se sabe si se desliza de lado o se baja por la ficha. */
const SLOP = 10;
const FAR = 60;
const FLICK = 0.4; // px por ms

/** Qué es un movimiento desde donde se tocó: de lado, hacia abajo, o aún no se sabe. */
export function swipeAxis(dx: number, dy: number): 'x' | 'y' | null {
  if (Math.hypot(dx, dy) < SLOP) return null;
  return Math.abs(dx) > Math.abs(dy) * 1.5 ? 'x' : 'y';
}

/** Al soltar: 1 pasa al siguiente (dedo a la izquierda), -1 al anterior y 0 se queda. */
export function swipeEnd(dx: number, ms: number): 1 | -1 | 0 {
  const far = Math.abs(dx);
  if (far < FAR && !(far >= FAR / 2 && far / Math.max(1, ms) > FLICK)) return 0;
  return dx < 0 ? 1 : -1;
}

const still = () => matchMedia('(prefers-reduced-motion: reduce)').matches;
const HINT = 'watchlist.ficha.swipeSeen';

/** La primera vez, la ficha se asoma un poco: así se ve que se puede deslizar, sin escribirlo. */
function hint(el: HTMLElement) {
  try {
    if (localStorage.getItem(HINT)) return;
    localStorage.setItem(HINT, '1');
  } catch { return; }
  if (still()) return;
  el.animate([{ translate: '0' }, { translate: '-18px', offset: 0.4 }, { translate: '0' }], { duration: 700, delay: 500, easing: 'ease-in-out' });
}

/**
 * Deslizar la cabecera de la ficha del móvil pasa al valor de al lado. Solo la cabecera: debajo hay gráfico y tablas
 * que ya se mueven de lado. La ficha entera acompaña al dedo, y React no repinta mientras se arrastra.
 */
export function useValueSwipe(head: RefObject<HTMLElement | null>, near: Neighbours | undefined) {
  const latest = useRef(near);
  useEffect(() => { latest.current = near; });
  const on = !!(near?.prev || near?.next);
  useEffect(() => {
    const el = head.current;
    const page = el?.closest<HTMLElement>('.xp__main');
    const screen = page?.parentElement;
    if (!on || !el || !page || !screen) return;
    let from: { x: number; y: number; t: number } | null = null;
    let axis: 'x' | null = null;
    let dx = 0;
    const move = (px: number, back = false) => {
      page.style.transition = back && !still() ? 'translate 180ms ease-out' : 'none';
      page.style.translate = px ? `${px}px` : '';
    };
    const start = (e: TouchEvent) => {
      const t = e.touches[0]!;
      const ok = e.touches.length === 1 && t.clientX > EDGE && t.clientX < innerWidth - EDGE && !(e.target as Element).closest('button');
      if (axis) move(0, true);
      from = ok ? { x: t.clientX, y: t.clientY, t: e.timeStamp } : null;
      axis = null;
      dx = 0;
    };
    const drag = (e: TouchEvent) => {
      if (!from) return;
      const t = e.touches[0]!;
      dx = t.clientX - from.x;
      if (!axis) {
        const a = swipeAxis(dx, t.clientY - from.y);
        if (a === 'y') from = null;
        if (a !== 'x') return;
        axis = a;
      }
      // Sin nadie en ese lado, tira y se resiste.
      const free = dx < 0 ? latest.current?.next : latest.current?.prev;
      move(free ? dx * 0.8 : dx * 0.15);
    };
    const end = (e: TouchEvent) => {
      const go = from && axis && e.type === 'touchend' ? swipeEnd(dx, e.timeStamp - from.t) : 0;
      if (axis) move(0, true);
      from = axis = null;
      if (go) (go > 0 ? latest.current?.next : latest.current?.prev)?.();
    };
    el.style.touchAction = 'pan-y';
    screen.style.overflowX = 'hidden'; // al ir a la derecha no se puede desplazar de lado
    el.addEventListener('touchstart', start, { passive: true });
    el.addEventListener('touchmove', drag, { passive: true });
    el.addEventListener('touchend', end);
    el.addEventListener('touchcancel', end);
    hint(page);
    return () => {
      el.removeEventListener('touchstart', start);
      el.removeEventListener('touchmove', drag);
      el.removeEventListener('touchend', end);
      el.removeEventListener('touchcancel', end);
    };
  }, [head, on]);
}

/** Cambia de ficha en el móvil: `show` pone la nueva, que entra desde el lado hacia el que se va, con el foco dentro. */
export function slideTo(dir: 1 | -1, show: () => void) {
  show();
  const xp = document.querySelector<HTMLElement>(':is(.row-expand, .dialog--preview) .xp');
  if (!xp) return;
  xp.style.animation = 'none'; // la entrada de siempre, desde abajo, es para abrirla
  xp.focus({ preventScroll: true });
  if (!still()) xp.querySelector('.xp__main')?.animate([{ translate: `${dir * 48}px`, opacity: 0 }, { translate: '0', opacity: 1 }], { duration: 220, easing: 'cubic-bezier(0.16, 1, 0.3, 1)' });
}

/** Deja a la vista la fila del valor al que se pasa: al cerrar la ficha se está en él, no en el primero que se abrió. */
export function bringRow(row: Element | null) {
  if (!row) return;
  const { top, bottom } = row.getBoundingClientRect();
  const header = document.querySelector('.topbar')?.getBoundingClientRect().bottom ?? 0;
  if (top < header || bottom > innerHeight - 90) row.scrollIntoView({ block: 'center', behavior: 'instant' });
}
