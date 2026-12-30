import type { Candle } from '@/shared';
import { mondayOf, type Step } from '../chartDrawing.ts';

/**
 * Velas de un valor comparado, una por vela propia (o `null`): las de otra bolsa tienen otros festivos, y una fecha
 * que el gráfico no tiene le añadía una posición al eje. Desde ahí todo lo que cuenta velas (la cruz, la leyenda, los
 * dibujos nuevos) quedaba corrido.
 *
 * `n`: velas juntadas en cada una (intervalos propios: «2D»); entonces la comparada es la última de ese tramo.
 * `end`: en la repetición, el primer día que aún no se enseña.
 */
export function alignCompare(dates: readonly string[], bars: readonly Candle[], step: Step, n = 1, end?: string): (Candle | null)[] {
  // En semanas y meses la vela lleva la fecha de su primera sesión, que con un festivo no es la misma en las dos bolsas.
  const key = (t: string) => (step === 'W' ? mondayOf(t) : step === 'M' ? t.slice(0, 7) : t);
  let k = 0;
  if (dates.length) while (k < bars.length && key(bars[k]!.t) < key(dates[0]!)) k++;
  return dates.map((t, i) => {
    const next = dates[i + 1] ?? end;
    const inside = n > 1 ? (b: Candle) => next === undefined || key(b.t) < key(next) : (b: Candle) => key(b.t) <= key(t);
    let found: Candle | null = null;
    while (k < bars.length && inside(bars[k]!)) found = bars[k++]!;
    return found;
  });
}
