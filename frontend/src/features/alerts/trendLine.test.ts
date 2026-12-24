import { describe, expect, it } from 'vitest';
import { INTRADAY_MINUTES, type Candle } from '@/shared';
import { chartGrid } from '../../lib/barGrid.ts';
import { sessionOf } from '../../lib/marketHours.ts';
import { aggregate, fromLogical, groupBars, isIntraday, toLogical, type Step } from '../watchlist/chartDrawing.ts';
import { alertLine, priceMoment, trendValueAt, type LineChart, type TrendLine } from './trendLine.ts';

const at = (iso: string) => Date.parse(iso);

/* Los mismos números que `TrendTimeTest.java`: la web y el servidor tienen que dar lo mismo. */
const CASES: [string, string, TrendLine, string, number][] = [
  ['acción diaria', 'SAN.MC', { t1: '2026-11-30', p1: 10, t2: '2026-12-01', p2: 11 }, '2026-12-07T12:00:00Z', 15],
  ['acción diaria en domingo', 'SAN.MC', { t1: '2026-11-30', p1: 10, t2: '2026-12-01', p2: 11 }, '2026-12-06T12:00:00Z', 14],
  ['acción diaria, lunes antes de abrir: aún la del viernes', 'SAN.MC', { t1: '2026-11-30', p1: 10, t2: '2026-12-01', p2: 11 }, '2026-12-07T07:30:00Z', 14],
  ['Nueva York diaria, de madrugada en Madrid: la sesión que acaba de cerrar', 'NVDA', { t1: '2026-11-30', p1: 10, t2: '2026-12-01', p2: 11 }, '2026-12-08T01:00:00Z', 15],
  ['Sídney diaria, antes de medianoche UTC: ya la sesión nueva', 'CBA.AX', { t1: '2026-11-30', p1: 10, t2: '2026-12-01', p2: 11 }, '2026-12-07T23:30:00Z', 16],
  ['cripto diaria', 'BTC-EUR', { t1: '2026-12-01', p1: 60000, t2: '2026-12-11', p2: 61000 }, '2026-12-23T12:00:00Z', 62200],
  ['Madrid 1 h', 'SAN.MC', { t1: '2026-12-21T09:00Z', p1: 10, t2: '2026-12-21T15:00Z', p2: 10.6, step: 60 }, '2026-12-23T10:00:00Z', 11.9],
  ['Madrid 1 h, sábado: la última vela del viernes', 'SAN.MC', { t1: '2026-12-17T08:00Z', p1: 10, t2: '2026-12-17T16:00Z', p2: 10.8, step: 60 }, '2026-12-19T12:00:00Z', 11.7],
  ['Madrid 1 h, lunes antes de abrir: igual', 'SAN.MC', { t1: '2026-12-17T08:00Z', p1: 10, t2: '2026-12-17T16:00Z', p2: 10.8, step: 60 }, '2026-12-21T07:00:00Z', 11.7],
  ['Nueva York 1 h, con el cambio de hora en medio', 'NVDA', { t1: '2026-10-30T13:30Z', p1: 100, t2: '2026-10-30T19:30Z', p2: 106, step: 60 }, '2026-11-02T15:45:00Z', 108],
  ['cripto 1 h en fin de semana', 'BTC-EUR', { t1: '2026-12-18T00:00Z', p1: 100, t2: '2026-12-18T10:00Z', p2: 110, step: 60 }, '2026-12-20T00:30:00Z', 148],
  ['Madrid sin el tamaño de la vela', 'SAN.MC', { t1: '2026-12-21T08:00Z', p1: 10, t2: '2026-12-21T16:30Z', p2: 10.85 }, '2026-12-22T09:00:00Z', 10.95],
  ['una punta sin hora', 'SAN.MC', { t1: '2026-12-21', p1: 10, t2: '2026-12-22T08:00Z', p2: 10.9, step: 60 }, '2026-12-22T09:10:00Z', 11],
  ['Fráncfort 1 h: de 8:00 a 22:00, catorce velas', 'SAP.F', { t1: '2026-12-21T07:00Z', p1: 10, t2: '2026-12-21T08:00Z', p2: 11, step: 60 }, '2026-12-22T07:10:00Z', 24],
  ['Copenhague 1 h: ocho velas al día', 'NOVO-B.CO', { t1: '2026-12-21T08:00Z', p1: 10, t2: '2026-12-21T09:00Z', p2: 11, step: 60 }, '2026-12-22T08:10:00Z', 18],
  ['Helsinki 1 h: abre a las 10:00 de allí y hace nueve', 'NOKIA.HE', { t1: '2026-12-21T08:00Z', p1: 10, t2: '2026-12-21T09:00Z', p2: 11, step: 60 }, '2026-12-22T08:10:00Z', 19],
  ['Bombay 1 h: abre a las 9:15 y hace siete', 'RELIANCE.NS', { t1: '2026-12-21T03:45Z', p1: 10, t2: '2026-12-21T04:45Z', p2: 11, step: 60 }, '2026-12-22T03:50:00Z', 17],
  ['Sídney 1 h, antes de medianoche UTC', 'CBA.AX', { t1: '2026-12-20T23:00Z', p1: 10, t2: '2026-12-21T00:00Z', p2: 11, step: 60 }, '2026-12-21T23:10:00Z', 17],
  ['Nueva York 1 h con horario ampliado: 19 velas de fuera por sesión', 'NVDA', { t1: '2026-12-21T14:30Z', p1: 100, t2: '2026-12-21T15:30Z', p2: 101, step: 60, ext: 19 }, '2026-12-22T16:45:00Z', 128],
  ['la misma, con la bolsa cerrada: la última vela de la sesión', 'NVDA', { t1: '2026-12-21T14:30Z', p1: 100, t2: '2026-12-21T15:30Z', p2: 101, step: 60, ext: 19 }, '2026-12-22T21:00:00Z', 132],
  ['la misma, el lunes antes de abrir: la última del viernes', 'NVDA', { t1: '2026-12-17T14:30Z', p1: 100, t2: '2026-12-17T15:30Z', p2: 101, step: 60, ext: 19 }, '2026-12-21T10:00:00Z', 132],
  ['la misma, el lunes a las 9:30 de allí', 'NVDA', { t1: '2026-12-17T14:30Z', p1: 100, t2: '2026-12-17T15:30Z', p2: 101, step: 60, ext: 19 }, '2026-12-21T14:35:00Z', 152],
  ['horario ampliado sin velas de fuera: como la normal', 'SAN.MC', { t1: '2026-12-21T09:00Z', p1: 10, t2: '2026-12-21T15:00Z', p2: 10.6, step: 60, ext: 0 }, '2026-12-23T10:00:00Z', 11.9],
  ['Nueva Zelanda diaria, recién abierta: ya la sesión nueva', 'AIR.NZ', { t1: '2026-12-14', p1: 100, t2: '2026-12-15', p2: 101 }, '2026-12-15T22:20:00Z', 102],
  ['Nueva Zelanda 1 h: abre a las 10:00 y hace siete', 'AIR.NZ', { t1: '2026-12-14T21:00Z', p1: 10, t2: '2026-12-14T22:00Z', p2: 11, step: 60 }, '2026-12-15T21:10:00Z', 17],
  ['solo el día del precio, diaria: su sesión', '0P0001', { t1: '2026-12-14', p1: 100, t2: '2026-12-15', p2: 101 }, '2026-12-17', 103],
  ['solo el día del precio, 1 h: la primera vela', 'SAN.MC', { t1: '2026-12-21T08:00Z', p1: 10, t2: '2026-12-21T09:00Z', p2: 11, step: 60 }, '2026-12-22', 19],
  ['escala logarítmica, diaria: se dobla cada sesión', 'SAN.MC', { t1: '2026-11-30', p1: 100, t2: '2026-12-01', p2: 200, log: true }, '2026-12-02T12:00:00Z', 400],
  ['escala logarítmica, 1 h, a la baja', 'SAN.MC', { t1: '2026-12-21T08:00Z', p1: 80, t2: '2026-12-21T09:00Z', p2: 40, step: 60, log: true }, '2026-12-21T11:10:00Z', 10],
  ['escala logarítmica con un precio que no es positivo: recta', 'SAN.MC', { t1: '2026-11-30', p1: 0, t2: '2026-12-01', p2: 1, log: true }, '2026-12-02T12:00:00Z', 2],
];

describe('valor de la línea de tendencia de un aviso', () => {
  it.each(CASES)('%s', (_n, symbol, line, now, value) => {
    expect(trendValueAt(symbol, line, now)).toBeCloseTo(value, 6);
  });

  it('una línea vertical no tiene valor', () => {
    expect(trendValueAt('SAN.MC', { t1: '2026-12-01', p1: 1, t2: '2026-12-01', p2: 2 }, '2026-12-02')).toBeNull();
  });

  it('se mira en el momento del precio; si solo hay día, en su sesión; si no, ahora', () => {
    const now = at('2026-12-18T00:01:00Z');
    expect(priceMoment({ priceTime: '2026-12-17T16:35:00.000Z', asOf: '2026-12-16' }, now)).toBe('2026-12-17T16:35:00.000Z');
    expect(priceMoment({ asOf: '2026-12-16' }, now)).toBe('2026-12-16');
    expect(priceMoment({ priceTime: 'basura', asOf: '2026-12-16T00:00:00Z' }, now)).toBe('2026-12-16');
    for (const q of [null, {}, { asOf: '' }, { asOf: 'sin fecha 1' }]) expect(priceMoment(q, now)).toBe('2026-12-18T00:01:00.000Z');
  });
});

/** Un gráfico como lo monta `CandleChart`. */
function chartOf(symbol: string, all: Candle[], step: Step, n: number, log = false): LineChart {
  const units = isIntraday(step) ? all : aggregate(all, step);
  const session = sessionOf(symbol);
  const bars = groupBars(units, n, isIntraday(step), session?.everyDay ? undefined : session?.tz);
  const dates = bars.map((b) => b.t);
  const grid = chartGrid(symbol, isIntraday(step) ? INTRADAY_MINUTES[step] * n : 1440, bars);
  return { bars, at: (t) => toLogical(dates, t, step, n, grid), log, step, n };
}
/** Lo que pinta `DrawingsPrimitive` en una posición: recta entre sus dos puntos, en precio o en su logaritmo. */
function painted(points: { t: string; p: number }[], chart: LineChart, l: number): number {
  const [a, b] = points.map((x) => ({ l: chart.at(x.t), y: chart.log ? Math.log(x.p) : x.p }));
  const y = a!.y + ((b!.y - a!.y) * (l - a!.l)) / (b!.l - a!.l);
  return chart.log ? Math.exp(y) : y;
}
const candle = (t: string, s?: Candle['s']): Candle => ({ t, o: 1, h: 1, l: 1, c: 1, ...(s ? { s } : {}) });
const DAYS = Array.from({ length: 60 }, (_, i) => new Date(at('2026-10-20T00:00Z') + i * 86_400_000).toISOString().slice(0, 10));
/** Apertura y cierre en UTC de cada bolsa, con el cambio de hora de por medio (25 de octubre y 1 de noviembre). */
const MARKETS: Record<string, (d: string) => [number, number]> = {
  'SAN.MC': (d) => (d < '2026-10-25' ? [420, 930] : [480, 990]),
  NVDA: (d) => (d < '2026-11-01' ? [810, 1200] : [870, 1260]),
  'BTC-EUR': () => [0, 1440],
  'CBA.AX': () => [-60, 310],
  'EURUSD=X': () => [0, 1440],
  'RELIANCE.NS': () => [225, 600],
};
function candles(symbol: string, step: Step, ext = false): Candle[] {
  const days = DAYS.filter((d) => symbol === 'BTC-EUR' || ![0, 6].includes(new Date(d).getUTCDay()));
  if (!isIntraday(step)) return days.map((d) => candle(d));
  const min = INTRADAY_MINUTES[step];
  return days.flatMap((d) => {
    const [open, close] = MARKETS[symbol]!(d);
    const out: Candle[] = [];
    const push = (from: number, to: number, s?: Candle['s']) => {
      for (let m = from; m < to; m += min) out.push(candle(`${new Date(at(`${d}T00:00Z`) + m * 60_000).toISOString().slice(0, 16)}Z`, s));
    };
    if (ext) push(open - 330, open, 'pre');
    push(open, close);
    if (ext) push(close, close + 240, 'post');
    return out;
  });
}

describe('el aviso vale lo que pinta el gráfico', () => {
  const STEPS: [Step, number][] = [['5m', 1], ['15m', 1], ['30m', 1], ['1h', 1], ['1h', 2], ['1h', 3], ['4h', 1], ['D', 1], ['D', 5], ['D', 25], ['W', 1], ['W', 2], ['M', 1]];
  const cases = Object.keys(MARKETS).flatMap((symbol) => STEPS.flatMap(([step, n]) =>
    (symbol === 'NVDA' && isIntraday(step) ? [false, true] : [false]).map((ext) => [symbol, step, n, ext] as const)));

  it.each(cases)('%s %s×%s, horario ampliado %s', (symbol, step, n, ext) => {
    const all = candles(symbol, step, ext);
    // Cortes en medio de la historia, para que haya velas después: por la mañana, al cierre, en viernes…
    for (const cut of [0.6, 0.71, 0.83, 0.95].map((k) => Math.floor(all.length * k))) {
      let known = all.slice(0, cut);
      while (known.at(-1)!.s) known = known.slice(0, -1);
      const lastBar = known.at(-1)!.t;
      const when = isIntraday(step) ? new Date(at(lastBar) + 60_000).toISOString() : lastBar;
      for (const log of [false, true]) {
        const chart = chartOf(symbol, known, step, n, log);
        const z = chart.bars.length - 1;
        const dates = chart.bars.map((b) => b.t);
        const grid = chartGrid(symbol, isIntraday(step) ? INTRADAY_MINUTES[step] * n : 1440, chart.bars);
        const date = (l: number) => fromLogical(dates, l, step, n, grid);
        // Pasados, uno en el futuro, los dos en el futuro, antes de la primera vela, y los de un dibujo hecho en diario.
        const lines = [[date(0), date(z - 1)], [date(z - 1), date(z)], [date(z - 1), date(z + 30)], [date(z + 3), date(z + 80)], [date(-40), date(z)], ['2026-10-22', known[0]!.t.length > 10 ? '2026-11-11' : date(z)]];
        for (const [t1, t2] of lines) {
          const points = [{ t: t1!, p: 100 }, { t: t2!, p: 104 }];
          if (chart.at(t1!) === chart.at(t2!)) continue;
          const line = alertLine(points, symbol, chart, when);
          const value = painted(points, chart, z);
          const label = `${lastBar} ${t1} ${t2} ${log}`;
          expect(trendValueAt(symbol, line, when)! / value, label).toBeCloseTo(1, 9);
          // Y en las velas de sesión que vienen después, sin festivos: el mismo aviso sigue sobre la línea.
          if (n > 1 || step === 'W' || step === 'M') continue;
          const later = all.findIndex((b) => b.t === lastBar);
          for (let i = later; i < Math.min(all.length, later + 120); i++) {
            if (!all[i]!.s) expect(trendValueAt(symbol, line, all[i]!.t)! / painted(points, chart, z + i - later), `${label} → ${all[i]!.t}`).toBeCloseTo(1, 9);
          }
        }
      }
    }
  });

  it.each(cases.filter(([, step]) => step !== 'M'))('%s %s×%s, ampliado %s: un punto a la derecha no se mueve al llegar las velas', (symbol, step, n, ext) => {
    const all = candles(symbol, step, ext);
    const bars = chartOf(symbol, all, step, n).bars;
    const cut = Math.floor(bars.length * 0.6);
    // Con las velas hasta `cut`, la fecha que se guarda es la de la vela que saldrá ahí.
    const dates = bars.slice(0, cut + 1).map((b) => b.t);
    const grid = chartGrid(symbol, isIntraday(step) ? INTRADAY_MINUTES[step] * n : 1440, bars.slice(0, cut + 1));
    for (const k of [1, 2, 7, 40]) {
      const t = fromLogical(dates, cut + k, step, n, grid);
      expect(toLogical(dates, t, step, n, grid), t).toBe(cut + k);
      if (cut + k < bars.length) expect(toLogical(bars.map((b) => b.t), t, step, n, grid), t).toBe(cut + k);
    }
  });

  it('un punto a la derecha guardado antes por reloj (de madrugada) va a la vela en la que quedará', () => {
    const all = candles('SAN.MC', '1h');
    const known = all.filter((b) => b.t < '2026-12-10');
    const before = chartOf('SAN.MC', known, '1h', 1).at('2026-12-10T03:00Z');
    expect(before).toBe(known.length - 1);
    expect(chartOf('SAN.MC', all, '1h', 1).at('2026-12-10T03:00Z')).toBe(before);
  });

  it('de lo dibujado en diario, visto en 1 h: avanza dentro del día', () => {
    const all = candles('SAN.MC', '1h');
    const points = [{ t: '2026-12-01', p: 180 }, { t: '2026-12-02', p: 189 }];
    const line = alertLine(points, 'SAN.MC', chartOf('SAN.MC', all.filter((b) => b.t < '2026-12-03T12:00Z'), '1h', 1), '2026-12-03T11:10:00Z');
    expect(trendValueAt('SAN.MC', line, '2026-12-03T11:10:00Z')).toBeCloseTo(201, 6);
  });

  it('con las velas por detrás del precio y con un precio del que solo se sabe el día', () => {
    const all = candles('SAN.MC', '1h');
    const chart = chartOf('SAN.MC', all.filter((b) => b.t < '2026-12-03'), '1h', 1);
    const points = [{ t: '2026-12-02T08:00Z', p: 100 }, { t: '2026-12-02T09:00Z', p: 101 }];
    const value = (when: string) => trendValueAt('SAN.MC', alertLine(points, 'SAN.MC', chart, when), when);
    expect(value('2026-12-03T08:10:00Z')).toBeCloseTo(109, 6);
    // La vela de última hora que añade la fuente detrás no cuenta.
    const loose = { ...chart, bars: [...chart.bars, candle('2026-12-02T16:20Z')] };
    expect(trendValueAt('SAN.MC', alertLine(points, 'SAN.MC', loose, '2026-12-02T16:25:00Z'), '2026-12-02T16:25:00Z')).toBeCloseTo(108, 6);
    expect(value('2026-12-02')).toBeCloseTo(108, 6);
  });

  it('en la misma vela es vertical, y con un precio que no es positivo no es logarítmica', () => {
    const chart = chartOf('SAN.MC', candles('SAN.MC', 'D'), 'D', 1, true);
    expect(trendValueAt('SAN.MC', alertLine([{ t: '2026-12-01T09:00Z', p: 1 }, { t: '2026-12-01', p: 2 }], 'SAN.MC', chart, '2026-12-02'), '2026-12-02')).toBeNull();
    const line = alertLine([{ t: '2026-12-01', p: 0 }, { t: '2026-12-02', p: 1 }], 'SAN.MC', chart, '2026-12-04');
    expect(line.log).toBeUndefined();
    expect(trendValueAt('SAN.MC', line, '2026-12-04')).toBeCloseTo(3, 6);
    expect(alertLine([{ t: '2026-12-01', p: 1 }, { t: '2026-12-02', p: 2 }], 'SAN.MC', chart, '2026-12-04').log).toBe(true);
  });
});
