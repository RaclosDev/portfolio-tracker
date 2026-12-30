import { describe, expect, it } from 'vitest';
import type { Candle, ChartDrawing } from '@/shared';
import {
  addWeekdays, aggregate, barsUntil, channelOffset, defaultPeriod, distToSegment, dragHandle, ema, eventBar, fromLogical, insidePolygon, intervalLabel, intradayStart, isIntraday, markBars, mergeLive, moveDrawing, patchDrawings, placeDrawing, prevCloseBar,
  periodBase, periodReturn, periodFits, PERIODS, sma, snapPrice, stepFor, toLogical, weekdaysBetween,
} from './chartDrawing.ts';

// Jueves 13 a miércoles 19 de noviembre de 2026, sin el fin de semana.
const dates = ['2026-11-13', '2026-11-16', '2026-11-17', '2026-11-18', '2026-11-19'];

describe('geometría del gráfico de velas', () => {
  it('cuenta días laborables en los dos sentidos', () => {
    expect(weekdaysBetween('2026-11-13', '2026-11-16')).toBe(1);
    expect(weekdaysBetween('2026-11-16', '2026-11-13')).toBe(-1);
    expect(addWeekdays('2026-11-19', 2)).toBe('2026-11-23');
    expect(addWeekdays('2026-11-13', -1)).toBe('2026-11-12');
  });

  it('pasa fechas a posiciones y vuelta, también fuera de los datos', () => {
    expect(toLogical(dates, '2026-11-17')).toBe(2);
    expect(toLogical(dates, '2026-11-23')).toBe(6);
    expect(toLogical(dates, '2026-11-11')).toBe(-2);
    expect(fromLogical(dates, 2.4)).toBe('2026-11-17');
    expect(fromLogical(dates, 6)).toBe('2026-11-23');
    expect(fromLogical(dates, -2)).toBe('2026-11-11');
  });

  it('la paralela del canal se separa lo que marca el tercer punto', () => {
    const a = { t: '2026-11-13', p: 10 };
    const b = { t: '2026-11-17', p: 12 };
    expect(channelOffset(dates, [a, b, { t: '2026-11-16', p: 14 }])).toBeCloseTo(3);
  });

  it('mide la distancia a un segmento', () => {
    expect(distToSegment(5, 3, 0, 0, 10, 0)).toBe(3);
    expect(distToSegment(13, 4, 0, 0, 10, 0)).toBe(5);
  });

  it('sabe si un clic cae dentro de un canal', () => {
    const quad: [number, number][] = [[0, 0], [10, 2], [10, 8], [0, 6]];
    expect(insidePolygon(5, 4, quad)).toBe(true);
    expect(insidePolygon(5, 9, quad)).toBe(false);
  });
});

const candle = (t: string, c: number, o = c, h = c, l = c): Candle => ({ t, o, h, l, c }) as Candle;

describe('intervalos, medias y periodos', () => {
  it('agrega velas semanales y mensuales', () => {
    const daily = [candle('2026-10-29', 10, 9, 11, 8), candle('2026-10-30', 12, 10, 13, 9), candle('2026-11-02', 11, 12, 14, 10), candle('2026-11-03', 15, 11, 16, 7)];
    const weeks = aggregate(daily, 'W');
    expect(weeks.map((w) => [w.t, w.o, w.h, w.l, w.c])).toEqual([['2026-10-29', 9, 13, 8, 12], ['2026-11-02', 12, 16, 7, 15]]);
    expect(aggregate(daily, 'M').map((m) => m.t)).toEqual(['2026-10-29', '2026-11-02']);
    expect(daily[0]!.c).toBe(10);
  });
  it('suma el volumen de las velas agregadas', () => {
    const daily = [{ ...candle('2026-10-29', 10), v: 100 }, { ...candle('2026-10-30', 11), v: 50 }, { ...candle('2026-11-02', 12), v: 7 }];
    expect(aggregate(daily, 'W').map((w) => w.v)).toEqual([150, 7]);
    expect(daily[0]!.v).toBe(100);
  });

  it('sitúa fechas en barras semanales y mensuales', () => {
    const weeks = ['2026-11-02', '2026-11-09', '2026-11-16'];
    expect(toLogical(weeks, '2026-11-11', 'W')).toBe(1);
    expect(toLogical(weeks, '2026-11-30', 'W')).toBe(4);
    expect(fromLogical(weeks, 4, 'W')).toBe('2026-11-30');
    const months = ['2026-09-01', '2026-10-01', '2026-11-02'];
    expect(toLogical(months, '2026-10-15', 'M')).toBe(1);
    expect(fromLogical(months, 4, 'M')).toBe('2027-01-01');
    expect(fromLogical(months, -1, 'M')).toBe('2026-08-01');
  });

  it('calcula medias simples y exponenciales', () => {
    expect(sma([1, 2, 3, 4], 2)).toEqual([null, 1.5, 2.5, 3.5]);
    expect(ema([1, 2, 3, 4], 2)).toEqual([null, 1.5, 2.5, 3.5]);
    expect(ema([2, 2, 5], 2)[2]).toBeCloseTo(4);
  });

  it('pega el precio a la vela con el imán', () => {
    expect(snapPrice(candle('2026-11-19', 10, 9, 12, 8), 11.4)).toBe(12);
    expect(snapPrice(candle('2026-11-19', 10, 9, 12, 8), 9.6)).toBe(10);
  });

  it('mide la rentabilidad de cada periodo', () => {
    const cs = [candle('2025-11-18', 50), candle('2025-12-31', 80), candle('2026-01-02', 90), candle('2026-11-18', 95), candle('2026-11-19', 100)];
    expect(periodBase(cs, '1d')).toBe(3);
    expect(periodBase(cs, '1y')).toBe(0);
    expect(periodReturn(cs, 'ytd')).toBeCloseTo(0.25);
    expect(periodReturn(cs, 'max')).toBeCloseTo(1);
    expect(periodBase(cs, '5y')).toBeNull();
    expect(periodBase([], 'max')).toBeNull();
  });
});

describe('periodo de cada tamaño de vela', () => {
  /** Velas cada `every` minutos, de `open` a `close` (hora UTC), en cada uno de esos días. */
  const sessions = (days: string[], every: number, open = 8, close = 16.5, s?: Candle['s']) => days.flatMap((d) =>
    Array.from({ length: Math.ceil(((close - open) * 60) / every) }, (_, i) => ({
      ...candle(`${new Date(Date.parse(`${d}T00:00:00Z`) + (open * 60 + i * every) * 60_000).toISOString().slice(0, 16)}Z`, 10), ...(s ? { s } : {}),
    })));
  const week = ['2026-12-14', '2026-12-15', '2026-12-16', '2026-12-17', '2026-12-18', '2026-12-21', '2026-12-22'];
  const first = (bars: Candle[], id: Parameters<typeof intradayStart>[1]) => bars[intradayStart(bars, id).from]!.t;

  it('cada tamaño tiene el suyo, también los personalizados', () => {
    expect((['1m', '5m', '15m', '30m', '1h', '4h', 'D', 'W', 'M'] as const).map((s) => defaultPeriod(s))).toEqual(['1d', '1d', '5d', '5d', '1m', '3m', '6m', '5y', 'max']);
    expect([defaultPeriod('1m', 3), defaultPeriod('15m', 3), defaultPeriod('1h', 2), defaultPeriod('D', 2)]).toEqual(['1d', '5d', '1m', '1y']);
  });

  it('el periodo que se lee con la vela de ahora no la cambia; el que no, pasa a la suya', () => {
    const now = new Date('2026-12-23T12:00:00Z');
    const fits = (step: Parameters<typeof periodFits>[1], n = 1) => PERIODS.map(([id]) => id).filter((id) => periodFits(id, step, n, now));
    expect(fits('1m')).toEqual(['1d']);
    expect(fits('5m')).toEqual(['1d', '5d']);
    expect(fits('1h')).toEqual(['5d', '1m', '3m']);
    expect(fits('1h', 2)).toEqual(['1m', '3m', '6m']);
    expect(fits('D')).toEqual(['3m', '6m', 'ytd', '1y', '5y', 'max']);
    expect(PERIODS.map(([id]) => { const s = stepFor(id, now); return `${id} ${intervalLabel(s.step, s.n)}`; }))
      .toEqual(['1d 5m', '5d 15m', '1m 2h', '3m 4h', '6m D', 'ytd D', '1y D', '5y S', 'max S']);
    // A principios de año, «Año» son pocas sesiones. Y la vela propuesta siempre sirve para su periodo.
    expect(stepFor('ytd', new Date('2027-01-06T12:00:00Z'))).toEqual({ step: '15m', n: 1 });
    for (const [id] of PERIODS) { const s = stepFor(id, now); expect(periodFits(id, s.step, s.n, now)).toBe(true); }
  });

  it('un día es la última sesión que hubo y cinco días, cinco sesiones, sin contar el fin de semana', () => {
    const bars = sessions(week, 5);
    expect(first(bars, '1d')).toBe('2026-12-22T08:00Z');
    expect(first(bars, '5d')).toBe('2026-12-16T08:00Z');
  });

  it('antes de abrir, la sesión de ayer con la preapertura de hoy detrás', () => {
    const bars = [...sessions(week, 5, 14.5, 21), ...sessions(['2026-12-23'], 5, 9, 11, 'pre')];
    expect(first(bars, '1d')).toBe('2026-12-22T14:30Z');
  });

  it('una sesión que cambia de día en UTC (Sídney) no se parte', () => {
    expect(first(sessions(week, 5, 23, 29), '1d')).toBe('2026-12-22T23:00Z');
  });

  it('lo que cotiza sin parar cuenta 24 horas por día', () => {
    const bars = sessions(week, 60, 0, 24);
    expect(bars.length - intradayStart(bars, '1d').from).toBe(24);
    const all = sessions(['2026-12-16', '2026-12-17', '2026-12-18', '2026-12-19', '2026-12-20', '2026-12-21', '2026-12-22'], 60, 0, 24);
    expect(all.length - intradayStart(all, '5d').from).toBe(120);
  });

  it('los meses, por fecha; sin velas de tan atrás, todo lo que hay y se dice', () => {
    const bars = sessions(['2026-11-19', '2026-11-20', '2026-11-23', ...week], 60);
    expect(first(bars, '1m')).toBe('2026-11-23T08:00Z');
    expect(intradayStart(bars, '1y')).toEqual({ from: 0, short: true });
    expect(intradayStart(sessions(['2026-12-22'], 5), '5d')).toEqual({ from: 0, short: true });
    expect(intradayStart(sessions(['2026-12-22'], 5), '1d')).toEqual({ from: 0, short: false });
    expect(intradayStart([], '1d')).toEqual({ from: 0, short: true });
  });
});

describe('edición de dibujos', () => {
  const trend: ChartDrawing = { id: 'a', type: 'trend', points: [{ t: '2026-11-13', p: 10 }, { t: '2026-11-17', p: 12 }] };
  it('mueve un dibujo en barras y precio', () => {
    expect(moveDrawing(trend, 1, 0.5, dates, 'D').points).toEqual([{ t: '2026-11-16', p: 10.5 }, { t: '2026-11-18', p: 12.5 }]);
    const h: ChartDrawing = { id: 'h', type: 'hline', points: [{ t: '1970-01-01', p: 10 }] };
    expect(moveDrawing(h, 3, 1, dates, 'D').points).toEqual([{ t: '1970-01-01', p: 11 }]);
    const v: ChartDrawing = { id: 'v', type: 'vline', points: [{ t: '2026-11-16', p: 10 }] };
    expect(moveDrawing(v, 1, 5, dates, 'D').points).toEqual([{ t: '2026-11-17', p: 10 }]);
  });

  it('arrastra un punto, y el stop de una posición solo en precio', () => {
    expect(dragHandle(trend, 1, { t: '2026-11-19', p: 13 }).points[1]).toEqual({ t: '2026-11-19', p: 13 });
    const long: ChartDrawing = { id: 'l', type: 'long', points: [{ t: '2026-11-13', p: 10 }, { t: '2026-11-19', p: 11 }, { t: '2026-11-13', p: 9 }] };
    expect(dragHandle(long, 2, { t: '2026-11-18', p: 8.5 }).points[2]).toEqual({ t: '2026-11-13', p: 8.5 });
  });
});

describe('velas intradía', () => {
  const dates = ['2026-10-01T13:30Z', '2026-10-01T13:35Z', '2026-10-01T13:40Z', '2026-10-02T13:30Z'];

  it('sitúa cada punto en la vela que lo contiene y cuenta velas fuera de los datos', () => {
    expect(isIntraday('5m')).toBe(true);
    expect(isIntraday('D')).toBe(false);
    expect(toLogical(dates, '2026-10-01T13:35Z', '5m')).toBe(1);
    expect(toLogical(dates, '2026-10-01T13:37Z', '5m')).toBe(1);
    expect(toLogical(dates, '2026-10-02T13:45Z', '5m')).toBe(6);
    expect(toLogical(dates, '2026-10-01T13:20Z', '5m')).toBe(-2);
    // Un punto dibujado en diario cae en la primera vela de su día.
    expect(toLogical(dates, '2026-10-02', '5m')).toBe(3);
  });

  it('pasa de posición a fecha y hora, también más allá de la última vela', () => {
    expect(fromLogical(dates, 2, '5m')).toBe('2026-10-01T13:40Z');
    expect(fromLogical(dates, 5, '5m')).toBe('2026-10-02T13:40Z');
    expect(fromLogical(dates, -1, '5m')).toBe('2026-10-01T13:25Z');
  });

  it('en diario, un punto con hora cae en la vela de su día', () => {
    expect(toLogical(['2026-10-01', '2026-10-02', '2026-10-05'], '2026-10-02T15:00Z', 'D')).toBe(1);
  });
});

describe('precio en directo', () => {
  const day: Candle[] = [{ t: '2026-11-18', o: 10, h: 11, l: 9, c: 10.5 }];
  const bars: Candle[] = [{ t: '2026-11-19T09:00Z', o: 10, h: 10.2, l: 9.9, c: 10.1 }];

  it('actualiza la vela del día o abre la siguiente', () => {
    expect(mergeLive(day, 11.5, '2026-11-18T15:30:00Z', 'D')).toEqual([{ t: '2026-11-18', o: 10, h: 11.5, l: 9, c: 11.5 }]);
    expect(mergeLive(day, 10.7, '2026-11-19T08:01:00Z', 'D').at(-1)).toEqual({ t: '2026-11-19', o: 10.7, h: 10.7, l: 10.7, c: 10.7 });
    expect(mergeLive(day, 10.7, '2026-11-17T08:01:00Z', 'D')).toBe(day);
    expect(mergeLive(day, 10.5, undefined, 'D')).toBe(day);
    expect(mergeLive(day, 8, undefined, 'D')[0]).toMatchObject({ c: 8, l: 8 });
  });

  it('agrupa por el intervalo intradía', () => {
    expect(mergeLive(bars, 9.8, '2026-11-19T09:04:59Z', '5m')).toEqual([{ t: '2026-11-19T09:00Z', o: 10, h: 10.2, l: 9.8, c: 9.8 }]);
    expect(mergeLive(bars, 10.3, '2026-11-19T09:05:00Z', '5m').map((b) => b.t)).toEqual(['2026-11-19T09:00Z', '2026-11-19T09:05Z']);
    expect(mergeLive(bars, 10.3, '2026-11-19T09:05:00Z', '1h')).toHaveLength(1);
  });

  it('sigue el horario de las barras de la fuente, aunque no empiecen en punto (Nueva York)', () => {
    const ny: Candle[] = [{ t: '2026-12-02T15:30Z', o: 10, h: 10.2, l: 9.9, c: 10.1 }];
    // 15:45 es de la barra de 15:30: antes se descartaba por caer «antes» de ella.
    expect(mergeLive(ny, 10.4, '2026-12-02T15:45:00Z', '1h')).toEqual([{ t: '2026-12-02T15:30Z', o: 10, h: 10.4, l: 9.9, c: 10.4 }]);
    // 16:10 sigue en la de 15:30, sin abrir una barra falsa a las 16:00.
    expect(mergeLive(ny, 10.4, '2026-12-02T16:10:00Z', '1h').map((b) => b.t)).toEqual(['2026-12-02T15:30Z']);
    expect(mergeLive(ny, 10.4, '2026-12-02T16:31:00Z', '1h').map((b) => b.t)).toEqual(['2026-12-02T15:30Z', '2026-12-02T16:30Z']);
    // 4h: de las 18:30 a la apertura del día siguiente (14:30) hay cinco barras justas.
    const ny4: Candle[] = [{ t: '2026-12-01T18:30Z', o: 10, h: 10, l: 10, c: 10 }];
    expect(mergeLive(ny4, 11, '2026-12-02T14:31:00Z', '4h').at(-1)!.t).toBe('2026-12-02T14:30Z');
  });
});

describe('días laborables sin recorrer día a día (F19)', () => {
  // Las versiones de antes, día a día, como referencia.
  const DAY = 86_400_000;
  const utc = (t: string) => Date.parse(t.length > 10 ? t : `${t}T00:00:00Z`);
  const wd = (ms: number) => { const d = new Date(ms).getUTCDay(); return d !== 0 && d !== 6; };
  const betweenOld = (from: string, to: string) => {
    const a = utc(from);
    const b = utc(to);
    const sign = b >= a ? 1 : -1;
    let n = 0;
    for (let ms = a + sign * DAY; sign > 0 ? ms <= b : ms >= b; ms += sign * DAY) if (wd(ms)) n += sign;
    return n;
  };
  const addOld = (from: string, n: number) => {
    let ms = utc(from);
    const step = n >= 0 ? 1 : -1;
    for (let left = Math.abs(n); left > 0;) { ms += step * DAY; if (wd(ms)) left--; }
    return new Date(ms).toISOString().slice(0, 10);
  };
  const day = (i: number) => new Date(Date.UTC(2020, 0, 1) + i * DAY).toISOString().slice(0, 10);

  it('dan lo mismo que contando día a día, también en fin de semana y hacia atrás', () => {
    for (let a = 0; a < 21; a++) {
      for (const d of [-3000, -400, -15, -8, -7, -6, -1, 0, 1, 2, 5, 6, 7, 13, 365, 2900]) {
        expect(weekdaysBetween(day(a), day(a + d))).toBe(betweenOld(day(a), day(a + d)));
      }
      for (const n of [-1500, -11, -10, -6, -5, -4, -1, 0, 1, 4, 5, 6, 10, 11, 1500]) {
        expect(addWeekdays(day(a), n)).toBe(addOld(day(a), n));
      }
    }
    // Con hora (velas intradía guardadas en diario).
    expect(weekdaysBetween('2026-11-13T15:30:00Z', '2026-11-20T10:00:00Z')).toBe(betweenOld('2026-11-13T15:30:00Z', '2026-11-20T10:00:00Z'));
    expect(weekdaysBetween('2026-11-20T10:00:00Z', '2026-11-13T15:30:00Z')).toBe(betweenOld('2026-11-20T10:00:00Z', '2026-11-13T15:30:00Z'));
  });
});

describe('velas de varios días (25D, 2S…)', () => {
  // Tres velas de cinco sesiones.
  const groups = ['2026-11-02', '2026-11-09', '2026-11-16'];

  it('una fecha cae en la vela que la contiene, también en la última', () => {
    expect(toLogical(groups, '2026-11-05', 'D', 5)).toBe(0);
    expect(toLogical(groups, '2026-11-09', 'D', 5)).toBe(1);
    expect(toLogical(groups, '2026-11-20', 'D', 5)).toBe(2);
    expect(toLogical(['2026-11-02', '2026-11-16'], '2026-11-27', 'W', 2)).toBe(1);
  });

  it('fuera de las velas se cuentan velas enteras, y la fecha vuelve a su sitio', () => {
    expect(toLogical(groups, '2026-11-23', 'D', 5)).toBe(3);
    expect(toLogical(groups, '2026-10-30', 'D', 5)).toBe(-1);
    for (const [step, n] of [['D', 5], ['D', 25], ['W', 2], ['M', 3]] as const) {
      for (const i of [-4, -1, 3, 9]) expect(toLogical(groups, fromLogical(groups, i, step, n), step, n)).toBe(i);
    }
  });

  it('en intradía el multiplicador no cambia nada', () => {
    const hours = ['2026-11-19T08:00Z', '2026-11-19T10:00Z'];
    expect(toLogical(hours, '2026-11-19T14:00Z', '1h', 2)).toBe(toLogical(hours, '2026-11-19T14:00Z', '1h'));
    expect(fromLogical(hours, 5, '1h', 2)).toBe(fromLogical(hours, 5, '1h'));
  });
});

describe('dividendos sobre su vela', () => {
  it('en semanal y mensual, la vela que contiene la fecha, también la que está en curso', () => {
    const weeks = ['2026-12-07', '2026-12-14', '2026-12-21'];
    expect(eventBar(weeks, '2026-12-16', 'W')).toBe(1);
    expect(eventBar(weeks, '2026-12-23', 'W')).toBe(2);
    expect(eventBar(weeks, '2026-12-28', 'W')).toBeNull();
    const months = ['2026-10-01', '2026-11-02', '2026-12-01'];
    expect(eventBar(months, '2026-10-14', 'M')).toBe(0);
    expect(eventBar(months, '2026-12-23', 'M')).toBe(2);
  });

  it('en diario e intradía, la de su día; fuera de las velas, ninguna', () => {
    expect(eventBar(dates, '2026-11-17', 'D')).toBe(2);
    expect(eventBar(dates, '2026-11-12', 'D')).toBeNull();
    expect(eventBar(dates, '2026-11-20', 'D')).toBeNull();
    const four = ['2026-11-18T08:00Z', '2026-11-19T08:00Z', '2026-11-19T22:30Z'];
    expect(eventBar(four, '2026-11-18', '4h')).toBe(0);
    expect(eventBar(four, '2026-11-19', '4h')).toBe(1);
    expect(eventBar(four, '2026-11-20', '4h')).toBeNull();
  });
});

describe('repetición de barras', () => {
  it('al llegar historia antigua sigue en la misma fecha', () => {
    const recent = dates.map((t) => candle(t, 1));
    const all = [...['2026-11-10', '2026-11-11', '2026-11-12'].map((t) => candle(t, 1)), ...recent];
    for (const bars of [recent, all]) expect(bars[barsUntil(bars, '2026-11-17') - 1]!.t).toBe('2026-11-17');
    expect(barsUntil(recent, '2026-11-01')).toBe(2);
  });
});

describe('arrastrar y dar estilo', () => {
  const text = (over: Partial<ChartDrawing> = {}): ChartDrawing => ({ id: 'a', type: 'text', points: [{ t: '2026-11-13', p: 1 }], text: 'Texto', ...over });

  it('arrastrar solo cambia el sitio: el texto guardado mientras tanto se queda', () => {
    const moved = moveDrawing(text(), 2, 1, dates, 'D');
    expect(placeDrawing(text({ text: 'Soporte' }), moved)).toEqual(text({ text: 'Soporte', points: [{ t: '2026-11-17', p: 2 }] }));
    const pinned = text({ type: 'anchoredtext', levels: [0.1, 0.1] });
    expect(placeDrawing({ ...pinned, text: 'Nuevo' }, { ...pinned, levels: [0.5, 0.5] })).toMatchObject({ text: 'Nuevo', levels: [0.5, 0.5] });
  });

  it('el color de una selección no toca los dibujos bloqueados; desbloquear, sí', () => {
    const all = [text(), text({ id: 'b', locked: true }), text({ id: 'c' })];
    const ids = new Set(['a', 'b']);
    expect(patchDrawings(all, ids, { color: '#fff' }).map((d) => d.color)).toEqual(['#fff', undefined, undefined]);
    expect(patchDrawings(all, ids, { locked: false }).map((d) => d.locked)).toEqual([false, false, undefined]);
  });

  it('el cierre anterior es el de la sesión, no el de fuera de horario', () => {
    const c = (t: string, close: number, s?: 'pre' | 'post') => ({ t, o: close, h: close, l: close, c: close, ...(s ? { s } : {}) });
    const bars = [c('2026-12-16T20:30Z', 100), c('2026-12-16T22:00Z', 105, 'post'), c('2026-12-17T10:00Z', 106, 'pre'), c('2026-12-17T14:30Z', 107)];
    expect(prevCloseBar(bars, true)?.c).toBe(100);
    expect(prevCloseBar(bars.slice(0, 2), true)).toBeUndefined();
    expect(prevCloseBar([c('2026-12-16', 1), c('2026-12-17', 2)], false)?.c).toBe(1);
  });
});

describe('compras y ventas en su vela', () => {
  const marks = [{ date: '2026-06-05', side: 'buy' }, { date: '2026-06-06', side: 'buy' }, { date: '2026-06-14', side: 'buy' }, { date: '2026-11-03', side: 'sell' }];
  it('un fin de semana, en la última vela; antes de la primera, no salen', () => {
    expect(markBars(['2026-06-04', '2026-06-05', '2026-06-08'], marks.slice(0, 2))).toEqual([{ bar: 1, side: 'buy', n: 2 }]);
    expect(markBars(['2026-06-08'], marks.slice(0, 2))).toEqual([]);
  });
  it('en la repetición, las de después de la última vela a la vista no salen', () => {
    expect(markBars(['2026-06-05', '2026-06-08', '2026-06-11'], marks, '2026-06-12')).toEqual([{ bar: 0, side: 'buy', n: 2 }]);
    // En semanas, las de la semana que se ve entera sí.
    expect(markBars(['2026-06-01', '2026-06-08'], marks, '2026-06-15')).toEqual([{ bar: 0, side: 'buy', n: 2 }, { bar: 1, side: 'buy', n: 1 }]);
  });
});
