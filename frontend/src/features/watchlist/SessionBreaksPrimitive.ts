import type { IPrimitivePaneRenderer, IPrimitivePaneView, ISeriesPrimitive, Logical, SeriesAttachedParameter, SeriesType, Time } from 'lightweight-charts';

interface MediaTarget {
  useMediaCoordinateSpace: (cb: (scope: { context: CanvasRenderingContext2D; mediaSize: { width: number; height: number } }) => void) => void;
}

/** Separadores de sesión de TradingView: una línea vertical discontinua donde empieza cada día (en intradía). */
export class SessionBreaksPrimitive implements ISeriesPrimitive<Time> {
  private param: SeriesAttachedParameter<Time, SeriesType> | null = null;
  private starts: number[] = [];
  private color = 'rgba(41, 98, 255, 0.45)';
  private readonly view: IPrimitivePaneView;

  constructor() {
    const renderer: IPrimitivePaneRenderer = { draw: (t) => this.draw(t as unknown as MediaTarget) };
    this.view = { renderer: () => renderer, zOrder: () => 'bottom' };
  }

  attached(param: SeriesAttachedParameter<Time, SeriesType>) { this.param = param; }
  detached() { this.param = null; }
  paneViews() { return [this.view]; }

  /** Fechas de las velas (vacío: sin separadores). */
  set(dates: string[], on: boolean) {
    this.starts = on ? dates.flatMap((t, i) => (i > 0 && t.slice(0, 10) !== dates[i - 1]!.slice(0, 10) ? [i] : [])) : [];
    this.param?.requestUpdate();
  }

  private draw(target: MediaTarget) {
    const ts = this.param?.chart.timeScale();
    if (!ts || !this.starts.length) return;
    target.useMediaCoordinateSpace(({ context: ctx, mediaSize }) => {
      ctx.save();
      ctx.strokeStyle = this.color;
      ctx.lineWidth = 1;
      ctx.setLineDash([4, 4]);
      // Media vela antes de la primera del día: la escala de tiempo no admite índices con decimales (devuelve 0).
      const half = ts.options().barSpacing / 2;
      for (const i of this.starts) {
        const c = ts.logicalToCoordinate(i as Logical);
        if (c == null) continue;
        const x = c - half;
        if (x < 0 || x > mediaSize.width) continue;
        ctx.beginPath();
        ctx.moveTo(Math.round(x) + 0.5, 0);
        ctx.lineTo(Math.round(x) + 0.5, mediaSize.height);
        ctx.stroke();
      }
      ctx.restore();
    });
  }
}
