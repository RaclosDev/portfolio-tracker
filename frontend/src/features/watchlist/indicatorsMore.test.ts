import type { Candle } from '@/shared';
import { describe, expect, it } from 'vitest';
import { chandeMO, computeAll, detrended, histVol, INDICATOR_DEFS, normalizeIndicator, vwmaS, type Indicator } from './indicators.ts';

const bars = (cs: number[], v = 100): Candle[] => cs.map((c, i) => ({ t: `2026-01-${String(i + 1).padStart(2, '0')}`, o: c, h: c + 1, l: c - 1, c, v }));

describe('indicadores nuevos', () => {
  it('VWMA con volumen igual es la media simple', () => {
    expect(vwmaS(bars([1, 2, 3, 4]), 2).slice(1)).toEqual([1.5, 2.5, 3.5]);
  });

  it('CMO: todo subidas da 100 y todo bajadas −100', () => {
    expect(chandeMO([1, 2, 3, 4], 3).at(-1)).toBe(100);
    expect(chandeMO([4, 3, 2, 1], 3).at(-1)).toBe(-100);
  });

  it('DPO y volatilidad histórica', () => {
    expect(detrended([1, 2, 3, 4, 5, 6], 2).at(-1)).toBe(6 - 3.5);
    expect(histVol([10, 10, 10, 10], 2, 252).at(-1)).toBe(0);
  });

  it('%B vale 0,5 en la media', () => {
    const r = INDICATOR_DEFS.bbp.compute(bars([1, 3, 1, 3, 2]), { n: 5, k: 2 });
    expect(r.v!.at(-1)).toBeCloseTo(0.5);
  });
});

describe('indicador sobre indicador', () => {
  it('una media sobre el RSI se calcula con el RSI y sin cifra donde el RSI no la tiene', () => {
    const b = bars(Array.from({ length: 40 }, (_, i) => 10 + Math.sin(i / 3) * 2));
    const rsi: Indicator = { id: 'r', kind: 'rsi', params: { n: 14, ma: 14, src: 0 }, color: '#000' };
    const sma: Indicator = { id: 's', kind: 'sma', params: { n: 3, src: 0, off: 0 }, color: '#000', on: 'r' };
    const out = computeAll(b, [sma, rsi]);
    const r = out.get('r')!.v!;
    const m = out.get('s')!.v!;
    expect(m[5]).toBeNull();
    const i = 30;
    expect(m[i]).toBeCloseTo((r[i]! + r[i - 1]! + r[i - 2]!) / 3);
  });

  it('se guarda el indicador de base', () => {
    expect(normalizeIndicator({ id: 's', kind: 'sma', params: { n: 3 }, color: '#000', on: 'r' })?.on).toBe('r');
  });
});
