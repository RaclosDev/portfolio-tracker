import { describe, expect, it } from 'vitest';
import type { Candle } from '@/shared';
import { adjustForDividends } from './dividendAdjust.ts';
import { pricePrecision } from './pricePrecision.ts';

const bar = (t: string, c: number): Candle => ({ t, o: c, h: c, l: c, c });

describe('decimales del gráfico', () => {
  // SAN.MC antes y después de la fecha ex del 29/10/2026 (0,127 €).
  const raw = [bar('2026-10-27', 11.268), bar('2026-10-28', 10.638), bar('2026-10-29', 10.512)];

  it('las velas ajustadas por dividendos tienen decimales de sobra', () => {
    const adjusted = adjustForDividends(raw, [{ date: '2026-10-29', amount: 0.127 }]);
    expect(pricePrecision(adjusted)).toBeGreaterThan(3);
  });

  it('con las velas sin ajustar salen los del precio', () => {
    expect(pricePrecision(raw)).toBe(3);
    expect(pricePrecision([bar('2026-11-11', 1887)])).toBe(2);
  });
});
