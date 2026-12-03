import { describe, expect, it } from 'vitest';
import type { Candle } from '@/shared';
import {
  atr, bollinger, cci, demaS, donchian, emaS, fmtVolume, hasVolume, hmaS, ichimoku, INDICATOR_DEFS, macd, normalizeIndicator, psar, roc, rsi, smaS,
  stochastic, williamsR, wmaS,
} from './indicators.ts';

const bar = (c: number, i: number, spread = 1): Candle => ({ t: `2024-01-${String(i + 1).padStart(2, '0')}`, o: c, h: c + spread, l: c - spread, c });
const up = Array.from({ length: 30 }, (_, i) => bar(10 + i, i));
const closes = up.map((b) => b.c);

describe('medias', () => {
  it('SMA, EMA y WMA', () => {
    expect(smaS([1, 2, 3, 4], 2)).toEqual([null, 1.5, 2.5, 3.5]);
    expect(emaS([1, 2, 3, 4], 2)).toEqual([null, 1.5, 2.5, 3.5]);
    expect(wmaS([1, 2, 3], 3)).toEqual([null, null, (1 + 4 + 9) / 6]);
  });
  it('se saltan los huecos del principio', () => {
    expect(smaS([null, 2, 4], 2)).toEqual([null, null, 3]);
    expect(emaS([null, null, 2, 4, 6], 2)).toEqual([null, null, null, 3, 5]);
  });
  it('HMA y DEMA siguen una recta sin retraso', () => {
    expect(hmaS(closes, 9).at(-1)).toBeCloseTo(39, 6);
    expect(demaS(closes, 5).at(-1)).toBeCloseTo(39, 6);
  });
});

describe('bandas', () => {
  it('Bollinger con precio fijo se cierra en la media', () => {
    const b = bollinger([5, 5, 5], 2, 2);
    expect(b.upper).toEqual([null, 5, 5]);
    expect(b.lower).toEqual([null, 5, 5]);
  });
  it('Bollinger usa la desviación de la población', () => {
    expect(bollinger([1, 3], 2, 1).upper[1]).toBe(3);
  });
  it('Donchian: máximo y mínimo del periodo', () => {
    const d = donchian(up, 3);
    expect(d.upper[2]).toBe(13);
    expect(d.lower[2]).toBe(9);
    expect(d.mid[2]).toBe(11);
  });
  it('Ichimoku desplaza la nube y la chikou 25 velas con Kijun 26, como TradingView', () => {
    const k = ichimoku(up, 9, 26, 52);
    expect(k.tenkan[8]).toBe(14);
    expect(k.chikou[0]).toBe(up[25]!.c);
    expect(k.chikou.slice(-25).every((v) => v == null)).toBe(true);
    expect(k.chikou[4]).toBe(up[29]!.c);
    const long = Array.from({ length: 80 }, (_, i) => bar(10 + i, i));
    const l = ichimoku(long, 9, 26, 52);
    // La primera Span A sale 25 velas después de la primera Kijun (vela 25).
    expect(l.spanA.findIndex((v) => v != null)).toBe(50);
    expect(l.spanA[50]).toBe((l.tenkan[25]! + l.kijun[25]!) / 2);
  });
  it('Ichimoku proyecta la nube 25 velas por delante de la última', () => {
    const long = Array.from({ length: 80 }, (_, i) => bar(10 + i, i));
    const l = ichimoku(long, 9, 26, 52);
    expect(l.spanA).toHaveLength(105);
    expect(l.spanB).toHaveLength(105);
    // La última cifra proyectada es la de la última vela, 25 posiciones más allá.
    expect(l.spanA[104]).toBe((l.tenkan[79]! + l.kijun[79]!) / 2);
    expect(l.spanB[104]).toBe((Math.max(...long.slice(28).map((b) => b.h)) + Math.min(...long.slice(28).map((b) => b.l))) / 2);
    // Las demás líneas no pasan de la última vela.
    expect(l.tenkan).toHaveLength(80);
    expect(l.chikou).toHaveLength(80);
  });
  it('máximos y mínimos móviles iguales a recorrer la ventana', () => {
    let seed = 7;
    const rnd = () => ((seed = (seed * 16807) % 2147483647) / 2147483647) * 10;
    const bars = Array.from({ length: 400 }, (_, i) => {
      const c = 50 + rnd();
      return { t: String(i), o: c, h: c + rnd(), l: c - rnd(), c };
    });
    for (const n of [1, 2, 7, 52, 399]) {
      const d = donchian(bars, n);
      for (let i = n - 1; i < bars.length; i++) {
        const w = bars.slice(i - n + 1, i + 1);
        expect(d.upper[i]).toBe(Math.max(...w.map((x) => x.h)));
        expect(d.lower[i]).toBe(Math.min(...w.map((x) => x.l)));
      }
      expect(d.upper[n - 2] ?? null).toBeNull();
    }
  });
  it('SAR por debajo en subida y se da la vuelta al caer', () => {
    const s = psar(up, 0.02, 0.2);
    expect(s.slice(1).every((v, i) => v! < up[i + 1]!.l)).toBe(true);
    const down = [...up, ...Array.from({ length: 5 }, (_, i) => bar(30 - i * 5, 30 + i))];
    expect(psar(down, 0.02, 0.2).at(-1)!).toBeGreaterThan(down.at(-1)!.h);
  });
  it('SAR igual que ta.sar de TradingView (y TA-Lib): arranque, aceleración y giro', () => {
    const h = [10.5, 11.2, 11.8, 11.4, 12.6, 12.1, 11.0, 10.4];
    const l = [9.8, 10.4, 11.0, 10.9, 11.7, 11.3, 10.2, 9.6];
    const c = [10.2, 11.0, 11.5, 11.1, 12.4, 11.5, 10.4, 9.9];
    const b = c.map((x, i) => ({ t: String(i), o: x, h: h[i]!, l: l[i]!, c: x }));
    const s = psar(b, 0.02, 0.2);
    const want = [null, 9.8, 9.8, 9.88, 9.9568, 10.115392, 12.6, 12.552];
    s.forEach((v, i) => (want[i] == null ? expect(v).toBeNull() : expect(v).toBeCloseTo(want[i]!, 9)));
  });
});

describe('osciladores', () => {
  it('RSI: 100 si solo sube, 50 si no se mueve', () => {
    expect(rsi(closes, 14).at(-1)).toBe(100);
    expect(rsi(Array(20).fill(5), 14).at(-1)).toBe(50);
    expect(rsi(closes, 14)[13]).toBeNull();
    expect(rsi(closes, 14)[14]).toBe(100);
  });
  it('MACD: histograma = línea − señal', () => {
    const m = macd(closes, 3, 6, 2);
    const i = closes.length - 1;
    expect(m.hist[i]).toBeCloseTo(m.macd[i]! - m.signal[i]!, 9);
    expect(m.macd[i]).toBeGreaterThan(0);
  });
  it('Estocástico, Williams %R y CCI en los extremos', () => {
    expect(stochastic(up, 5, 1, 1).k.at(-1)).toBeCloseTo((100 * 5) / 6, 6);
    expect(williamsR(up, 5).at(-1)).toBeCloseTo((-100 * 1) / 6, 6);
    expect(cci(up, 5).at(-1)).toBeGreaterThan(100);
  });
  it('ROC en %', () => {
    expect(roc([10, 11, 12], 2)).toEqual([null, null, 20]);
  });
  it('ATR de velas iguales es su rango', () => {
    expect(atr(up.map((b) => ({ ...b, c: 10, h: 11, l: 9 })), 5).at(-1)).toBe(2);
  });
});

describe('volumen', () => {
  it('pinta el volumen de cada vela con su media y deja huecos donde no hay', () => {
    const bars = [{ ...bar(10, 0), v: 100 }, { ...bar(11, 1), v: 300 }, { ...bar(12, 2), v: null }, { ...bar(13, 3), v: 200 }];
    const out = INDICATOR_DEFS.volume.compute(bars, { n: 2 });
    expect(out.v).toEqual([100, 300, null, 200]);
    expect(out.ma).toEqual([null, 200, null, null]);
  });
  it('sabe si hay volumen y lo abrevia', () => {
    expect(hasVolume(up)).toBe(false);
    expect(hasVolume([{ ...bar(10, 0), v: 0 }, { ...bar(10, 1), v: 5 }])).toBe(true);
    expect(fmtVolume(18_612_987)).toBe('18,61 M');
  });
});

describe('catálogo', () => {
  it('cada indicador devuelve todas sus líneas con una cifra por vela (y solo la nube se proyecta)', () => {
    for (const def of Object.values(INDICATOR_DEFS)) {
      const p = Object.fromEntries(def.params.map((x) => [x.key, x.def]));
      const out = def.compute(up, p);
      for (const l of def.lines) {
        const projected = def.kind === 'ichimoku' && (l.key === 'spanA' || l.key === 'spanB');
        expect(out[l.key], `${def.kind}.${l.key}`).toHaveLength(up.length + (projected ? 25 : 0));
      }
    }
  });
  it('lee el formato antiguo y recorta parámetros', () => {
    expect(normalizeIndicator({ id: 'a', kind: 'ema', period: 50, color: '#fff' })).toEqual({ id: 'a', kind: 'ema', params: { n: 50 }, color: '#fff' });
    expect(normalizeIndicator({ id: 'b', kind: 'bb', params: { n: 9999 }, color: '#fff', hidden: true })).toEqual({ id: 'b', kind: 'bb', params: { n: 500, k: 2 }, color: '#fff', hidden: true });
    expect(normalizeIndicator({ id: 'c', kind: 'vwap', color: '#fff' })).toBeNull();
  });
});
