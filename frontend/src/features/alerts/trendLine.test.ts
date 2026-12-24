import { describe, expect, it } from 'vitest';
import { INTRADAY_MINUTES, type IntradayInterval } from '@/shared';
import { toLogical } from '../watchlist/chartDrawing.ts';
import { alertLine, trendValueNow, type TrendLine } from './trendLine.ts';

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
];

describe('valor de la línea de tendencia de un aviso', () => {
  it.each(CASES)('%s', (_n, symbol, line, now, value) => {
    expect(trendValueNow(symbol, line, at(now))).toBeCloseTo(value, 6);
  });

  it('una línea vertical no tiene valor', () => {
    expect(trendValueNow('SAN.MC', { t1: '2026-12-01', p1: 1, t2: '2026-12-01', p2: 2 })).toBeNull();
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
        const line = alertLine([{ t: dates[0]!, p: 10 }, { t: dates[1]!, p: 10.1 }], step);
        for (const t of dates.slice(2)) {
          const chart = 10 + 0.1 * (toLogical(dates, t, interval) - toLogical(dates, dates[0]!, interval));
          expect(trendValueNow(symbol, line, at(t) + 60_000 * (step - 1)), `${symbol} ${interval} ${t}`).toBeCloseTo(chart, 6);
        }
      }
    }
  });

  it('en un gráfico de días, un punto dibujado en intradía cuenta como su día', () => {
    expect(alertLine([{ t: '2026-12-01T09:00Z', p: 1 }, { t: '2026-12-03', p: 2 }], null)).toEqual({ t1: '2026-12-01', p1: 1, t2: '2026-12-03', p2: 2 });
    expect(alertLine([{ t: '2026-12-01T09:00Z', p: 1 }, { t: '2026-12-01T10:00Z', p: 2 }], 60)).toEqual({ t1: '2026-12-01T09:00Z', p1: 1, t2: '2026-12-01T10:00Z', p2: 2, step: 60 });
  });
});
