import { describe, expect, it } from 'vitest';
import { extRuns } from './ExtendedHoursPrimitive.ts';
import { mergeLive } from './chartDrawing.ts';

describe('horario ampliado', () => {
  it('junta las velas seguidas de la misma sesión fuera de horario', () => {
    expect(extRuns(['overnight', 'overnight', 'pre', 'pre', undefined, undefined, 'post', null, 'post'])).toEqual([
      [0, 1, 'overnight'],
      [2, 3, 'pre'],
      [6, 6, 'post'],
      [8, 8, 'post'],
    ]);
    expect(extRuns([undefined, undefined])).toEqual([]);
  });

  it('la vela nueva del precio fuera de horario lleva su sesión', () => {
    const bars = [{ t: '2026-12-18T12:00Z', o: 1, h: 1, l: 1, c: 1, s: 'pre' as const }];
    expect(mergeLive(bars, 1.2, '2026-12-18T12:07:00Z', '5m', 'pre').at(-1)).toEqual({ t: '2026-12-18T12:05Z', o: 1.2, h: 1.2, l: 1.2, c: 1.2, s: 'pre' });
    expect(mergeLive(bars, 1.1, '2026-12-18T12:03:00Z', '5m', 'pre')).toEqual([{ t: '2026-12-18T12:00Z', o: 1, h: 1.1, l: 1, c: 1.1, s: 'pre' }]);
  });
});
