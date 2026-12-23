import type { Candle } from '@/shared';
import { decimals } from '../../lib/format.ts';

const precisionFor = (price: number) => (price < 1 ? 4 : price < 10 ? 3 : 2);

/**
 * Decimales del eje y la leyenda, como el tick del mercado en TradingView: 2 en una acción de EE. UU., 3 en el
 * continuo por debajo de 10 € o si cotiza con milésimas. Solo cuentan los cierres de las últimas velas, y solo si
 * la mitad o más los necesita: los máximos, mínimos y el precio en directo traen fracciones de céntimo
 * (58,4234 en un cruce fuera del mercado principal) que ponían el eje a cinco decimales. Hay que pasarle las velas sin
 * ajustar por dividendos: las ajustadas salen de multiplicar por un factor y tienen decimales de sobra.
 * Más de 6 solo salen en precios ínfimos (ver `decimals`).
 */
export function pricePrecision(bars: Candle[], ...prices: (number | null | undefined)[]) {
  const base = precisionFor(bars.at(-1)?.c ?? prices.find((p) => p != null) ?? 1);
  const closes = bars.slice(-60).map((b) => decimals(b.c));
  if (!closes.length) return Math.min(12, Math.max(base, ...prices.map((p) => (p == null ? 0 : decimals(p)))));
  let d = base;
  while (d < 12 && closes.filter((n) => n > d).length >= closes.length * 0.5) d++;
  return d;
}
