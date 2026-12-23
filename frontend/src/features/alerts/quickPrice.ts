import { typedPrice } from './alertPrice.ts';

/** Al tick de la bolsa: 2 decimales desde 10, 3 desde 1 y 4 por debajo. */
export const tickRound = (v: number) => { const d = v < 1 ? 4 : v < 10 ? 3 : 2; return Math.round(v * 10 ** d) / 10 ** d; };

/** El precio de ahora con un tanto por ciento más o menos, como se escribe en un campo («16,20»). */
export function quickPrice(current: number, step: number): string {
  const v = tickRound(current * (1 + step));
  return v >= 1 ? v.toFixed(2).replace('.', ',') : typedPrice(v);
}
