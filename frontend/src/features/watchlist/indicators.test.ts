import { describe, expect, it } from 'vitest';
import type { Candle } from '@/shared';
import {
  atr, barsPerYear, bollinger, cci, computeAll, demaS, donchian, emaS, fisher, fmtVolume, hasVolume, hmaS, ichimoku, INDICATOR_DEFS, indicatorLabel, macd, normalizeIndicator, psar, roc, rsi, smaS,
  stochastic, williamsR, wmaS, awesome, stochRsi, dmi, aroon, trix, momentum, ultimate, keltner, supertrend, vwap, obv, mfi, cmf,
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

// Serie de prueba con subidas, bajadas y volumen; los valores esperados salen de TA-Lib (y de los scripts de
// TradingView donde difieren: TRIX con logaritmos, Keltner con el ATR de Wilder, StochRSI con medias simples).
const wave: Candle[] = Array.from({ length: 80 }, (_, i) => {
  const c = 50 + 10 * Math.sin(i / 5) + i * 0.2;
  const t = new Date(Date.UTC(2024, 0, 1 + i)).toISOString().slice(0, 10);
  return { t, o: c, h: c + 1 + 0.5 * Math.abs(Math.cos(i)), l: c - 1 - 0.3 * Math.abs(Math.sin(i * 1.3)), c, v: 1000 + 100 * (i % 7) };
});
const wc = wave.map((b) => b.c);
// Última vela y la vigésima por el final.
const ends = (s: (number | null)[], last: number, back: number) => {
  expect(s.at(-1)!).toBeCloseTo(last, 7);
  expect(s.at(-20)!).toBeCloseTo(back, 7);
};

describe('indicadores añadidos, contra TA-Lib', () => {
  it('Awesome Oscillator: SMA 5 − SMA 34 del precio medio', () => ends(awesome(wave, 5, 34), 5.779741222245882, -4.476581179172953));
  it('Stoch RSI', () => {
    const { k, d } = stochRsi(wc, 14, 14, 3, 3);
    ends(k, 0, 66.378231444722);
    ends(d, 3.537277308615444, 40.711129261830244);
  });
  // ADX y DMI como ta.dmi de TradingView (medias de Wilder que arrancan con una simple). TA-Lib las arranca de otra
  // forma y solo coincide con series largas, así que aquí la referencia es el script de TradingView.
  it('ADX y DMI', () => {
    const { adx, plus, minus } = dmi(wave, 14, 14);
    ends(adx, 35.789269115934644, 28.05900686308331);
    ends(plus, 21.551042244797085, 23.3498397699188);
    ends(minus, 24.82267950513465, 20.158031080448406);
  });
  it('Aroon', () => {
    const { up: u, down: d } = aroon(wave, 14);
    ends(u, 50, 0);
    ends(d, 100, 57.142857142857146);
  });
  it('TRIX, Momentum y Ultimate', () => {
    ends(trix(wc, 18), 67.70734193586314, 0.5395420389131544);
    ends(momentum(wc, 10), -8.356025196717866, 2.074481928889348);
    ends(ultimate(wave, 7, 14, 28), 46.29647526806874, 49.140969294204865);
  });
  it('Keltner: EMA 20 ± 2 ATR 10', () => {
    const { upper, lower } = keltner(wave, 20, 2, 10);
    ends(upper, 73.04644473844661, 61.07207945002806);
    ends(lower, 61.88059083778967, 50.254394488032624);
  });
  it('OBV, MFI y CMF', () => {
    ends(obv(wave), 6600, 2600);
    ends(mfi(wave, 14), 50.86909552981482, 32.90937270581925);
    ends(cmf(wave, 20), -0.05078815898785367, -0.056098030715894795);
  });
  it('VWAP vuelve a empezar cada día: con una vela por día es su precio típico', () => {
    vwap(wave).forEach((v, i) => expect(v!).toBeCloseTo((wave[i]!.h + wave[i]!.l + wave[i]!.c) / 3, 9));
  });
  it('SuperTrend por debajo del precio mientras sube y por encima cuando cae', () => {
    const rise = supertrend(up, 3, 10);
    expect(rise.up.at(-1)!).toBeLessThan(up.at(-1)!.c);
    expect(rise.down.at(-1)).toBeNull();
    const fall = [...up, ...Array.from({ length: 10 }, (_, i) => bar(35 - i * 3, 30 + i))];
    const st = supertrend(fall, 3, 10);
    expect(st.down.at(-1)!).toBeGreaterThan(fall.at(-1)!.c);
    expect(st.up.at(-1)).toBeNull();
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
    expect(normalizeIndicator({ id: 'a', kind: 'ema', period: 50, color: '#fff' })).toEqual({ id: 'a', kind: 'ema', params: { n: 50, src: 0, off: 0 }, color: '#fff' });
    expect(normalizeIndicator({ id: 'b', kind: 'bb', params: { n: 9999 }, color: '#fff', hidden: true })).toEqual({ id: 'b', kind: 'bb', params: { n: 500, k: 2, src: 0, off: 0 }, color: '#fff', hidden: true });
    expect(normalizeIndicator({ id: 'c', kind: 'nada', color: '#fff' })).toBeNull();
    // Un periodo con decimales no da ninguna cifra: se redondea; lo que no cuenta velas (desviaciones) los conserva.
    expect(normalizeIndicator({ id: 'd', kind: 'bb', params: { n: 14.5, k: 2.25 }, color: '#fff' })?.params).toMatchObject({ n: 15, k: 2.25 });
  });

  it('fuente y desplazamiento, como en TradingView', () => {
    const bars = [1, 2, 3, 4].map((c, i) => ({ t: `2026-01-0${i + 1}`, o: c, h: c + 10, l: c - 1, c }));
    const high = INDICATOR_DEFS.sma.compute(bars, { n: 1, src: 2, off: 0 }).v;
    expect(high).toEqual([11, 12, 13, 14]);
    const moved = INDICATOR_DEFS.sma.compute(bars, { n: 1, src: 0, off: 2 }).v;
    expect(moved!.slice(0, 3)).toEqual([null, null, 1]);
    expect(indicatorLabel({ id: 'x', kind: 'ema', params: { n: 20, src: 1, off: 5 }, color: '#fff' })).toBe('EMA 20 Apertura 5');
    expect(indicatorLabel({ id: 'x', kind: 'ema', params: { n: 20, src: 0, off: 0 }, color: '#fff' })).toBe('EMA 20');
  });

  it('el desplazamiento en la última vela: los mismos números que vigila el servidor', () => {
    // Iguales en LineIndicatorAlertTest.java.
    const bars = Array.from({ length: 40 }, (_, i) => ({ t: `v${i}`, o: 10 + i, h: 10 + i, l: 10 + i, c: 10 + i }));
    const last = (kind: 'sma' | 'wma' | 'bb', p: Record<string, number>, line = 'v') => INDICATOR_DEFS[kind].compute(bars, { src: 0, ...p })[line]![39] ?? null;
    expect(last('sma', { n: 5, off: 10 })).toBe(37);
    expect(last('wma', { n: 3, off: 1 })).toBeCloseTo(47 + 1 / 3, 9);
    expect(last('bb', { n: 5, k: 2, off: 3 }, 'mid')).toBe(44);
    expect(last('sma', { n: 5, off: 36 })).toBeNull();
    expect(last('sma', { n: 5, off: 200 })).toBeNull();
    expect(last('sma', { n: 5, off: -1 })).toBeNull();
  });

  it('la volatilidad histórica se anualiza con las velas del gráfico, salvo que se ponga otra cifra', () => {
    const at = (day: number, hour: number) => ({ t: `2026-12-${day}T${String(hour).padStart(2, '0')}:00Z`, o: 1, h: 1, l: 1, c: 1 });
    // El primer día y el de hoy, a medias; los enteros, nueve velas.
    const bars = [at(14, 16), ...[15, 16, 17].flatMap((d) => Array.from({ length: 9 }, (_, i) => at(d, 8 + i))), at(18, 8), at(18, 9)];
    expect(barsPerYear(bars, '1h', 1, false, 'Europe/Madrid')).toBe(252 * 9);
    expect(barsPerYear(bars, '1h', 1, true)).toBe(365 * 9);
    expect((['D', 'W', 'M'] as const).map((s) => barsPerYear([], s, 1, false))).toEqual([252, 52, 12]);
    expect([barsPerYear([], 'D', 1, true), barsPerYear([], 'W', 2, true), barsPerYear([], 'M', 3, false)]).toEqual([365, 26, 4]);

    const moved = [10, 11, 10, 12, 11].map((c, i) => ({ t: `v${i}`, o: c, h: c, l: c, c }));
    const hv = (y: number, perYear?: number) => computeAll(moved, [{ id: 'h', kind: 'hv', params: { n: 3, y }, color: '#fff' }], undefined, perYear).get('h')!.v!.at(-1)!;
    expect(hv(252, 52) / hv(252)).toBeCloseTo(Math.sqrt(52 / 252), 9);
    expect(hv(100, 52)).toBe(hv(100));
    expect(indicatorLabel({ id: 'h', kind: 'hv', params: { n: 10, y: 252 }, color: '#fff' })).toBe('HV 10');
    expect(indicatorLabel({ id: 'h', kind: 'hv', params: { n: 10, y: 52 }, color: '#fff' })).toBe('HV 10 52');
  });

  it('Fisher: lo que pasa de ±0,99 salta a ±0,999, como en TradingView', () => {
    const bars = Array.from({ length: 30 }, (_, i) => ({ t: `v${i}`, o: i, h: i, l: i, c: i }));
    // En subida seguida el valor suavizado tiende a 0,33/0,33 = 1: 0,33 · (1 − 0,67^k), que pasa de 0,99 a la duodécima.
    let [val, prev] = [0, 0];
    const want = Array.from({ length: 26 }, () => {
      val = 0.33 + 0.67 * val;
      if (val > 0.99) val = 0.999;
      return (prev = 0.5 * Math.log((1 + val) / (1 - val)) + 0.5 * prev);
    });
    const got = fisher(bars, 5).v.slice(4);
    got.forEach((x, i) => expect(x).toBeCloseTo(want[i]!, 9));
    expect(got.at(-1)).toBeCloseTo(Math.log(1.999 / 0.001), 3);
    // Una vela con 0,9905 da 0,999, no 0,9905.
    expect(want[11]! - 0.5 * want[10]!).toBeCloseTo(0.5 * Math.log(1.999 / 0.001), 9);
  });
});
