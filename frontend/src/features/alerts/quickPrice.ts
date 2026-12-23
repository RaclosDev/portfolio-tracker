import { typedPrice } from './alertPrice.ts';

/** Al tick de la bolsa: 2 decimales desde 10, 3 desde 1 y 4 por debajo; en precios ínfimos, los que den 3 cifras. */
const decimals = (v: number) => (v >= 10 ? 2 : v >= 1 ? 3 : v > 0 ? Math.min(12, Math.max(4, 2 - Math.floor(Math.log10(v)))) : 4);
export const tickRound = (v: number) => Number(v.toFixed(decimals(v)));

/** El precio de ahora con un tanto por ciento más o menos, como se escribe en un campo («16,20»). */
export function quickPrice(current: number, step: number): string {
  const v = tickRound(current * (1 + step));
  return v >= 1 && Number(v.toFixed(2)) === v ? v.toFixed(2).replace('.', ',') : typedPrice(v);
}
