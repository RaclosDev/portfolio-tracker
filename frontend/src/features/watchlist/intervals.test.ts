import type { Candle } from '@/shared';
import { describe, expect, it } from 'vitest';
import { groupBars, intervalLabel, intervalTitle, parseInterval } from './chartDrawing.ts';

describe('intervalos personalizados', () => {
  it('lee lo escrito como en TradingView', () => {
    expect(parseInterval('5')).toEqual({ step: '5m', n: 1 });
    expect(parseInterval('3')).toEqual({ step: '1m', n: 3 });
    expect(parseInterval('45m')).toEqual({ step: '15m', n: 3 });
    expect(parseInterval('60')).toEqual({ step: '1h', n: 1 });
    expect(parseInterval('2h')).toEqual({ step: '1h', n: 2 });
    expect(parseInterval('8h')).toEqual({ step: '4h', n: 2 });
    expect(parseInterval('D')).toEqual({ step: 'D', n: 1 });
    expect(parseInterval('2d')).toEqual({ step: 'D', n: 2 });
    expect(parseInterval('S')).toEqual({ step: 'W', n: 1 });
    expect(parseInterval('3M')).toEqual({ step: 'M', n: 3 });
    expect(parseInterval('x')).toBeNull();
    expect(parseInterval('')).toBeNull();
  });

  it('escribe la etiqueta y el nombre', () => {
    expect(intervalLabel('1m', 3)).toBe('3m');
    expect(intervalLabel('1h', 2)).toBe('2h');
    expect(intervalLabel('30m', 3)).toBe('90m');
    expect(intervalLabel('D', 1)).toBe('D');
    expect(intervalLabel('W', 2)).toBe('2S');
    expect(intervalTitle('1h', 2)).toBe('2 horas');
    expect(intervalTitle('D', 1)).toBe('1 día');
  });

  it('junta velas sin pasar de un día a otro en intradía', () => {
    const c = (t: string, o: number, h: number, l: number, cl: number, v = 1): Candle => ({ t, o, h, l, c: cl, v });
    const bars = [c('2026-01-05T14:00Z', 1, 2, 1, 2), c('2026-01-05T15:00Z', 2, 5, 2, 4), c('2026-01-05T16:00Z', 4, 4, 3, 3), c('2026-01-06T14:00Z', 3, 3, 1, 1)];
    const g = groupBars(bars, 2, true);
    expect(g.map((b) => b.t)).toEqual(['2026-01-05T14:00Z', '2026-01-05T16:00Z', '2026-01-06T14:00Z']);
    expect(g[0]).toMatchObject({ o: 1, h: 5, l: 1, c: 4, v: 2 });
    expect(groupBars(bars, 1, true)).toBe(bars);
  });
});
