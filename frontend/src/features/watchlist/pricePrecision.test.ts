import { describe, expect, it } from 'vitest';
import type { Candle } from '@/shared';
import { adjustForDividends } from './dividendAdjust.ts';
import { pricePrecision } from './pricePrecision.ts';

const bar = (t: string, c: number): Candle => ({ t, o: c, h: c, l: c, c });

describe('decimales del gráfico', () => {
  // SAN.MC antes y después de la fecha ex del 29/10/2026 (0,127 €).
  const raw = [bar('2026-10-27', 11.268), bar('2026-10-28', 10.638), bar('2026-10-29', 10.512)];

  it('ni con las velas ajustadas por dividendos (decimales de sobra) se dispara el eje', () => {
    const adjusted = adjustForDividends(raw, [{ date: '2026-10-29', amount: 0.127 }]);
    expect(pricePrecision(adjusted)).toBeLessThanOrEqual(4);
  });

  it('con las velas sin ajustar salen los del precio', () => {
    expect(pricePrecision(raw)).toBe(3);
    expect(pricePrecision([bar('2026-11-11', 1887)])).toBe(2);
  });

  it('el ruido de máximos, mínimos y precio en directo no añade decimales (2 en EE. UU., como TradingView)', () => {
    const us = Array.from({ length: 20 }, (_, i): Candle => ({ t: `2026-11-${10 + i}`, o: 58.76, h: 59.81, l: 58.4234, c: 58.69 + i / 100 }));
    expect(pricePrecision(us, 58.695)).toBe(2);
  });
});

it('un precio ínfimo no se queda en ceros', () => {
  expect(pricePrecision([bar('2026-11-11', 0.0000004)])).toBe(7);
  expect(pricePrecision([bar('2026-11-11', 0.0000111)])).toBe(7);
});
