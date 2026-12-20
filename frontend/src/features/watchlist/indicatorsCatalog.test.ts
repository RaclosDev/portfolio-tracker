import type { Candle } from '@/shared';
import { describe, expect, it } from 'vitest';
import {
  accDist, almaS, choppiness, coppock, defaultParams, INDICATOR_DEFS, lsmaS, ppo, priceVolumeTrend, temaS, tsi, ulcer, vortex, type IndKind,
} from './indicators.ts';

const bars = (cs: number[], v = 100): Candle[] => cs.map((c, i) => ({ t: `2026-01-${String(i + 1).padStart(2, '0')}`, o: c, h: c + 1, l: c - 1, c, v }));
const line = Array.from({ length: 60 }, (_, i) => 10 + i);

describe('catálogo ampliado', () => {
  it('las medias siguen a una recta: LSMA la clava, TEMA y ALMA quedan cerca', () => {
    expect(lsmaS(line, 10).at(-1)).toBeCloseTo(69);
    expect(temaS(line, 5).at(-1)).toBeCloseTo(69, 5);
    expect(almaS([5, 5, 5, 5], 3).at(-1)).toBeCloseTo(5);
  });

  it('PPO y TSI con precio constante dan 0', () => {
    const flat = new Array(80).fill(10);
    expect(ppo(flat, 12, 26, 9).v.at(-1)).toBe(0);
    expect(tsi([...flat.map((x, i) => x + i)], 25, 13, 13).v.at(-1)).toBeCloseTo(100);
  });

  it('Vortex, choppiness y Coppock en tendencia', () => {
    const b = bars(line);
    const vi = vortex(b, 14);
    expect(vi.plus.at(-1)!).toBeGreaterThan(vi.minus.at(-1)!);
    expect(choppiness(b, 14).at(-1)!).toBeLessThan(50);
    expect(coppock(line, 10, 14, 11).at(-1)!).toBeGreaterThan(0);
  });

  it('A/D, PVT y úlcera', () => {
    const b: Candle[] = [{ t: '2026-01-01', o: 1, h: 2, l: 0, c: 2, v: 10 }, { t: '2026-01-02', o: 2, h: 2, l: 0, c: 0, v: 5 }];
    expect(accDist(b)).toEqual([10, 5]);
    expect(priceVolumeTrend(bars([10, 11], 100))).toEqual([null, 10]);
    expect(ulcer([10, 10, 10], 2).at(-1)).toBe(0);
  });

  it('todos los indicadores se calculan sin romperse con sus parámetros de serie', () => {
    const b = bars(Array.from({ length: 120 }, (_, i) => 20 + Math.sin(i / 5) * 3 + i * 0.05));
    for (const kind of Object.keys(INDICATOR_DEFS) as IndKind[]) {
      const def = INDICATOR_DEFS[kind];
      const out = def.compute(b, defaultParams(kind));
      for (const l of def.lines) {
        const s = out[l.key];
        expect(s, `${kind}.${l.key}`).toBeDefined();
        expect(s!.some((x) => x != null && Number.isFinite(x)), `${kind}.${l.key} con cifras`).toBe(true);
      }
    }
  });
});
