import type { Candle } from '@/shared';
import { describe, expect, it } from 'vitest';
import { aroon, bollinger, choppiness, computeAll, INDICATOR_DEFS, lsmaS, wmaS, type Series } from './indicators.ts';

/*
 * Los indicadores que antes recorrían la ventana entera en cada vela (O(n·periodo)) se calculan ahora en tiempo
 * lineal. Estas son las versiones de antes, tal cual, para comprobar que dan lo mismo con datos sintéticos.
 */
const nulls = (n: number): Series => new Array<number | null>(n).fill(null);
function wmaNaive(v: Series, n: number): Series {
  const out = nulls(v.length);
  const div = (n * (n + 1)) / 2;
  for (let i = n - 1; i < v.length; i++) {
    let s = 0;
    let ok = true;
    for (let k = 0; k < n; k++) {
      const x = v[i - k];
      if (x == null) { ok = false; break; }
      s += x * (n - k);
    }
    if (ok) out[i] = s / div;
  }
  return out;
}
function stdevNaive(v: Series, n: number): Series {
  return v.map((_, i) => {
    if (i < n - 1) return null;
    const w = v.slice(i - n + 1, i + 1);
    if (w.some((x) => x == null)) return null;
    const m = (w as number[]).reduce((a, b) => a + b, 0) / n;
    return Math.sqrt((w as number[]).reduce((a, b) => a + (b - m) ** 2, 0) / n);
  });
}
function lsmaNaive(v: Series, n: number): Series {
  const out = nulls(v.length);
  const sx = (n * (n - 1)) / 2;
  const sxx = ((n - 1) * n * (2 * n - 1)) / 6;
  const den = n * sxx - sx * sx;
  for (let i = n - 1; i < v.length; i++) {
    let sy = 0;
    let sxy = 0;
    let ok = true;
    for (let k = 0; k < n; k++) {
      const y = v[i - n + 1 + k];
      if (y == null) { ok = false; break; }
      sy += y;
      sxy += k * y;
    }
    if (!ok) continue;
    const slope = den === 0 ? 0 : (n * sxy - sx * sy) / den;
    out[i] = (sy - slope * sx) / n + slope * (n - 1);
  }
  return out;
}
function aroonNaive(b: Candle[], n: number) {
  const up = nulls(b.length);
  const down = nulls(b.length);
  for (let i = n; i < b.length; i++) {
    let hi = i;
    let lo = i;
    for (let j = i - n; j <= i; j++) {
      if (b[j]!.h >= b[hi]!.h) hi = j;
      if (b[j]!.l <= b[lo]!.l) lo = j;
    }
    up[i] = (100 * (n - (i - hi))) / n;
    down[i] = (100 * (n - (i - lo))) / n;
  }
  return { up, down };
}

/** Paseo aleatorio reproducible, con escalones repetidos (empates) y, si se pide, huecos. */
function walk(len: number, seed: number, holes = false): Series {
  let s = seed;
  const rnd = () => ((s = (s * 1103515245 + 12345) % 2 ** 31) / 2 ** 31);
  let p = 50 + seed;
  return Array.from({ length: len }, (_, i) => {
    if (holes && i % 97 > 93) return null;
    const r = rnd();
    if (r > 0.15) p = Math.max(0.5, p * (1 + (rnd() - 0.5) * 0.04));
    return Math.round(p * 100) / 100;
  });
}
const candles = (v: number[]): Candle[] => v.map((c, i) => ({ t: `2020-01-${String((i % 28) + 1).padStart(2, '0')}`, o: c, h: Math.round(c * 101) / 100, l: Math.round(c * 99) / 100, c }));

const close = (a: Series, b: Series, rel = 1e-9) => {
  expect(a.length).toBe(b.length);
  a.forEach((x, i) => {
    const y = b[i];
    if (x == null || y == null) return expect(x).toBe(y);
    expect(Math.abs(x - y)).toBeLessThanOrEqual(rel * Math.max(1, Math.abs(y)));
  });
};

describe('indicadores en tiempo lineal: mismo resultado que antes', () => {
  for (const n of [1, 2, 3, 9, 20, 200]) {
    it(`WMA, desviación típica y LSMA (periodo ${n}, con huecos)`, () => {
      for (const seed of [1, 7]) {
        const v = walk(3000, seed, true);
        close(wmaS(v, n), wmaNaive(v, n));
        close(INDICATOR_DEFS.stdev.compute(candles(v.map((x) => x ?? 1)), { n }).v!, stdevNaive(v.map((x) => x ?? 1), n));
        close(lsmaS(v, n), lsmaNaive(v, n), 1e-8);
      }
    });
    it(`Bollinger y Aroon (periodo ${n})`, () => {
      const v = walk(3000, 3) as number[];
      const bb = bollinger(v, n, 2);
      const sd = stdevNaive(v, n);
      close(bb.upper, bb.mid.map((m, i) => (m == null || sd[i] == null ? null : m + 2 * sd[i]!)));
      const b = candles(v);
      const a = aroon(b, n);
      const ref = aroonNaive(b, n);
      expect(a.up).toEqual(ref.up);
      expect(a.down).toEqual(ref.down);
    });
  }

  it('una ventana plana da lo mismo que antes (la resta de sumas no deja ruido)', () => {
    const v = [...walk(200, 5) as number[], ...Array(40).fill(12.34)];
    close(INDICATOR_DEFS.stdev.compute(candles(v), { n: 20 }).v!, stdevNaive(v, 20), 1e-12);
  });
});

describe('choppiness con periodo 1 (F17)', () => {
  it('sin cifra en vez de dividir por cero', () => {
    const b = candles(walk(50, 2) as number[]);
    expect(choppiness(b, 1).every((x) => x == null)).toBe(true);
    const out = computeAll(b, [{ id: 'c', kind: 'chop', params: { n: 1 }, color: '#000' }]);
    expect(Object.values(out.get('c')!).flat().every((x) => x == null || Number.isFinite(x))).toBe(true);
  });
});
