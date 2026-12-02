import type { Candle } from '@/shared';
import { decimals } from '../../lib/format.ts';

const precisionFor = (price: number) => (price < 1 ? 4 : price < 10 ? 3 : 2);

/**
 * Decimales del eje y la leyenda: todos los que traiga el precio (hasta 6), nunca menos que los de su magnitud.
 * Hay que pasarle las velas sin ajustar por dividendos: las ajustadas salen de multiplicar por un factor y tienen
 * decimales de sobra (12,886 × 0,98806 = 12,73221), así que el eje pasaría a mostrar cinco o seis.
 */
export function pricePrecision(bars: Candle[], ...prices: (number | null | undefined)[]) {
  let d = precisionFor(bars.at(-1)?.c ?? prices.find((p) => p != null) ?? 1);
  for (const b of bars.slice(-50)) d = Math.max(d, decimals(b.o), decimals(b.h), decimals(b.l), decimals(b.c));
  for (const p of prices) if (p != null) d = Math.max(d, decimals(p));
  return Math.min(6, d);
}
