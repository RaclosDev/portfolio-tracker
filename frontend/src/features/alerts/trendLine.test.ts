import { describe, expect, it } from 'vitest';
import { INTRADAY_MINUTES, type IntradayInterval } from '@/shared';
import { toLogical } from '../watchlist/chartDrawing.ts';
import { alertLine, priceMoment, trendValueAt, type TrendLine } from './trendLine.ts';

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

  it('guarda la escala logarítmica solo si el gráfico la lleva', () => {
    const points = [{ t: '2026-12-01', p: 100 }, { t: '2026-12-02', p: 200 }];
    const chart = { bars: [], at: () => 0 };
    expect(alertLine(points, null, 'SAN.MC', { ...chart, log: true })).toEqual({ t1: '2026-12-01', p1: 100, t2: '2026-12-02', p2: 200, log: true });
    expect(alertLine(points, null, 'SAN.MC', { ...chart, log: false })).toEqual({ t1: '2026-12-01', p1: 100, t2: '2026-12-02', p2: 200 });
  });

  it('una línea vertical no tiene valor', () => {
    expect(trendValueAt('SAN.MC', { t1: '2026-12-01', p1: 1, t2: '2026-12-01', p2: 2 }, '2026-12-02')).toBeNull();
  });

  it('coincide con el gráfico, vela a vela', () => {
    const days = ['17', '18', '19', '20', '21', '22', '23'].map((d) => `2026-12-${d}`);
    // Horas UTC de invierno: Madrid abre a las 8:00 y Nueva York a las 14:30.
    const market = (from: number, to: number, weekend: boolean, step: number) => days
      .filter((d) => weekend || ![0, 6].includes(new Date(d).getUTCDay()))
      .flatMap((d) => { const out: string[] = []; for (let m = from; m < to; m += step) out.push(`${new Date(at(`${d}T00:00Z`) + m * 60_000).toISOString().slice(0, 16)}Z`); return out; });
    for (const [symbol, from, to, weekend] of [['SAN.MC', 480, 990, false], ['NVDA', 870, 1260, false], ['BTC-EUR', 0, 1440, true]] as const) {
      for (const interval of ['5m', '15m', '30m', '1h', '4h'] as IntradayInterval[]) {
        const step = INTRADAY_MINUTES[interval];
        const dates = market(from, to, weekend, step);
        const line = alertLine([{ t: dates[0]!, p: 10 }, { t: dates[1]!, p: 10.1 }], step, symbol);
        for (const t of dates.slice(2)) {
          const chart = 10 + 0.1 * (toLogical(dates, t, interval) - toLogical(dates, dates[0]!, interval));
          expect(trendValueAt(symbol, line, new Date(at(t) + 60_000 * (step - 1)).toISOString()), `${symbol} ${interval} ${t}`).toBeCloseTo(chart, 6);
        }
      }
    }
  });

  it('en un gráfico de días, un punto dibujado en intradía cuenta como su día', () => {
    expect(alertLine([{ t: '2026-12-01T09:00Z', p: 1 }, { t: '2026-12-03', p: 2 }], null, 'SAN.MC')).toEqual({ t1: '2026-12-01', p1: 1, t2: '2026-12-03', p2: 2 });
    expect(alertLine([{ t: '2026-12-01T09:00Z', p: 1 }, { t: '2026-12-01T10:00Z', p: 2 }], 60, 'SAN.MC')).toEqual({ t1: '2026-12-01T09:00Z', p1: 1, t2: '2026-12-01T10:00Z', p2: 2, step: 60 });
  });

  it('con horario ampliado, coincide con el gráfico en cada vela de sesión, también las que vienen', () => {
    // Como las da la fuente: de 1:00 a 24:00 UTC en días laborables, con la sesión normal de 14:30 a 21:00 en invierno.
    const days = ['14', '15', '16', '17', '18', '21', '22', '23', '28', '29'].map((d) => `2026-12-${d}`);
    for (const interval of ['5m', '15m', '30m', '1h'] as IntradayInterval[]) {
      const step = INTRADAY_MINUTES[interval];
      const all = days.flatMap((d) => {
        const out: { t: string; s?: string }[] = [];
        const push = (from: number, to: number, s?: string) => { for (let m = from; m < to; m += step) out.push({ t: `${new Date(at(`${d}T00:00Z`) + m * 60_000).toISOString().slice(0, 16)}Z`, ...(s ? { s } : {}) }); };
        push(60, 540, 'overnight'); push(540, 870, 'pre'); push(870, 1260); push(1260, 1440, 'post');
        return out;
      });
      // El aviso se crea el 22, después del cierre, con una línea que empieza en la preapertura.
      const dates = all.map((b) => b.t);
      const known = all.filter((b) => b.t < '2026-12-22T22:00Z');
      const logical = (t: string) => toLogical(dates, t, interval);
      const points = [{ t: '2026-12-21T10:00Z', p: 190 }, { t: '2026-12-22T15:30Z', p: 200 }];
      const line = alertLine(points, step, 'NVDA', { bars: known, at: logical });
      const slope = 10 / (logical(points[1]!.t) - logical(points[0]!.t));
      for (const b of all.filter((x) => !x.s && x.t >= '2026-12-15' && x.t < '2026-12-24')) {
        expect(trendValueAt('NVDA', line, b.t), `${interval} ${b.t}`).toBeCloseTo(190 + slope * (logical(b.t) - logical(points[0]!.t)), 6);
      }
      const inLog = alertLine(points, step, 'NVDA', { bars: known, at: logical, log: true });
      for (const b of all.filter((x) => !x.s && x.t < '2026-12-24')) {
        expect(trendValueAt('NVDA', inLog, b.t), `log ${interval} ${b.t}`).toBeCloseTo(190 * (200 / 190) ** ((logical(b.t) - logical(points[0]!.t)) / (logical(points[1]!.t) - logical(points[0]!.t))), 6);
      }
      // Con las velas normales (una bolsa sin horario ampliado), la línea se guarda como siempre.
      expect(alertLine(points, step, 'NVDA', { bars: known.filter((b) => !b.s), at: logical })).toEqual({ t1: points[0]!.t, p1: 190, t2: points[1]!.t, p2: 200, step });
    }
  });

  it('se mira en el momento del precio; si solo hay día, en su sesión; si no, ahora', () => {
    const now = at('2026-12-18T00:01:00Z');
    expect(priceMoment({ priceTime: '2026-12-17T16:35:00.000Z', asOf: '2026-12-16' }, now)).toBe('2026-12-17T16:35:00.000Z');
    expect(priceMoment({ asOf: '2026-12-16' }, now)).toBe('2026-12-16');
    expect(priceMoment({ priceTime: 'basura', asOf: '2026-12-16T00:00:00Z' }, now)).toBe('2026-12-16');
    for (const q of [null, {}, { asOf: '' }, { asOf: 'sin fecha 1' }]) expect(priceMoment(q, now)).toBe('2026-12-18T00:01:00.000Z');
  });
});
