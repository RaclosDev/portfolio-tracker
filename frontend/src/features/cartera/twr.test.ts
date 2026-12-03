import { describe, expect, it } from 'vitest';
import type { PortfolioHistoryPoint } from '@/shared';
import { timeWeighted } from './twr.ts';

const pt = (date: string, valueEur: number | null, purchasesEur = 0, salesEur = 0, incomeEur = 0, startingValueEur = 1000): PortfolioHistoryPoint => ({
  date, valueEur, constantFxEur: null, fxEffectEur: null, startingValueEur, resultEur: null, purchasesEur, salesEur, incomeEur, missing: [],
});

describe('rentabilidad ponderada por tiempo', () => {
  it('una compra no cuenta como rentabilidad', () => {
    // 1000 → 1100 (+10 %); compra de 1100 → 2200; 2200 → 2420 (+10 %): TWR = 1,1 × 1,1 − 1 = 21 %
    const r = timeWeighted([pt('2026-01-01', 1100), pt('2026-01-02', 2200, 1100), pt('2026-01-03', 2420, 1100)]);
    expect(r[0]).toBeCloseTo(0.1);
    expect(r[1]).toBeCloseTo(0.1);
    expect(r[2]).toBeCloseTo(0.21);
  });

  it('los cobros suman y una venta no resta', () => {
    // 1000 → 1000 con 50 de dividendo (+5 %); venta de 500 → 500 (0 %)
    const r = timeWeighted([pt('2026-01-01', 1000, 0, 0, 50), pt('2026-01-02', 500, 0, 500, 50)]);
    expect(r[0]).toBeCloseTo(0.05);
    expect(r[1]).toBeCloseTo(0.05);
  });

  it('sin cartera al empezar, cuenta desde la primera compra', () => {
    const r = timeWeighted([pt('2026-01-01', 0, 0, 0, 0, 0), pt('2026-01-02', 1000, 1000, 0, 0, 0), pt('2026-01-03', 1050, 1000, 0, 0, 0)]);
    expect(r).toEqual([0, 0, expect.closeTo(0.05)]);
  });

  it('un día sin precios corta la serie', () => {
    expect(timeWeighted([pt('2026-01-01', 1000), pt('2026-01-02', null), pt('2026-01-03', 1100)])[1]).toBeNull();
  });
});
