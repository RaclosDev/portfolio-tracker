import { useEffect, useRef } from 'react';

const PULL = 80;

/**
 * Tirar hacia abajo desde arriba del todo para actualizar, en la app instalada (Android e iPhone): allí el navegador
 * no lo hace solo. En una pestaña normal el navegador ya lo hace y no se duplica. Mientras se tira, `html` lleva
 * `--pull` (0 a 1) para dibujar el indicador, y `is-pulling` / `is-refreshing`.
 */
export function usePullToRefresh(onRefresh: () => Promise<unknown> | void, enabled = true) {
  const cb = useRef(onRefresh);
  cb.current = onRefresh;
  useEffect(() => {
    const standalone = matchMedia('(display-mode: standalone)').matches || (navigator as { standalone?: boolean }).standalone === true;
    if (!enabled || !standalone || !matchMedia('(pointer: coarse)').matches) return;
    const root = document.documentElement;
    let startY: number | null = null;
    let dist = 0;
    const set = (d: number) => {
      dist = d;
      root.style.setProperty('--pull', String(Math.min(1, d / PULL)));
      root.classList.toggle('is-pulling', d > 0);
    };
    const onStart = (e: TouchEvent) => {
      // Solo desde arriba del todo y fuera de diálogos, gráficos y listas con su propio scroll.
      const t = e.target as Element;
      startY = window.scrollY <= 0 && e.touches.length === 1 && !t.closest('dialog, .xp-candles, [data-no-pull]') ? e.touches[0]!.clientY : null;
    };
    const onMove = (e: TouchEvent) => {
      if (startY == null) return;
      const d = e.touches[0]!.clientY - startY;
      if (d <= 0 || window.scrollY > 0) return set(0);
      set(d * 0.5);
    };
    const onEnd = async () => {
      if (startY == null) return;
      startY = null;
      const go = dist >= PULL;
      set(0);
      if (!go) return;
      root.classList.add('is-refreshing');
      try {
        await cb.current();
      } finally {
        root.classList.remove('is-refreshing');
      }
    };
    window.addEventListener('touchstart', onStart, { passive: true });
    window.addEventListener('touchmove', onMove, { passive: true });
    window.addEventListener('touchend', onEnd);
    window.addEventListener('touchcancel', onEnd);
    return () => {
      window.removeEventListener('touchstart', onStart);
      window.removeEventListener('touchmove', onMove);
      window.removeEventListener('touchend', onEnd);
      window.removeEventListener('touchcancel', onEnd);
      set(0);
    };
  }, [enabled]);
}
