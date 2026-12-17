import type { Candle } from '@/shared';
import { describe, expect, it } from 'vitest';
import { volumeProfile } from './volumeProfile.ts';

const bar = (o: number, h: number, l: number, c: number, v: number): Candle => ({ t: '2026-01-01', o, h, l, c, v });

describe('perfil de volumen (VRVP)', () => {
  it('reparte el volumen por las filas que toca cada vela, al alza o a la baja', () => {
    const p = volumeProfile([bar(10, 20, 10, 20, 100), bar(20, 20, 10, 10, 50)], 2, 70)!;
    expect(p.rows).toHaveLength(2);
    expect(p.rows[0]!.up).toBeCloseTo(50);
    expect(p.rows[0]!.down).toBeCloseTo(25);
    expect(p.rows[1]!.up + p.rows[1]!.down).toBeCloseTo(75);
  });

  it('el POC es la fila con más volumen y el área de valor crece desde él', () => {
    const bars = [bar(10, 11, 10, 11, 10), bar(14, 15, 14, 15, 500), bar(15, 16, 15, 16, 100), bar(19, 20, 19, 20, 10)];
    const p = volumeProfile(bars, 10, 70)!;
    expect(p.poc).toBe(4);
    expect(p.vaLo).toBeLessThanOrEqual(p.poc);
    expect(p.vaHi).toBeGreaterThanOrEqual(p.poc);
    const tot = p.rows.reduce((s, r) => s + r.up + r.down, 0);
    const va = p.rows.slice(p.vaLo, p.vaHi + 1).reduce((s, r) => s + r.up + r.down, 0);
    expect(va / tot).toBeGreaterThanOrEqual(0.7);
  });

  it('sin volumen no hay perfil', () => {
    expect(volumeProfile([{ t: '2026-01-01', o: 1, h: 2, l: 1, c: 2 }], 24, 70)).toBeNull();
  });
});
