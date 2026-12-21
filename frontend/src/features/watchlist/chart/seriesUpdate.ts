import type { Candle } from '@/shared';
import type { Time } from 'lightweight-charts';
import type { LineDef, Series } from '../indicators.ts';

/** Punto de una línea o de un histograma de indicador, tal como se le pasa a la librería. */
export interface Point { time: Time; value: number; color?: string }

/** Histogramas de TradingView: volumen al 50 % del color de la vela; el resto en cuatro tonos (sube o baja, y si
 * crece o mengua respecto a la barra anterior), como el del MACD. */
export const VOL_UP = 'rgba(8, 153, 129, 0.5)';
export const VOL_DOWN = 'rgba(242, 54, 69, 0.5)';
export const HIST = { upGrow: '#26A69A', upFall: '#B2DFDB', downGrow: '#FF5252', downFall: '#FFCDD2' };

/**
 * Puntos de una línea de indicador alineados con las velas (sin los huecos). `timeAt` da la fecha de la posición
 * `i`, también más allá de la última vela (la nube de Ichimoku proyectada).
 */
export function linePoints(values: Series, bars: readonly Candle[], line: LineDef | undefined, timeAt: (i: number) => Time): Point[] {
  const hist = line?.style === 'histogram';
  const barColor = (v: number, i: number) => {
    if (line?.tone === 'candle' && bars[i]) return bars[i].c >= bars[i].o ? VOL_UP : VOL_DOWN;
    const prev = values[i - 1] ?? v;
    if (line?.tone === 'rise') return v >= prev ? HIST.upGrow : HIST.downGrow;
    return v >= 0 ? (v >= prev ? HIST.upGrow : HIST.upFall) : (v <= prev ? HIST.downGrow : HIST.downFall);
  };
  const out: Point[] = [];
  for (let i = 0; i < values.length; i++) {
    const v = values[i];
    if (v == null) continue;
    out.push(hist ? { time: timeAt(i), value: v, color: barColor(v, i) } : { time: timeAt(i), value: v });
  }
  return out;
}

const samePoint = (a: Point, b: Point) => a.time === b.time && a.value === b.value && a.color === b.color;

/**
 * Lo que hay que pasarle a `update()` para que una serie con `prev` quede igual que con `setData(next)`, o `null` si
 * eso no se puede hacer así y hay que cargarla entera. Con el precio en directo solo cambia la última vela (y, al
 * cerrarse, se añade otra): basta con actualizar ese punto y añadir los nuevos, sin rehacer miles de puntos por línea
 * cada dos segundos. `update()` solo cambia el último punto o añade detrás: si cambia algo anterior (la Chikou de
 * Ichimoku va 25 velas atrás, la nube se corre al abrir una vela), se recarga entera.
 */
export function tailUpdate(prev: readonly Point[] | undefined, next: readonly Point[]): Point[] | null {
  if (!prev?.length || next.length < prev.length) return null;
  let k = 0;
  while (k < prev.length && samePoint(prev[k]!, next[k]!)) k++;
  if (k === prev.length) return next.slice(k);
  // Solo puede cambiar el último, y en la misma fecha (si no, update() añadiría otro en vez de sustituirlo).
  if (k < prev.length - 1 || prev[k]!.time !== next[k]!.time) return null;
  return next.slice(k);
}

/** Lo que se usa de una serie de la librería. */
interface PointSeries {
  setData(data: Point[]): void;
  update(point: Point): void;
}

/**
 * Deja la serie `se`, que tenía `prev`, con los puntos `next`: con el precio en directo, solo el último (o el que se
 * añade); si no se puede, la línea entera.
 */
export function loadPoints(se: PointSeries, prev: readonly Point[] | undefined, next: Point[]): void {
  const tail = tailUpdate(prev, next);
  if (tail) {
    try {
      // Una copia: `update()` cambia el punto que recibe (la fecha «2026-12-22» pasa a ser un objeto) y, como `next` se
      // guarda para comparar la próxima vez, la fecha ya no casaba y cada precio recargaba la línea entera.
      for (const p of tail) se.update({ ...p });
      return;
    } catch {
      // Si la librería lo rechaza, se carga la línea entera.
    }
  }
  se.setData(next);
}
