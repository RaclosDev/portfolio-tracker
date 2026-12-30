import type { Candle } from '@/shared';
import { describe, expect, it } from 'vitest';
import { alignCompare } from './compareAlign.ts';

const bar = (t: string, c: number): Candle => ({ t, o: c, h: c, l: c, c });
const closes = (out: (Candle | null)[]) => out.map((b) => b?.c ?? null);

describe('comparar con un valor de otra bolsa', () => {
  it('una vela por fecha propia: los días de más del otro no añaden ninguna y los que le faltan quedan vacíos', () => {
    // El 20 aquí es fiesta y allí no; el 23, al revés.
    const own = ['2026-11-18', '2026-11-19', '2026-11-23', '2026-11-24'];
    const other = [bar('2026-11-17', 1), bar('2026-11-18', 2), bar('2026-11-19', 3), bar('2026-11-20', 4), bar('2026-11-24', 5)];
    expect(closes(alignCompare(own, other, 'D'))).toEqual([2, 3, 4, 5]);
    expect(closes(alignCompare(own, other.filter((b) => b.t !== '2026-11-20'), 'D'))).toEqual([2, 3, null, 5]);
  });

  it('semanas y meses casan aunque empiecen en otro día', () => {
    expect(closes(alignCompare(['2026-11-16', '2026-11-24'], [bar('2026-11-17', 1), bar('2026-11-23', 2)], 'W'))).toEqual([1, 2]);
    expect(closes(alignCompare(['2026-10-01', '2026-11-03'], [bar('2026-10-02', 1), bar('2026-11-02', 2)], 'M'))).toEqual([1, 2]);
  });

  it('con velas de dos días, la última del tramo', () => {
    const other = ['16', '17', '18', '19', '20'].map((d, i) => bar(`2026-11-${d}`, i + 1));
    expect(closes(alignCompare(['2026-11-16', '2026-11-18', '2026-11-20'], other, 'D', 2))).toEqual([2, 4, 5]);
    // En la repetición, lo que aún no se enseña no entra en la última.
    expect(closes(alignCompare(['2026-11-16'], other, 'D', 2, '2026-11-18'))).toEqual([2]);
  });

  it('sin velas propias o ajenas no falla', () => {
    expect(alignCompare([], [bar('2026-11-17', 1)], 'D')).toEqual([]);
    expect(alignCompare(['2026-11-17'], [], 'D')).toEqual([null]);
  });
});
