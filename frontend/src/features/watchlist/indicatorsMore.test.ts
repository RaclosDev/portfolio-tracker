import type { Candle } from '@/shared';
import { describe, expect, it } from 'vitest';
import { chandeMO, computeAll, detrended, histVol, INDICATOR_DEFS, lineOff, listedLines, normalizeIndicator, restoreIndicators, vwmaS, withBases, withDependents, type Indicator } from './indicators.ts';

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

  const ind = (id: string, kind: Indicator['kind'], on?: string, x: Partial<Indicator> = {}): Indicator => ({ id, kind, params: Object.fromEntries(INDICATOR_DEFS[kind].params.map((p) => [p.key, p.def])), color: '#000', ...(on ? { on } : {}), ...x });

  it('con la base oculta da las mismas cifras', () => {
    const b = bars(Array.from({ length: 60 }, (_, i) => 10 + Math.sin(i / 3) * 2));
    const all = [ind('r', 'rsi', undefined, { hidden: true }), ind('s', 'sma', 'r'), ind('e', 'ema', 's')];
    const shown = all.filter((i) => !i.hidden);
    expect(withBases(shown, all).map((i) => i.id)).toEqual(['s', 'e', 'r']);
    expect(computeAll(b, withBases(shown, all)).get('e')).toEqual(computeAll(b, all).get('e'));
  });

  it('sobre el MACD o el PPO usa su línea, no el histograma', () => {
    const b = bars(Array.from({ length: 80 }, (_, i) => 10 + Math.sin(i / 9) * 2 + i / 30));
    for (const [kind, key] of [['macd', 'macd'], ['ppo', 'v'], ['volume', 'v'], ['ao', 'v']] as const) {
      const out = computeAll(b.map((x) => ({ ...x, v: 100 })), [ind('b', kind), ind('s', 'sma', 'b', { params: { n: 1, src: 0, off: 0 } })]);
      expect(out.get('s')!.v!.at(-1), kind).toBeCloseTo(out.get('b')![key]!.at(-1)!);
    }
  });

  it('quitar la base se lleva los que van encima, y deshacer los devuelve a su sitio', () => {
    const all = [ind('v', 'volume'), ind('r', 'rsi'), ind('m', 'macd'), ind('s', 'sma', 'r'), ind('e', 'ema', 's')];
    const gone = withDependents(all, ['r']);
    expect(gone.map((i) => i.id)).toEqual(['r', 's', 'e']);
    const now = [...all.filter((i) => !gone.includes(i)), ind('n', 'obv')];
    expect(restoreIndicators(now, all, gone).map((i) => i.id)).toEqual(['v', 'r', 'm', 's', 'e', 'n']);
    expect(withDependents(all, ['m']).map((i) => i.id)).toEqual(['m']);
  });

  it('la media del volumen va apagada de serie, y encendida se guarda', () => {
    const vol = ind('v', 'volume');
    const ma = INDICATOR_DEFS.volume.lines[1]!;
    expect([ma.key, lineOff(vol, ma), listedLines(vol).length]).toEqual(['ma', true, 1]);
    const on = normalizeIndicator({ ...vol, style: { ma: { off: false } } })!;
    expect([lineOff(on, ma), listedLines(on).length]).toEqual([false, 2]);
    const rsi = normalizeIndicator({ ...ind('r', 'rsi'), style: { v: { off: true } } })!;
    expect(rsi.style).toEqual({ v: { off: true } });
  });

  it('se guarda el indicador de base', () => {
    expect(normalizeIndicator({ id: 's', kind: 'sma', params: { n: 3 }, color: '#000', on: 'r' })?.on).toBe('r');
  });
});
