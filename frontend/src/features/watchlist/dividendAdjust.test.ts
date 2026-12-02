import { describe, expect, it } from 'vitest';
import type { Candle } from '@/shared';
import { adjustForDividends } from './dividendAdjust.ts';

const bar = (t: string, c: number): Candle => ({ t, o: c, h: c + 1, l: c - 1, c });

describe('ajuste por dividendos', () => {
  const bars = [bar('2024-01-01', 10), bar('2024-01-02', 10), bar('2024-01-03', 9), bar('2024-01-04', 9)];

  it('sin dividendos no cambia nada', () => {
    expect(adjustForDividends(bars, [])).toBe(bars);
  });

  it('ajusta lo anterior a la fecha ex con el cierre de la víspera', () => {
    const out = adjustForDividends(bars, [{ date: '2024-01-03', amount: 1 }]);
    expect(out.map((b) => b.c)).toEqual([9, 9, 9, 9]);
    expect(out[0]!.h).toBeCloseTo(11 * 0.9);
    expect(out[3]).toBe(bars[3]);
  });

  it('acumula varios dividendos', () => {
    const out = adjustForDividends(bars, [{ date: '2024-01-04', amount: 0.9 }, { date: '2024-01-02', amount: 1 }]);
    expect(out[0]!.c).toBeCloseTo(10 * 0.9 * 0.9);
    expect(out[1]!.c).toBeCloseTo(10 * 0.9);
    expect(out[2]!.c).toBeCloseTo(9 * 0.9);
    expect(out[3]!.c).toBe(9);
  });

  it('intradía: compara solo el día', () => {
    const intra = [bar('2024-01-02T16:00:00Z', 10), bar('2024-01-03T09:00:00Z', 9)];
    expect(adjustForDividends(intra, [{ date: '2024-01-03', amount: 1 }]).map((b) => b.c)).toEqual([9, 9]);
  });

  it('dividendos fuera del rango no tocan nada', () => {
    expect(adjustForDividends(bars, [{ date: '2025-01-01', amount: 1 }, { date: '2023-06-01', amount: 1 }])).toEqual(bars);
  });

  it('casa con el cierre ajustado de Yahoo (SAN.MC, ex 29/10/2026 de 0,127 €)', () => {
    const san = [bar('2026-10-27', 11.268), bar('2026-10-28', 10.638), bar('2026-10-29', 10.512)];
    const out = adjustForDividends(san, [{ date: '2026-10-29', amount: 0.127 }]);
    // Yahoo: 11,1335 y 10,5110.
    expect(out[0]!.c).toBeCloseTo(11.1335, 3);
    expect(out[1]!.c).toBeCloseTo(10.511, 3);
    expect(out[2]!.c).toBe(10.512);
  });

  it('en peniques el dividendo también va en peniques (GSK.L, ex 12/11/2026 de 17 p)', () => {
    // Yahoo da 1886,83 p para la víspera porque divide 0,17 £ entre 1887 p; lo correcto es 1887 − 17 = 1870 p.
    const gsk = [bar('2026-11-11', 1887), bar('2026-11-12', 1901)];
    expect(adjustForDividends(gsk, [{ date: '2026-11-12', amount: 17 }])[0]!.c).toBeCloseTo(1870, 6);
  });

  it('no toca el volumen', () => {
    const out = adjustForDividends([{ ...bar('2024-01-02', 10), v: 500 }, bar('2024-01-03', 9)], [{ date: '2024-01-03', amount: 1 }]);
    expect(out[0]!.v).toBe(500);
  });

  it('intradía: la sesión de Sídney que empieza la víspera en UTC es del día ex', () => {
    // ASX en verano: 10:00–16:00 AEDT = 23:00–05:00 UTC. El 3 de enero abre el 2 a las 23:00 UTC.
    const asx = [
      bar('2024-01-02T04:00Z', 10), // cierre del día 2 (víspera)
      bar('2024-01-02T23:00Z', 9), // apertura del día 3 (ex)
      bar('2024-01-03T04:00Z', 9),
    ];
    expect(adjustForDividends(asx, [{ date: '2024-01-03', amount: 1 }]).map((b) => b.c)).toEqual([9, 9, 9]);
  });

  it('intradía: la pausa de mediodía no parte la sesión', () => {
    // Tokio: 9:00–11:30 y 12:30–15:30 JST = 0:00–2:30 y 3:30–6:30 UTC.
    const tyo = [bar('2024-01-02T06:00Z', 10), bar('2024-01-03T02:00Z', 9), bar('2024-01-03T03:30Z', 9)];
    expect(adjustForDividends(tyo, [{ date: '2024-01-03', amount: 1 }]).map((b) => b.c)).toEqual([9, 9, 9]);
  });
});
