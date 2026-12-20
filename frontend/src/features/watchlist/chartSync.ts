/**
 * Cursor sincronizado entre los gráficos de una cuadrícula, como «Sincronizar en la disposición: cursor» de
 * TradingView: el gráfico por el que pasa el ratón avisa de la fecha y los demás ponen su cruz en esa vela.
 */
export interface ChartSync {
  /** `t`: la fecha de la vela o `null` al salir del gráfico. */
  emit(from: object, t: string | null): void;
  on(cb: (from: object, t: string | null) => void): () => void;
}

export function createChartSync(): ChartSync {
  const subs = new Set<(from: object, t: string | null) => void>();
  return {
    emit(from, t) {
      for (const cb of subs) cb(from, t);
    },
    on(cb) {
      subs.add(cb);
      return () => { subs.delete(cb); };
    },
  };
}

/** Posición de la última vela que empieza en `t` o antes (otro mercado puede no haber cotizado ese día); -1 si no hay. */
export function indexAtOrBefore(bars: readonly { t: string }[], t: string): number {
  let lo = 0;
  let hi = bars.length - 1;
  let found = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (bars[mid]!.t <= t) {
      found = mid;
      lo = mid + 1;
    } else hi = mid - 1;
  }
  return found;
}
