import type { Candle } from '@/shared';
import type { IPrimitivePaneRenderer, IPrimitivePaneView, ISeriesPrimitive, SeriesAttachedParameter, SeriesType, Time } from 'lightweight-charts';
import { volumeProfile } from './volumeProfile.ts';

interface MediaTarget {
  useMediaCoordinateSpace: (cb: (scope: { context: CanvasRenderingContext2D; mediaSize: { width: number; height: number } }) => void) => void;
}

export interface ProfileOptions {
  rows: number;
  /** % del volumen del área de valor. */
  va: number;
  /** Ancho del perfil, en % del gráfico. */
  width: number;
}

// Colores del perfil de volumen de TradingView: azul al alza, amarillo a la baja, más intensos en el área de valor.
const UP = 'rgba(41, 98, 255, 0.3)';
const UP_VA = 'rgba(41, 98, 255, 0.6)';
const DOWN = 'rgba(251, 192, 45, 0.3)';
const DOWN_VA = 'rgba(251, 192, 45, 0.6)';
const POC = '#F23645';

/** Perfil de volumen del rango visible, pegado a la derecha del gráfico; se recalcula al mover o acercar. */
export class VolumeProfilePrimitive implements ISeriesPrimitive<Time> {
  private param: SeriesAttachedParameter<Time, SeriesType> | null = null;
  private bars: readonly Candle[] = [];
  private opts: ProfileOptions | null = null;
  private readonly view: IPrimitivePaneView;

  constructor() {
    const renderer: IPrimitivePaneRenderer = { draw: (t) => this.draw(t as unknown as MediaTarget) };
    this.view = { renderer: () => renderer, zOrder: () => 'bottom' };
  }

  attached(param: SeriesAttachedParameter<Time, SeriesType>) { this.param = param; }
  detached() { this.param = null; }
  paneViews() { return this.opts ? [this.view] : []; }

  set(bars: readonly Candle[], opts: ProfileOptions | null) {
    this.bars = bars;
    this.opts = opts;
    this.param?.requestUpdate();
  }

  private draw(target: MediaTarget) {
    const p = this.param;
    const o = this.opts;
    if (!p || !o || !this.bars.length) return;
    const range = p.chart.timeScale().getVisibleLogicalRange();
    if (!range) return;
    const from = Math.max(0, Math.ceil(range.from));
    const to = Math.min(this.bars.length - 1, Math.floor(range.to));
    if (to < from) return;
    const prof = volumeProfile(this.bars.slice(from, to + 1), o.rows, o.va);
    if (!prof || prof.max <= 0) return;
    const y = (v: number) => p.series.priceToCoordinate(v);
    target.useMediaCoordinateSpace(({ context: ctx, mediaSize }) => {
      const full = (mediaSize.width * o.width) / 100;
      const right = mediaSize.width;
      ctx.save();
      prof.rows.forEach((r, i) => {
        const y1 = y(r.hi);
        const y2 = y(r.lo);
        if (y1 == null || y2 == null) return;
        const top = Math.min(y1, y2) + 0.5;
        const h = Math.max(1, Math.abs(y2 - y1) - 1);
        const inVa = i >= prof.vaLo && i <= prof.vaHi;
        const wUp = (full * r.up) / prof.max;
        const wDown = (full * r.down) / prof.max;
        ctx.fillStyle = inVa ? UP_VA : UP;
        ctx.fillRect(right - wUp - wDown, top, wUp, h);
        ctx.fillStyle = inVa ? DOWN_VA : DOWN;
        ctx.fillRect(right - wDown, top, wDown, h);
      });
      const pr = prof.rows[prof.poc]!;
      const yp = y((pr.lo + pr.hi) / 2);
      if (yp != null) {
        ctx.strokeStyle = POC;
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(0, Math.round(yp) + 0.5);
        ctx.lineTo(right, Math.round(yp) + 0.5);
        ctx.stroke();
      }
      ctx.restore();
    });
  }
}
