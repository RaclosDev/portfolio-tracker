import type { IPrimitivePaneRenderer, IPrimitivePaneView, ISeriesPrimitive, Logical, SeriesAttachedParameter, SeriesType, Time } from 'lightweight-charts';

interface MediaTarget {
  useMediaCoordinateSpace: (cb: (scope: { context: CanvasRenderingContext2D; mediaSize: { width: number; height: number } }) => void) => void;
}

/** Sesión de una vela con horario ampliado (sin ella, sesión normal). */
export type ExtSession = 'pre' | 'post' | 'overnight';

/** Fondo de cada sesión, como TradingView: naranja en la preapertura, azul después del cierre y en la nocturna. */
export const EXT_COLORS: Record<ExtSession, string> = {
  pre: 'rgba(255, 152, 0, 0.09)',
  post: 'rgba(41, 98, 255, 0.08)',
  overnight: 'rgba(41, 98, 255, 0.05)',
};

/** Tramos seguidos de velas de la misma sesión fuera de horario: [primera, última, sesión]. */
export function extRuns(sessions: readonly (string | null | undefined)[]): [number, number, ExtSession][] {
  const runs: [number, number, ExtSession][] = [];
  sessions.forEach((s, i) => {
    if (s !== 'pre' && s !== 'post' && s !== 'overnight') return;
    const last = runs.at(-1);
    if (last && last[2] === s && last[1] === i - 1) last[1] = i;
    else runs.push([i, i, s]);
  });
  return runs;
}

/** Sombrea el fondo de las velas de preapertura, después del cierre y sesión nocturna (en intradía). */
export class ExtendedHoursPrimitive implements ISeriesPrimitive<Time> {
  private param: SeriesAttachedParameter<Time, SeriesType> | null = null;
  private runs: [number, number, ExtSession][] = [];
  private readonly view: IPrimitivePaneView;

  constructor() {
    const renderer: IPrimitivePaneRenderer = { draw: (t) => this.draw(t as unknown as MediaTarget) };
    this.view = { renderer: () => renderer, zOrder: () => 'bottom' };
  }

  attached(param: SeriesAttachedParameter<Time, SeriesType>) { this.param = param; }
  detached() { this.param = null; }
  paneViews() { return [this.view]; }

  /** Sesión de cada vela, en el orden del gráfico (vacío o `on` falso: sin sombreado). */
  set(sessions: readonly (string | null | undefined)[], on: boolean) {
    this.runs = on ? extRuns(sessions) : [];
    this.param?.requestUpdate();
  }

  private draw(target: MediaTarget) {
    const ts = this.param?.chart.timeScale();
    if (!ts || !this.runs.length) return;
    target.useMediaCoordinateSpace(({ context: ctx, mediaSize }) => {
      // Media vela a cada lado: la escala de tiempo no admite índices con decimales (devuelve 0).
      const half = ts.options().barSpacing / 2;
      for (const [a, b, s] of this.runs) {
        const c1 = ts.logicalToCoordinate(a as Logical);
        const c2 = ts.logicalToCoordinate(b as Logical);
        if (c1 == null || c2 == null) continue;
        const x1 = c1 - half;
        const x2 = c2 + half;
        if (x2 < 0 || x1 > mediaSize.width) continue;
        ctx.fillStyle = EXT_COLORS[s];
        ctx.fillRect(Math.round(x1), 0, Math.max(1, Math.round(x2) - Math.round(x1)), mediaSize.height);
      }
    });
  }
}
