import type { ChartDrawing, ChartPoint } from '@/shared';
import type {
  IPrimitivePaneRenderer,
  IPrimitivePaneView,
  ISeriesPrimitive,
  ISeriesPrimitiveAxisView,
  Logical,
  SeriesAttachedParameter,
  SeriesType,
  Time,
} from 'lightweight-charts';
import { esFixed } from './chart/constants.ts';
import type { BarGrid } from '../../lib/barGrid.ts';
import { channelOffset, DEFAULT_DRAWING_COLOR, FIB_EXT_LEVELS, FIB_LEVELS, FIB_TIME, GANN_RATIOS, regression, round7, toLogical, type Step } from './chartDrawing.ts';

export type XY = [number, number];
export type Seg = [number, number, number, number];
/** Geometría en pantalla de un dibujo: trazos y zonas (para pintarlo y para saber si se ha pulsado) y asas. */
export interface Geo {
  lines: Seg[];
  areas: XY[][];
  /** Una por punto guardado, en el mismo orden (null si no cabe en pantalla). */
  handles: (XY | null)[];
}
/** Un dibujo, o el que se está creando (con los puntos que lleva). */
export type Shape = Pick<ChartDrawing, 'type' | 'points'> & Partial<Omit<ChartDrawing, 'type' | 'points'>>;
export interface Measure {
  a: ChartPoint;
  b: ChartPoint;
  done: boolean;
}

const EMPTY: Geo = { lines: [], areas: [], handles: [] };
const FIB_COLORS = ['#787b86', '#f23645', '#ff9800', '#4caf50', '#089981', '#00bcd4', '#787b86'];
const DASH: Record<NonNullable<ChartDrawing['style']>, number[]> = { solid: [], dashed: [6, 4], dotted: [1.5, 3] };
/** La misma letra que la app (Inter), como los ejes del gráfico. */
const FONT = "'Inter Variable', Inter, 'Segoe UI', system-ui, sans-serif";
const LABEL_FONT = `11px ${FONT}`;
export const TEXT_FONT = `600 14px ${FONT}`;
export const DEFAULT_TEXT = 'Texto';

const box = (x0: number, y0: number, x1: number, y1: number): XY[] => [[x0, y0], [x1, y0], [x1, y1], [x0, y1]];
/** Contorno de un círculo o elipse como polígono (para pintarlo y para saber si se pulsa dentro). */
const ring = (cx: number, cy: number, rx: number, ry: number): XY[] =>
  Array.from({ length: 48 }, (_, i) => [cx + rx * Math.cos((i / 48) * Math.PI * 2), cy + ry * Math.sin((i / 48) * Math.PI * 2)] as XY);
const GANN_BOX = [0, 0.25, 0.382, 0.5, 0.618, 0.75, 1];
const FIB_CHANNEL_LEVELS = [0, 0.382, 0.5, 0.618, 1, 1.618, 2.618];
const edges = (poly: XY[]): Seg[] => poly.map((p, i) => [...p, ...poly[(i + 1) % poly.length]!] as Seg);

let measureCtx: CanvasRenderingContext2D | null = null;
function textWidth(text: string): number {
  measureCtx ??= document.createElement('canvas').getContext('2d');
  if (!measureCtx) return text.length * 8;
  measureCtx.font = TEXT_FONT;
  return measureCtx.measureText(text).width;
}

/** Prolonga la recta de `a` a `b` más allá de `b`, hasta el borde del panel. */
function extend(a: XY, b: XY, w: number, h: number): XY {
  const dx = b[0] - a[0];
  const dy = b[1] - a[1];
  const ks: number[] = [];
  if (dx) ks.push(((dx > 0 ? w : 0) - a[0]) / dx);
  if (dy) ks.push(((dy > 0 ? h : 0) - a[1]) / dy);
  if (!ks.length) return b;
  const k = Math.max(1, Math.min(...ks));
  return [a[0] + dx * k, a[1] + dy * k];
}

/** Cifras con coma decimal, como el resto de la app («16,5851», no «16.5851»). */
const es = esFixed;
const fmtDate = (t: string) =>
  t.length > 10
    ? new Date(t).toLocaleString('es-ES', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' })
    : new Date(`${t}T12:00:00Z`).toLocaleDateString('es-ES', { day: 'numeric', month: 'short', year: '2-digit' });

function axisView(coord: () => number | null, text: string, back: string): ISeriesPrimitiveAxisView {
  return {
    coordinate: () => coord() ?? -10_000,
    visible: () => coord() != null,
    text: () => text,
    textColor: () => '#ffffff',
    backColor: () => back,
  };
}

interface MediaScope {
  context: CanvasRenderingContext2D;
  mediaSize: { width: number; height: number };
}
interface MediaTarget {
  useMediaCoordinateSpace: (cb: (scope: MediaScope) => void) => void;
}

/**
 * Pinta los dibujos en el lienzo del gráfico, con sus etiquetas en los ejes, el dibujo que se está creando y
 * la regla de medir. También calcula su geometría en pantalla, que es lo que usa el gráfico para seleccionar
 * y arrastrar.
 */
export class DrawingsPrimitive implements ISeriesPrimitive<Time> {
  drawings: ChartDrawing[] = [];
  selected: string | null = null;
  /** Otros dibujos de la selección múltiple (Ctrl + clic). */
  multi = new Set<string>();
  preview: Shape | null = null;
  measure: Measure | null = null;
  hidden = false;
  dates: string[] = [];
  /** Cierres alineados con `dates` (para el canal de regresión). */
  closes: number[] = [];
  step: Step = 'D';
  /** Velas juntadas en cada una («25D»). */
  mult = 1;
  /** Las velas de cada sesión del valor, para lo que cae fuera de las que hay. */
  grid: BarGrid | undefined;
  precision = 2;
  colors = { text: '#5b6372', up: '#16a34a', down: '#dc2626' };
  width = 0;
  height = 0;
  private param: SeriesAttachedParameter<Time, SeriesType> | null = null;
  private view: IPrimitivePaneView;
  private priceViews: ISeriesPrimitiveAxisView[] = [];
  private timeViews: ISeriesPrimitiveAxisView[] = [];

  constructor() {
    const renderer: IPrimitivePaneRenderer = { draw: (target) => this.draw(target as unknown as MediaTarget) };
    this.view = { renderer: () => renderer, zOrder: () => 'top' };
  }

  attached(param: SeriesAttachedParameter<Time, SeriesType>) {
    this.param = param;
    this.refreshAxis();
  }
  detached() { this.param = null; }
  paneViews() { return [this.view]; }
  priceAxisViews() { return this.priceViews; }
  timeAxisViews() { return this.timeViews; }

  /** Tras cambiar los dibujos o los datos: rehace las etiquetas de los ejes y repinta. */
  update() {
    this.refreshAxis();
    this.param?.requestUpdate();
  }

  private refreshAxis() {
    const shown = this.hidden ? [] : this.drawings.filter((d) => this.visible(d));
    this.priceViews = shown
      .filter((d) => d.type === 'hline' || d.type === 'hray')
      .map((d) => {
        const p = d.points[0]!.p;
        return axisView(() => this.y(p), es(p, this.precision), d.color ?? DEFAULT_DRAWING_COLOR);
      });
    this.timeViews = shown
      .filter((d) => d.type === 'vline')
      .map((d) => {
        const t = d.points[0]!.t;
        return axisView(() => this.x(t), fmtDate(t), d.color ?? DEFAULT_DRAWING_COLOR);
      });
  }

  /** Visibilidad por intervalo: un dibujo puede ocultarse en algunos intervalos. */
  visible(d: Shape) {
    return !d.hideOn?.includes(this.step);
  }
  private lx(l: number): number | null {
    return this.param?.chart.timeScale().logicalToCoordinate(l as Logical) ?? null;
  }
  private log(t: string) {
    return toLogical(this.dates, t, this.step, this.mult, this.grid);
  }

  x(t: string): number | null {
    return this.param?.chart.timeScale().logicalToCoordinate(toLogical(this.dates, t, this.step, this.mult, this.grid) as Logical) ?? null;
  }
  y(p: number): number | null {
    return this.param?.series.priceToCoordinate(p) ?? null;
  }
  xy(point: ChartPoint): XY | null {
    const x = this.x(point.t);
    const y = this.y(point.p);
    return x == null || y == null ? null : [x, y];
  }

  /** Esquina del texto anclado (fracción del panel guardada en `levels`), sin que se salga por abajo ni por la derecha. */
  private anchor(d: Shape, dx = 0, dy = 0): XY {
    const [fx = 0.1, fy = 0.1] = d.levels ?? [];
    const w = textWidth(d.text || DEFAULT_TEXT);
    return [Math.max(0, Math.min(this.width - w - 4, fx * this.width + dx)), Math.max(0, Math.min(this.height - 24, fy * this.height + dy))];
  }
  /** Texto anclado llevado `dx`, `dy` píxeles desde donde se ve. */
  moveAnchored(d: ChartDrawing, dx: number, dy: number): ChartDrawing {
    if (!this.width || !this.height) return d;
    const [x0, y0] = this.anchor(d);
    const [x, y] = this.anchor({ ...d, levels: [x0 / this.width, y0 / this.height] }, dx, dy);
    return { ...d, levels: [round7(x / this.width), round7(y / this.height)] };
  }

  geo(d: Shape): Geo {
    const W = this.width;
    const H = this.height;
    const [p0, p1, p2] = d.points;
    if (!p0) return EMPTY;
    if (d.type === 'hline') {
      const y = this.y(p0.p);
      return y == null ? EMPTY : { lines: [[0, y, W, y]], areas: [], handles: [[W / 2, y]] };
    }
    if (d.type === 'vline') {
      const x = this.x(p0.t);
      return x == null ? EMPTY : { lines: [[x, 0, x, H]], areas: [], handles: [[x, H / 2]] };
    }
    if (d.type === 'anchoredtext') {
      const [x, top] = this.anchor(d);
      const y = top + 18;
      const w = textWidth(d.text || DEFAULT_TEXT);
      return { lines: [], areas: [box(x - 4, y - 18, x + w + 4, y + 5)], handles: [[x, y]] };
    }
    const a = this.xy(p0);
    if (!a) return EMPTY;
    if (d.type === 'comment') {
      // Bocadillo de cómic con su pico apuntando al punto.
      const w = Math.min(240, textWidth(d.text || DEFAULT_TEXT) * 0.85 + 20);
      const x0 = a[0] - 12;
      const y1 = a[1] - 12;
      const y0 = y1 - 28;
      const bubble: XY[] = [[x0, y0], [x0 + w, y0], [x0 + w, y1], [a[0] + 4, y1], a, [a[0] - 4, y1], [x0, y1]];
      return { lines: edges(bubble), areas: [bubble], handles: [a] };
    }
    if (d.type === 'signpost') {
      // Señal: un mástil desde la vela y un cartel arriba con el texto.
      const w = Math.min(200, textWidth(d.text || DEFAULT_TEXT) * 0.85 + 16);
      const top = a[1] - 46;
      return { lines: [[a[0], a[1], a[0], top]], areas: [box(a[0] - w / 2, top - 24, a[0] + w / 2, top)], handles: [a] };
    }
    if (d.type === 'hray') return { lines: [[a[0], a[1], Math.max(W, a[0]), a[1]]], areas: [], handles: [a] };
    if (d.type === 'cross') return { lines: [[0, a[1], W, a[1]], [a[0], 0, a[0], H]], areas: [], handles: [a] };
    if (d.type === 'pricelabel') {
      const w = textWidth(es(p0.p, this.precision)) * 0.8 + 16;
      return { lines: [], areas: [[a, [a[0] + 8, a[1] - 22], [a[0] + 8 + w, a[1] - 22], [a[0] + 8 + w, a[1] - 4], [a[0] + 14, a[1] - 4]]], handles: [a] };
    }
    if (d.type === 'flag') return { lines: [[a[0], a[1], a[0], a[1] - 26]], areas: [[[a[0], a[1] - 26], [a[0] + 18, a[1] - 21], [a[0], a[1] - 15]]], handles: [a] };
    if (d.type === 'note') {
      const w = Math.min(240, textWidth(d.text || DEFAULT_TEXT) * 0.85 + 16);
      return { lines: [], areas: [box(a[0] + 10, a[1] - 34, a[0] + 10 + w, a[1] - 10), box(a[0] - 5, a[1] - 5, a[0] + 5, a[1] + 5)], handles: [a] };
    }
    if (d.type === 'brush' || d.type === 'path') {
      const pts = d.points.map((q) => this.xy(q));
      const lines: Seg[] = [];
      for (let i = 1; i < pts.length; i++) {
        const u = pts[i - 1];
        const v = pts[i];
        if (u && v) lines.push([...u, ...v]);
      }
      return { lines, areas: [], handles: pts.map((q, i) => (i === 0 || i === pts.length - 1 ? q : null)) };
    }
    if (d.type === 'emoji') return { lines: [], areas: [box(a[0] - 15, a[1] - 15, a[0] + 15, a[1] + 15)], handles: [a] };
    if (d.type === 'arc' || d.type === 'curve' || d.type === 'rotrect') {
      const b0 = p1 ? this.xy(p1) : null;
      const c0 = p2 ? this.xy(p2) : null;
      if (!b0) return { lines: [], areas: [], handles: [a] };
      if (!c0) return { lines: [[...a, ...b0]], areas: [], handles: [a, b0] };
      if (d.type === 'rotrect') {
        // Rectángulo girado: el primer lado de A a B y el ancho hasta donde está el tercer punto.
        const len = Math.hypot(b0[0] - a[0], b0[1] - a[1]) || 1;
        const n: XY = [-(b0[1] - a[1]) / len, (b0[0] - a[0]) / len];
        const dist = (c0[0] - b0[0]) * n[0] + (c0[1] - b0[1]) * n[1];
        const poly: XY[] = [a, b0, [b0[0] + n[0] * dist, b0[1] + n[1] * dist], [a[0] + n[0] * dist, a[1] + n[1] * dist]];
        return { lines: edges(poly), areas: [poly], handles: [a, b0, c0] };
      }
      // Arco y curva: la curva va de A a B pasando por el tercer punto (el que la dobla).
      const ctrl: XY = [2 * c0[0] - (a[0] + b0[0]) / 2, 2 * c0[1] - (a[1] + b0[1]) / 2];
      const pts: XY[] = [];
      for (let i = 0; i <= 32; i++) {
        const t = i / 32;
        const u = 1 - t;
        pts.push([u * u * a[0] + 2 * u * t * ctrl[0] + t * t * b0[0], u * u * a[1] + 2 * u * t * ctrl[1] + t * t * b0[1]]);
      }
      const lines: Seg[] = pts.slice(1).map((q, i) => [...pts[i]!, ...q] as Seg);
      return { lines, areas: d.type === 'arc' ? [pts] : [], handles: [a, b0, c0] };
    }
    if (d.type === 'abcd' || d.type === 'xabcd' || d.type === 'hs' || d.type === 'elliott' || d.type === 'triangle'
      || d.type === 'cypher' || d.type === 'threedrives' || d.type === 'trianglepat' || d.type === 'elliottabc') {
      const pts = d.points.map((q) => this.xy(q));
      if (pts.some((q) => !q)) return { lines: [], areas: [], handles: pts };
      const ps = pts as XY[];
      const lines: Seg[] = ps.slice(1).map((q, i) => [...ps[i]!, ...q] as Seg);
      if (d.type === 'triangle' && ps.length === 3) lines.push([...ps[2]!, ...ps[0]!]);
      const areas: XY[][] = d.type === 'triangle' && ps.length === 3 ? [ps]
        : d.type === 'xabcd' || d.type === 'cypher' ? [ps.slice(0, 3), ps.slice(2, 5)].filter((t) => t.length === 3)
        : [];
      return { lines, areas, handles: ps };
    }
    if (d.type === 'text') {
      const w = textWidth(d.text || DEFAULT_TEXT);
      return { lines: [], areas: [box(a[0] - 4, a[1] - 18, a[0] + w + 4, a[1] + 5)], handles: [a] };
    }
    const b = p1 ? this.xy(p1) : null;
    if (!b) return { lines: [], areas: [], handles: [a] };
    const c = p2 ? this.xy(p2) : null;
    switch (d.type) {
      case 'circle': {
        const r = Math.hypot(b[0] - a[0], b[1] - a[1]);
        const poly = ring(a[0], a[1], r, r);
        return { lines: edges(poly), areas: [poly], handles: [a, b] };
      }
      case 'ellipse': {
        const poly = ring((a[0] + b[0]) / 2, (a[1] + b[1]) / 2, Math.abs(b[0] - a[0]) / 2, Math.abs(b[1] - a[1]) / 2);
        return { lines: edges(poly), areas: [poly], handles: [a, b] };
      }
      case 'callout': {
        const w = Math.min(260, textWidth(d.text || DEFAULT_TEXT) * 0.85 + 16);
        return { lines: [[...a, ...b]], areas: [box(b[0], b[1] - 14, b[0] + w, b[1] + 12)], handles: [a, b] };
      }
      case 'pricerange': case 'daterange': case 'datepricerange': {
        const poly = box(a[0], a[1], b[0], b[1]);
        return { lines: [], areas: [poly], handles: [a, b] };
      }
      case 'gannbox': {
        const lines: Seg[] = [];
        for (const k of GANN_BOX) {
          const y = a[1] + (b[1] - a[1]) * k;
          const x = a[0] + (b[0] - a[0]) * k;
          lines.push([a[0], y, b[0], y], [x, a[1], x, b[1]]);
        }
        lines.push([...a, ...b], [a[0], b[1], b[0], a[1]]);
        return { lines, areas: [box(a[0], a[1], b[0], b[1])], handles: [a, b] };
      }
      case 'gannsquare': {
        // Cuadrado de Gann: rejilla en octavos, las dos diagonales, las dos medianas y los arcos desde la esquina.
        const lines: Seg[] = [];
        for (let i = 0; i <= 8; i++) {
          const k = i / 8;
          const y = a[1] + (b[1] - a[1]) * k;
          const x = a[0] + (b[0] - a[0]) * k;
          lines.push([a[0], y, b[0], y], [x, a[1], x, b[1]]);
        }
        lines.push([...a, ...b], [a[0], b[1], b[0], a[1]]);
        const rx = b[0] - a[0];
        const ry = b[1] - a[1];
        for (const r of [0.5, 1]) {
          const pts: XY[] = [];
          for (let i = 0; i <= 16; i++) {
            const t = (i / 16) * (Math.PI / 2);
            pts.push([a[0] + rx * r * Math.cos(t), a[1] + ry * r * Math.sin(t)]);
          }
          lines.push(...pts.slice(1).map((q, i) => [...pts[i]!, ...q] as Seg));
        }
        return { lines, areas: [box(a[0], a[1], b[0], b[1])], handles: [a, b] };
      }
      case 'pricenote': {
        const label = es(p0.p, this.precision);
        const w = textWidth(label) * 0.8 + 16;
        const dir = b[0] >= a[0] ? 1 : -1;
        const x1 = dir > 0 ? b[0] : b[0] - w;
        return { lines: [[...a, ...b]], areas: [box(x1, b[1] - 11, x1 + w, b[1] + 11)], handles: [a, b] };
      }
      case 'gannfan': {
        const dx = b[0] - a[0];
        const dy = b[1] - a[1];
        const lines = GANN_RATIOS.map(([, r]) => {
          const end: XY = r >= 1 ? [a[0] + dx / r, a[1] + dy] : [a[0] + dx, a[1] + dy * r];
          return [...a, ...extend(a, end, W, H)] as Seg;
        });
        return { lines, areas: [], handles: [a, b] };
      }
      case 'fibfan': {
        const lines = FIB_LEVELS.filter((l) => l > 0 && l < 1).concat([0]).map((l) => {
          const end: XY = [b[0], b[1] + (a[1] - b[1]) * l];
          return [...a, ...extend(a, end, W, H)] as Seg;
        });
        return { lines, areas: [], handles: [a, b] };
      }
      case 'fibtime': {
        const la = this.log(p0.t);
        const unit = this.log(p1!.t) - la;
        const lines: Seg[] = [];
        for (const n of FIB_TIME) {
          const x = this.lx(la + n * unit);
          // También las que quedan fuera: el número y el color de cada una van por su orden.
          if (x != null) lines.push([x, 0, x, H]);
        }
        return { lines, areas: [], handles: [a, b] };
      }
      case 'regression': {
        const la = Math.round(this.log(p0.t));
        const lb = Math.round(this.log(p1!.t));
        const r = regression(this.closes, Math.min(la, lb), Math.max(la, lb));
        if (!r) return { lines: [[...a, ...b]], areas: [], handles: [a, b] };
        const at = (l: number, off: number): XY | null => {
          const x = this.lx(l);
          const y = this.y(r.a + r.b * (l - Math.min(la, lb)) + off);
          return x == null || y == null ? null : [x, y];
        };
        const l0 = Math.min(la, lb);
        const l1 = Math.max(la, lb);
        const mid0 = at(l0, 0); const mid1 = at(l1, 0);
        const up0 = at(l0, 2 * r.sd); const up1 = at(l1, 2 * r.sd);
        const dn0 = at(l0, -2 * r.sd); const dn1 = at(l1, -2 * r.sd);
        if (!mid0 || !mid1 || !up0 || !up1 || !dn0 || !dn1) return EMPTY;
        return { lines: [[...up0, ...up1], [...mid0, ...mid1], [...dn0, ...dn1]], areas: [[up0, up1, dn1, dn0]], handles: la <= lb ? [mid0, mid1] : [mid1, mid0] };
      }
      case 'pitchfork': {
        if (!c) return { lines: [[...a, ...b]], areas: [], handles: [a, b] };
        const m: XY = [(b[0] + c[0]) / 2, (b[1] + c[1]) / 2];
        const dir: XY = [m[0] - a[0], m[1] - a[1]];
        const far = (p: XY) => extend(p, [p[0] + dir[0], p[1] + dir[1]], W, H);
        const fb = far(b);
        const fc = far(c);
        return { lines: [[...a, ...far(a)], [...b, ...fb], [...c, ...fc], [...b, ...c]], areas: [[b, fb, fc, c]], handles: [a, b, c] };
      }
      case 'fibext': {
        if (!c) return { lines: [[...a, ...b]], areas: [], handles: [a, b] };
        const levels = d.levels ?? FIB_EXT_LEVELS;
        const x0 = c[0];
        const x1 = c[0] + Math.max(60, Math.abs(b[0] - a[0]));
        const ys = levels.map((l) => this.y(p2!.p + (p1!.p - p0.p) * l));
        if (ys.some((y) => y == null)) return EMPTY;
        return { lines: ys.map((y) => [x0, y!, x1, y!] as Seg), areas: [box(x0, ys[0]!, x1, ys.at(-1)!)], handles: [a, b, c] };
      }
      case 'fibchannel': {
        if (!c) return { lines: [[...a, ...b]], areas: [], handles: [a, b] };
        const off = channelOffset(this.dates, [p0, p1!, p2!], this.step, this.mult, this.grid);
        const levels = d.levels ?? FIB_CHANNEL_LEVELS;
        const lines: Seg[] = [];
        for (const l of levels) {
          const qa = this.xy({ t: p0.t, p: p0.p + off * l });
          const qb = this.xy({ t: p1!.t, p: p1!.p + off * l });
          if (qa && qb) lines.push([...qa, ...qb]);
        }
        return { lines, areas: [], handles: [a, b, c] };
      }
      case 'ray':
        return { lines: [[...a, ...extend(a, b, W, H)]], areas: [], handles: [a, b] };
      case 'extended':
        return { lines: [[...extend(b, a, W, H), ...extend(a, b, W, H)]], areas: [], handles: [a, b] };
      case 'rect': {
        const poly = box(a[0], a[1], b[0], b[1]);
        return { lines: edges(poly), areas: [poly], handles: [a, b] };
      }
      case 'fib': {
        const x0 = Math.min(a[0], b[0]);
        const x1 = Math.max(a[0], b[0]);
        const ys = (d.levels ?? FIB_LEVELS).map((l) => this.y(p1!.p + (p0.p - p1!.p) * l));
        if (ys.some((y) => y == null)) return EMPTY;
        return { lines: ys.map((y) => [x0, y!, x1, y!] as Seg), areas: [box(x0, a[1], x1, b[1])], handles: [a, b] };
      }
      case 'channel': {
        if (!p2) return { lines: [[...a, ...b]], areas: [], handles: [a, b] };
        const off = channelOffset(this.dates, [p0, p1!, p2], this.step, this.mult, this.grid);
        const qa = this.xy({ t: p0.t, p: p0.p + off });
        const qb = this.xy({ t: p1!.t, p: p1!.p + off });
        if (!qa || !qb) return { lines: [[...a, ...b]], areas: [], handles: [a, b, this.xy(p2)] };
        return { lines: [[...a, ...b], [...qa, ...qb]], areas: [[a, b, qb, qa]], handles: [a, b, this.xy(p2)] };
      }
      case 'long':
      case 'short': {
        const ys = p2 ? this.y(p2.p) : null;
        if (ys == null) return EMPTY;
        return {
          lines: [[a[0], a[1], b[0], a[1]]],
          areas: [box(a[0], b[1], b[0], ys)],
          handles: [a, b, [a[0], ys]],
        };
      }
      default: // tendencia y flecha
        return { lines: [[...a, ...b]], areas: [], handles: [a, b] };
    }
  }

  private draw(target: MediaTarget) {
    target.useMediaCoordinateSpace(({ context: ctx, mediaSize }) => {
      this.width = mediaSize.width;
      this.height = mediaSize.height;
      if (!this.hidden) for (const d of this.drawings) if (this.visible(d)) this.paint(ctx, d, d.id === this.selected || this.multi.has(d.id));
      if (this.preview) this.paint(ctx, this.preview, true);
      if (this.measure) this.paintMeasure(ctx, this.measure);
    });
  }

  private paint(ctx: CanvasRenderingContext2D, d: Shape, selected: boolean) {
    const g = this.geo(d);
    if (!g.handles.length) return;
    const color = d.color ?? DEFAULT_DRAWING_COLOR;
    ctx.save();
    ctx.strokeStyle = color;
    ctx.fillStyle = color;
    ctx.lineWidth = d.width ?? 2;
    ctx.setLineDash(DASH[d.style ?? 'solid']);
    const stroke = (segs: Seg[]) => {
      for (const [x1, y1, x2, y2] of segs) {
        ctx.beginPath();
        ctx.moveTo(x1, y1);
        ctx.lineTo(x2, y2);
        ctx.stroke();
      }
    };
    const fill = (poly: XY[] | undefined, alpha: number, style = color) => {
      if (!poly) return;
      ctx.save();
      ctx.globalAlpha = alpha;
      ctx.fillStyle = style;
      ctx.beginPath();
      poly.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    };
    switch (d.type) {
      case 'rect':
        fill(g.areas[0], 0.15);
        stroke(g.lines);
        break;
      case 'channel': {
        const [s, t] = g.lines;
        fill(g.areas[0], 0.1);
        if (s && t) {
          ctx.save();
          ctx.globalAlpha = 0.6;
          ctx.lineWidth = 1;
          ctx.setLineDash([4, 4]);
          stroke([[(s[0] + t[0]) / 2, (s[1] + t[1]) / 2, (s[2] + t[2]) / 2, (s[3] + t[3]) / 2]]);
          ctx.restore();
        }
        stroke(g.lines);
        break;
      }
      case 'fib': {
        const [p0, p1] = d.points as [ChartPoint, ChartPoint];
        ctx.font = LABEL_FONT;
        g.lines.forEach((seg, i) => {
          const next = g.lines[i + 1];
          const fc = FIB_COLORS[i % FIB_COLORS.length]!;
          if (next) fill(box(seg[0], seg[1], seg[2], next[1]), 0.08, fc);
          ctx.strokeStyle = fc;
          ctx.fillStyle = fc;
          stroke([seg]);
          const level = (d.levels ?? FIB_LEVELS)[i]!;
          ctx.fillText(`${level.toLocaleString('es-ES')} (${es(p1.p + (p0.p - p1.p) * level, this.precision)})`, seg[0] + 4, seg[1] - 3);
        });
        ctx.strokeStyle = color;
        ctx.save();
        ctx.globalAlpha = 0.5;
        ctx.lineWidth = 1;
        ctx.setLineDash([4, 4]);
        const [a, b] = g.handles;
        if (a && b) stroke([[...a, ...b]]);
        ctx.restore();
        break;
      }
      case 'long':
      case 'short':
        this.paintPosition(ctx, d, g);
        break;
      case 'cross':
        stroke(g.lines);
        break;
      case 'pricelabel': {
        fill(g.areas[0], 1);
        const a = g.handles[0]!;
        ctx.fillStyle = '#ffffff';
        ctx.font = LABEL_FONT;
        ctx.fillText(es(d.points[0]!.p, this.precision), a[0] + 14, a[1] - 9);
        break;
      }
      case 'flag':
        ctx.lineWidth = 2;
        stroke(g.lines);
        fill(g.areas[0], 1);
        break;
      case 'note': {
        const a = g.handles[0]!;
        fill(g.areas[0], 0.9);
        ctx.beginPath();
        ctx.arc(a[0], a[1], 5, 0, Math.PI * 2);
        ctx.fill();
        const [bx, by] = g.areas[0]![0]!;
        ctx.fillStyle = '#ffffff';
        ctx.font = LABEL_FONT;
        ctx.fillText(d.text || DEFAULT_TEXT, bx + 8, by + 16, 230);
        break;
      }
      case 'callout': {
        stroke(g.lines);
        fill(g.areas[0], 1);
        const [bx, by] = g.areas[0]![0]!;
        ctx.fillStyle = '#ffffff';
        ctx.font = LABEL_FONT;
        ctx.fillText(d.text || DEFAULT_TEXT, bx + 8, by + 17, 250);
        break;
      }
      case 'brush':
      case 'path': {
        const pts = d.points.map((q) => this.xy(q)).filter((q): q is XY => !!q);
        ctx.lineJoin = 'round';
        ctx.lineCap = 'round';
        ctx.beginPath();
        pts.forEach(([x, y], i) => (i ? ctx.lineTo(x, y) : ctx.moveTo(x, y)));
        ctx.stroke();
        const [u, v] = pts.slice(-2);
        if (d.type === 'path' && u && v) {
          const ang = Math.atan2(v[1] - u[1], v[0] - u[0]);
          const len = 8 + 3 * (d.width ?? 2);
          ctx.setLineDash([]);
          stroke([0.45, -0.45].map((k) => [v[0], v[1], v[0] - len * Math.cos(ang + k), v[1] - len * Math.sin(ang + k)] as Seg));
        }
        break;
      }
      case 'circle':
      case 'ellipse':
      case 'triangle':
        fill(g.areas[0], 0.15);
        stroke(g.lines);
        break;
      case 'arc':
      case 'rotrect':
        fill(g.areas[0], 0.15);
        stroke(g.lines);
        break;
      case 'curve':
        stroke(g.lines);
        break;
      case 'emoji': {
        const a = g.handles[0]!;
        ctx.font = `24px ${FONT}`;
        ctx.textAlign = 'center';
        ctx.textBaseline = 'middle';
        ctx.fillText(d.text || '👍', a[0], a[1]);
        ctx.textAlign = 'start';
        ctx.textBaseline = 'alphabetic';
        if (selected) {
          ctx.lineWidth = 1;
          ctx.setLineDash([3, 3]);
          stroke(edges(g.areas[0]!));
        }
        break;
      }
      case 'abcd':
      case 'xabcd':
      case 'cypher':
      case 'threedrives':
      case 'trianglepat':
      case 'elliottabc':
      case 'hs':
      case 'elliott':
        for (const area of g.areas) fill(area, 0.15);
        stroke(g.lines);
        this.paintPattern(ctx, d, g, color);
        break;
      case 'pricerange':
      case 'daterange':
      case 'datepricerange':
        this.paintRange(ctx, d, g, color);
        break;
      case 'anchoredtext': {
        const a = g.handles[0]!;
        ctx.font = TEXT_FONT;
        ctx.fillText(d.text || DEFAULT_TEXT, a[0], a[1]);
        if (selected) {
          ctx.lineWidth = 1;
          ctx.setLineDash([3, 3]);
          stroke(edges(g.areas[0]!));
        }
        break;
      }
      case 'comment': {
        fill(g.areas[0], 0.92);
        const [bx, by] = g.areas[0]![0]!;
        ctx.fillStyle = '#ffffff';
        ctx.font = LABEL_FONT;
        ctx.fillText(d.text || DEFAULT_TEXT, bx + 10, by + 18, 225);
        break;
      }
      case 'signpost': {
        ctx.lineWidth = 2;
        stroke(g.lines);
        const a = g.handles[0]!;
        ctx.beginPath();
        ctx.arc(a[0], a[1], 3, 0, Math.PI * 2);
        ctx.fill();
        fill(g.areas[0], 1);
        const [bx, by] = g.areas[0]![0]!;
        ctx.fillStyle = '#ffffff';
        ctx.font = LABEL_FONT;
        ctx.fillText(d.text || DEFAULT_TEXT, bx + 8, by + 16, 185);
        break;
      }
      case 'pricenote': {
        stroke(g.lines);
        const a = g.handles[0]!;
        ctx.beginPath();
        ctx.arc(a[0], a[1], 3, 0, Math.PI * 2);
        ctx.fill();
        fill(g.areas[0], 1);
        const [bx, by] = g.areas[0]![0]!;
        ctx.fillStyle = '#ffffff';
        ctx.font = LABEL_FONT;
        ctx.fillText(es(d.points[0]!.p, this.precision), bx + 8, by + 15);
        break;
      }
      case 'gannsquare': {
        fill(g.areas[0], 0.05);
        ctx.lineWidth = 1;
        ctx.save();
        ctx.globalAlpha = 0.55;
        stroke(g.lines.slice(0, 18));
        ctx.restore();
        stroke(g.lines.slice(18));
        break;
      }
      case 'gannbox': {
        fill(g.areas[0], 0.06);
        ctx.lineWidth = 1;
        stroke(g.lines);
        break;
      }
      case 'gannfan':
      case 'fibfan': {
        ctx.font = LABEL_FONT;
        const names = d.type === 'gannfan' ? GANN_RATIOS.map(([n]) => n) : [...FIB_LEVELS.filter((l) => l > 0 && l < 1), 0].map((l) => l.toLocaleString('es-ES'));
        g.lines.forEach((seg, i) => {
          ctx.strokeStyle = FIB_COLORS[i % FIB_COLORS.length]!;
          ctx.fillStyle = ctx.strokeStyle;
          ctx.lineWidth = 1;
          stroke([seg]);
          const a = g.handles[0]!;
          const t = 0.35;
          ctx.fillText(names[i] ?? '', a[0] + (seg[2] - a[0]) * t + 4, a[1] + (seg[3] - a[1]) * t - 3);
        });
        break;
      }
      case 'fibtime': {
        ctx.font = LABEL_FONT;
        ctx.lineWidth = 1;
        g.lines.forEach((seg, i) => {
          if (seg[0] < -1 || seg[0] > this.width + 1) return;
          ctx.strokeStyle = FIB_COLORS[i % FIB_COLORS.length]!;
          ctx.fillStyle = ctx.strokeStyle;
          stroke([seg]);
          ctx.fillText(String(FIB_TIME[i] ?? ''), seg[0] + 3, 14);
        });
        break;
      }
      case 'regression': {
        fill(g.areas[0], 0.08);
        const [up, mid, dn] = g.lines;
        ctx.lineWidth = 1;
        if (up && dn) stroke([up, dn]);
        ctx.lineWidth = d.width ?? 2;
        if (mid) stroke([mid]);
        break;
      }
      case 'pitchfork':
        fill(g.areas[0], 0.08);
        stroke(g.lines);
        break;
      case 'fibext':
      case 'fibchannel': {
        const levels = d.levels ?? (d.type === 'fibext' ? FIB_EXT_LEVELS : [0, 0.382, 0.5, 0.618, 1, 1.618, 2.618]);
        ctx.font = LABEL_FONT;
        ctx.lineWidth = 1;
        g.lines.forEach((seg, i) => {
          ctx.strokeStyle = FIB_COLORS[i % FIB_COLORS.length]!;
          ctx.fillStyle = ctx.strokeStyle;
          stroke([seg]);
          const l = levels[i] ?? 0;
          const [p0, p1, p2] = d.points as [ChartPoint, ChartPoint, ChartPoint | undefined];
          // Con dos puntos puestos aún no hay niveles que nombrar.
          if (d.type === 'fibext' && !p2) return;
          const label = d.type === 'fibext' && p2 ? `${l.toLocaleString('es-ES')} (${es(p2.p + (p1.p - p0.p) * l, this.precision)})` : l.toLocaleString('es-ES');
          ctx.fillText(label, seg[0] + 4, seg[1] - 3);
        });
        const [a, b, c] = g.handles;
        ctx.strokeStyle = color;
        ctx.globalAlpha = 0.5;
        ctx.setLineDash([4, 4]);
        if (a && b) stroke([[...a, ...b]]);
        if (b && c) stroke([[...b, ...c]]);
        ctx.globalAlpha = 1;
        break;
      }
      case 'text': {
        const a = g.handles[0]!;
        ctx.font = TEXT_FONT;
        ctx.fillText(d.text || DEFAULT_TEXT, a[0], a[1]);
        if (selected) {
          ctx.lineWidth = 1;
          ctx.setLineDash([3, 3]);
          stroke(edges(g.areas[0]!));
        }
        break;
      }
      case 'arrow': {
        stroke(g.lines);
        const [a, b] = g.handles;
        if (a && b) {
          const ang = Math.atan2(b[1] - a[1], b[0] - a[0]);
          const len = 8 + 3 * (d.width ?? 2);
          ctx.setLineDash([]);
          stroke([0.45, -0.45].map((k) => [b[0], b[1], b[0] - len * Math.cos(ang + k), b[1] - len * Math.sin(ang + k)] as Seg));
        }
        break;
      }
      case 'info': {
        stroke(g.lines);
        const [a, b] = g.handles;
        const [p0, p1] = d.points;
        if (a && b && p0 && p1) this.paintTag(ctx, this.info(p0, p1), (a[0] + b[0]) / 2, Math.max(a[1], b[1]) + 6, p1.p >= p0.p ? this.colors.up : this.colors.down, this.inView(a, b));
        break;
      }
      default:
        stroke(g.lines);
    }
    if (selected) {
      ctx.setLineDash([]);
      ctx.lineWidth = 1.5;
      ctx.strokeStyle = color;
      ctx.fillStyle = '#ffffff';
      for (const h of d.type === 'text' || d.type === 'anchoredtext' || d.type === 'emoji' ? [] : g.handles) {
        if (!h) continue;
        ctx.beginPath();
        ctx.arc(h[0], h[1], 4.5, 0, Math.PI * 2);
        ctx.fill();
        ctx.stroke();
      }
    }
    ctx.restore();
  }

  /** Letras de los patrones (X A B C D, hombros y cabeza, ondas de Elliott) y proporciones del XABCD. */
  private paintPattern(ctx: CanvasRenderingContext2D, d: Shape, g: Geo, color: string) {
    const names = d.type === 'xabcd' || d.type === 'cypher' ? ['X', 'A', 'B', 'C', 'D']
      : d.type === 'threedrives' ? ['', '1', 'A', '2', 'B', '3', '']
      : d.type === 'trianglepat' ? ['A', 'B', 'C', 'D']
      : d.type === 'elliottabc' ? ['(0)', '(A)', '(B)', '(C)']
      : d.type === 'abcd' ? ['A', 'B', 'C', 'D']
      : d.type === 'elliott' ? ['(0)', '(1)', '(2)', '(3)', '(4)', '(5)']
      : ['', 'Hombro izq.', '', 'Cabeza', '', 'Hombro der.', ''];
    ctx.font = LABEL_FONT;
    ctx.textAlign = 'center';
    g.handles.forEach((h, i) => {
      const name = names[i];
      if (!h || !name) return;
      const prev = g.handles[i - 1] ?? g.handles[i + 1];
      const above = !prev || h[1] <= prev[1];
      const w = ctx.measureText(name).width + 10;
      ctx.fillStyle = color;
      ctx.fillRect(h[0] - w / 2, above ? h[1] - 24 : h[1] + 8, w, 16);
      ctx.fillStyle = '#ffffff';
      ctx.fillText(name, h[0], above ? h[1] - 12 : h[1] + 20);
    });
    // Hombro-cabeza-hombro: la línea de cuello por los dos valles, prolongada.
    if (d.type === 'hs') {
      const [, , n1, , n2] = g.handles;
      if (n1 && n2) {
        ctx.setLineDash([5, 4]);
        ctx.beginPath();
        ctx.moveTo(...n1);
        ctx.lineTo(...extend(n1, n2, this.width, this.height));
        ctx.stroke();
      }
    }
    // Patrón de triángulo: las dos líneas que convergen (por A y C, y por B y D), prolongadas.
    if (d.type === 'trianglepat') {
      const [A, B, C, D] = g.handles;
      ctx.setLineDash([5, 4]);
      for (const [u, v] of [[A, C], [B, D]] as const) {
        if (!u || !v) continue;
        ctx.beginPath();
        ctx.moveTo(...u);
        ctx.lineTo(...extend(u, v, this.width, this.height));
        ctx.stroke();
      }
      ctx.setLineDash([]);
    }
    if ((d.type === 'xabcd' || d.type === 'cypher') && d.points.length === 5) {
      const [X, A, B, C, D] = d.points.map((q) => q.p) as [number, number, number, number, number];
      const ratio = (u: number, v: number) => (v ? es(Math.abs(u / v), 3) : '—');
      const pairs: [number, number, string][] = [[0, 2, ratio(B - A, A - X)], [1, 3, ratio(C - B, B - A)], [2, 4, ratio(D - C, C - B)], [0, 4, ratio(D - A, A - X)]];
      ctx.setLineDash([4, 4]);
      ctx.lineWidth = 1;
      for (const [i, j, text] of pairs) {
        const u = g.handles[i];
        const v = g.handles[j];
        if (!u || !v) continue;
        ctx.strokeStyle = color;
        ctx.beginPath();
        ctx.moveTo(...u);
        ctx.lineTo(...v);
        ctx.stroke();
        ctx.fillStyle = color;
        ctx.fillText(text, (u[0] + v[0]) / 2, (u[1] + v[1]) / 2 - 4);
      }
    }
    ctx.textAlign = 'start';
  }

  /** Rango de precios, de fechas o de los dos: caja con flechas y la diferencia, como la regla de TradingView. */
  private paintRange(ctx: CanvasRenderingContext2D, d: Shape, g: Geo, color: string) {
    const [a, b] = g.handles as [XY, XY];
    const [p0, p1] = d.points as [ChartPoint, ChartPoint];
    ctx.save();
    ctx.globalAlpha = 0.15;
    ctx.fillStyle = color;
    ctx.fillRect(Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.abs(b[0] - a[0]), Math.abs(b[1] - a[1]));
    ctx.restore();
    ctx.lineWidth = 1;
    const mx = (a[0] + b[0]) / 2;
    const my = (a[1] + b[1]) / 2;
    ctx.beginPath();
    if (d.type !== 'daterange') { ctx.moveTo(mx, a[1]); ctx.lineTo(mx, b[1]); }
    if (d.type !== 'pricerange') { ctx.moveTo(a[0], my); ctx.lineTo(b[0], my); }
    ctx.stroke();
    const parts = [d.type !== 'daterange' && this.change(p0, p1), d.type !== 'pricerange' && `${this.bars(p0, p1)} ${this.unit()}`].filter(Boolean);
    this.paintTag(ctx, parts.join(' · '), mx, Math.max(a[1], b[1]) + 6, color, this.inView(a, b));
  }

  /** Posición larga o corta: zona de beneficio (de la entrada al objetivo) y de pérdida (de la entrada al stop). */
  private paintPosition(ctx: CanvasRenderingContext2D, d: Shape, g: Geo) {
    const [e, t, s] = d.points as [ChartPoint, ChartPoint, ChartPoint];
    const [a, b, c] = g.handles as [XY, XY, XY];
    const left = Math.min(a[0], b[0]);
    const w = Math.abs(b[0] - a[0]);
    const ye = a[1];
    ctx.save();
    ctx.globalAlpha = 0.2;
    ctx.fillStyle = this.colors.up;
    ctx.fillRect(left, Math.min(ye, b[1]), w, Math.abs(b[1] - ye));
    ctx.fillStyle = this.colors.down;
    ctx.fillRect(left, Math.min(ye, c[1]), w, Math.abs(c[1] - ye));
    ctx.restore();
    ctx.lineWidth = 1;
    ctx.strokeStyle = this.colors.text;
    ctx.beginPath();
    ctx.moveTo(left, ye);
    ctx.lineTo(left + w, ye);
    ctx.stroke();
    const pct = (p: number) => `${p >= e.p ? '+' : ''}${es((p / e.p - 1) * 100, 2)} %`;
    const risk = Math.abs(s.p - e.p);
    ctx.font = LABEL_FONT;
    ctx.textAlign = 'center';
    ctx.fillStyle = this.colors.text;
    const cx = left + w / 2;
    // Cada etiqueta va dentro de su zona, junto al borde de fuera.
    ctx.fillText(`Objetivo ${es(t.p, this.precision)} (${pct(t.p)})`, cx, b[1] < ye ? b[1] + 13 : b[1] - 5);
    ctx.fillText(`Stop ${es(s.p, this.precision)} (${pct(s.p)})`, cx, c[1] > ye ? c[1] - 5 : c[1] + 13);
    ctx.fillText(`Entrada ${es(e.p, this.precision)} · R/B ${risk ? es(Math.abs(t.p - e.p) / risk, 2) : '—'}`, cx, ye - 4);
  }

  private paintMeasure(ctx: CanvasRenderingContext2D, m: Measure) {
    const a = this.xy(m.a);
    const b = this.xy(m.b);
    if (!a || !b) return;
    const color = m.b.p >= m.a.p ? this.colors.up : this.colors.down;
    ctx.save();
    ctx.globalAlpha = 0.15;
    ctx.fillStyle = color;
    ctx.fillRect(Math.min(a[0], b[0]), Math.min(a[1], b[1]), Math.abs(b[0] - a[0]), Math.abs(b[1] - a[1]));
    ctx.globalAlpha = 1;
    ctx.strokeStyle = color;
    ctx.lineWidth = 1;
    const mx = (a[0] + b[0]) / 2;
    const my = (a[1] + b[1]) / 2;
    ctx.beginPath();
    ctx.moveTo(mx, a[1]);
    ctx.lineTo(mx, b[1]);
    ctx.moveTo(a[0], my);
    ctx.lineTo(b[0], my);
    ctx.stroke();
    this.paintTag(ctx, `${this.change(m.a, m.b)} · ${this.bars(m.a, m.b)} ${this.unit()}`, mx, Math.max(a[1], b[1]) + 6, color, this.inView(a, b));
    ctx.restore();
  }

  private bars(a: ChartPoint, b: ChartPoint) {
    return Math.round(this.log(b.t) - this.log(a.t));
  }
  private unit() {
    if (this.mult > 1) return 'velas';
    return this.step === 'W' ? 'semanas' : this.step === 'M' ? 'meses' : this.step === 'D' ? 'sesiones' : 'velas';
  }
  private change(a: ChartPoint, b: ChartPoint) {
    const diff = b.p - a.p;
    return `${diff >= 0 ? '+' : ''}${es(diff, this.precision)} (${es((diff / a.p) * 100, 2)} %)`;
  }
  /** Lo que dice la «Línea de información»: variación, porcentaje, velas y días naturales. */
  info(a: ChartPoint, b: ChartPoint) {
    const bars = this.bars(a, b);
    const days = Math.round((Date.parse(b.t.slice(0, 10)) - Date.parse(a.t.slice(0, 10))) / 86_400_000);
    return `${this.change(a, b)} · ${bars} ${Math.abs(bars) === 1 ? 'vela' : 'velas'} · ${days} ${Math.abs(days) === 1 ? 'día' : 'días'}`;
  }
  /** Si algo de lo que va de `a` a `b` está a la vista a lo ancho. */
  private inView(a: XY, b: XY) {
    return Math.max(a[0], b[0]) > 0 && Math.min(a[0], b[0]) < this.width;
  }
  /** Etiqueta de la regla: texto blanco sobre el color, centrado en `x`. `inside`: sin salirse por los lados. */
  private paintTag(ctx: CanvasRenderingContext2D, label: string, x: number, y: number, color: string, inside = false) {
    ctx.font = LABEL_FONT;
    const w = ctx.measureText(label).width + 12;
    if (inside) x = Math.max(w / 2, Math.min(this.width - w / 2, x));
    ctx.fillStyle = color;
    ctx.fillRect(x - w / 2, y, w, 18);
    ctx.fillStyle = '#ffffff';
    ctx.textAlign = 'center';
    ctx.fillText(label, x, y + 13);
    ctx.textAlign = 'start';
  }
}
