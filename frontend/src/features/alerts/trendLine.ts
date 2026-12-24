import { INTRADAY_MINUTES, type Settings } from '@/shared';
import { ALL_DAY, barAt, barStart, chartGrid, localTime, sessionCount, sessionDay, sessionGrid, type BarGrid } from '../../lib/barGrid.ts';
import { sessionOf } from '../../lib/marketHours.ts';
import type { Step } from '../watchlist/chartDrawing.ts';

export type TrendLine = NonNullable<Settings['priceAlerts'][number]['line']>;

const iso = (day: number) => new Date(day * 86_400_000).toISOString().slice(0, 10);

/** De cuándo es un precio, como lo dice su cotización. */
export interface PriceMoment { priceTime?: string | null; asOf?: string | null }

/**
 * Momento en el que se mira la línea: el del precio (sin precio nuevo no avanza); si la fuente solo da el día, su sesión
 * (una fecha sin hora); si no da nada, ahora. La misma regla que `AlertRules.lineAt` en el servidor.
 */
export function priceMoment(q: PriceMoment | null | undefined, now = Date.now()): string {
  if (q?.priceTime && Number.isFinite(Date.parse(q.priceTime))) return q.priceTime;
  const day = q?.asOf?.slice(0, 10) ?? '';
  return /^\d{4}-\d{2}-\d{2}$/.test(day) && Number.isFinite(Date.parse(day)) ? day : new Date(now).toISOString();
}

type LineTime = Pick<TrendLine, 't1' | 't2' | 'step' | 'ext' | 'grid' | 'every'>;

/** Las velas de cada sesión como van en el aviso: por tramos seguidos, el minuto en que empieza cada uno y cuántas son. */
function packSlots(slots: readonly number[], step: number): number[] {
  const out: number[] = [];
  slots.forEach((m, i) => {
    if (i && m - slots[i - 1]! === step) out[out.length - 1]!++;
    else out.push(m, 1);
  });
  return out;
}
const unpackSlots = (runs: readonly number[], step: number) =>
  runs.flatMap((m, i) => (i % 2 ? [] : Array.from({ length: runs[i + 1]! }, (_, k) => m + k * step)));

/** Posición de cada fecha en las velas de un gráfico. Con `inSession` (horario ampliado) la línea espera fuera de la sesión: el precio que se mira es el de ella. */
function gridClock(symbol: string, grid: BarGrid, inSession: boolean): (t: string) => number {
  const { open, close } = sessionOf(symbol) ?? ALL_DAY;
  const n = grid.slots.length;
  const before = grid.slots.filter((m) => m < open).length;
  const last = grid.slots.filter((m) => m < close).length - 1;
  const [first, end] = inSession && last >= before ? [before, last] : [0, n - 1];
  return (t) => {
    const bar = barAt(grid, t) + (t.length === 10 ? first : 0);
    const i = bar - Math.floor(bar / n) * n;
    return i < first ? bar - i - n + end : i > end ? bar - i + end : bar;
  };
}

/** Posición de cada fecha en el tiempo de una línea (ver `trendValueAt`). */
function clock(symbol: string, { t1, t2, step, ext, grid, every }: LineTime): (t: string) => number {
  const session = sessionOf(symbol) ?? ALL_DAY;
  const { tz, open, close, everyDay } = session;
  const daily = t1.length === 10 && t2.length === 10;
  if (step && !daily && grid) {
    const cut = sessionOf(symbol) || grid.tz !== 'America/New_York' ? undefined : 1020;
    return gridClock(symbol, { tz: grid.tz, everyDay, cut, slots: unpackSlots(grid.slots, step) }, ext != null);
  }
  if (step && !daily) {
    // Los avisos sin las velas de su gráfico: las del horario. Antes de abrir y en fin de semana, la última vela es la
    // de la sesión anterior; con horario ampliado, entre una sesión y la siguiente pasan además las `ext` de fuera.
    const hours = sessionGrid(session, step);
    return (t) => { const bar = barAt(hours, t); return bar + (ext ?? 0) * Math.floor(bar / hours.slots.length); };
  }
  const count = (t: string) => {
    const [day, minute] = t.length === 10 ? [Date.parse(t) / 86_400_000, open] : localTime(Date.parse(t), tz);
    const [days, closed] = sessionCount(day, everyDay);
    // Hasta que abre la siguiente sesión, la última vela es la de la anterior.
    if (daily) return closed || minute < open ? days - 1 : days;
    const length = close - open;
    return (days * length + (closed ? 0 : Math.min(Math.max(minute - open, 0), length))) / 60;
  };
  if (!daily || !every) return count;
  // En velas de varias sesiones, la línea avanza al empezar cada una.
  const start = count(t2);
  return (t) => Math.floor((count(t) - start) / every) * every;
}

/** Precio de la línea en `f` (0 en el primer punto, 1 en el segundo): recta en precio o, con escala logarítmica, en su logaritmo. */
const priceAt = (p1: number, p2: number, f: number, log?: boolean | null) =>
  (log && p1 > 0 && p2 > 0 ? p1 * (p2 / p1) ** f : p1 + (p2 - p1) * f);

/**
 * Valor de una línea de tendencia en un momento, como la calcula el servidor (`TrendTime.java`) y la pinta el gráfico: el
 * tiempo corre por velas. En diario, un día por sesión; en intradía, las velas que el valor tiene en cada una (`grid`) o,
 * sin ellas, las de su horario; las criptomonedas, también el fin de semana. Lo único que no sabe son los festivos.
 */
export function trendValueAt(symbol: string, line: TrendLine, when: string): number | null {
  const at = clock(symbol, line);
  const a = at(line.t1);
  const b = at(line.t2);
  if (a === b) return null;
  return priceAt(line.p1, line.p2, (at(when) - a) / (b - a), line.log);
}

/** El gráfico donde está dibujada la línea: sus velas, en qué posición pinta cada fecha y cómo son. */
export interface LineChart {
  bars: readonly { t: string; s?: string }[];
  at: (t: string) => number;
  /** Con escala logarítmica. */
  log?: boolean;
  step: Step;
  /** Velas juntadas en cada una («2 h», «25D»). */
  n: number;
}

/** La fuente añade detrás una vela con la hora del último precio, que desaparece al llegar la siguiente. */
const looseEnd = (bars: LineChart['bars'], step: number) =>
  bars.length > 1 && bars.at(-1)!.s === bars.at(-2)!.s && Date.parse(bars.at(-1)!.t) - Date.parse(bars.at(-2)!.t) < step * 60_000;

/**
 * La línea del aviso: lo que pinta el gráfico en la vela del precio (`when`, ver `priceMoment`) y en la anterior. Las
 * fechas de los puntos solo las lee el gráfico (`chart.at`); aquí no se cuentan de otra manera, que es como el aviso
 * acababa en otro precio que el dibujo.
 */
export function alertLine([a, b]: { t: string; p: number }[], symbol: string, chart: LineChart, when: string): TrendLine {
  const [la, lb] = [chart.at(a!.t), chart.at(b!.t)];
  /** Minutos de cada vela, o null si es de un día o más. */
  const step = chart.step === 'D' || chart.step === 'W' || chart.step === 'M' ? null : INTRADAY_MINUTES[chart.step] * chart.n;
  // En la misma vela, el gráfico la pinta vertical: no tiene valor.
  if (la === lb) return { t1: a!.t, p1: a!.p, t2: a!.t, p2: b!.p, ...(step ? { step } : {}) };
  const log = !!chart.log && a!.p > 0 && b!.p > 0;
  const on = (l: number) => priceAt(a!.p, b!.p, (l - la) / (lb - la), log);
  const session = sessionOf(symbol) ?? ALL_DAY;
  const scale = log ? { log: true } : {};
  if (step == null) {
    const { everyDay } = session;
    const now = clock(symbol, { t1: '1970-01-01', t2: '1970-01-01' })(when);
    const l = chart.at(iso(sessionDay(now, everyDay)));
    const week = everyDay ? 7 : 5;
    // Sesiones de cada vela. Los meses no tienen todos las mismas: ahí el aviso avanza un poco cada día y no de golpe.
    const each = chart.n * { D: 1, W: week, M: (everyDay ? 365.25 : 261) / 12 }[chart.step as 'D' | 'W' | 'M'];
    if (each === 1 || chart.step === 'M' || !chart.bars.length) {
      return { t1: iso(sessionDay(now - 1, everyDay)), p1: on(l - 1 / each), t2: iso(sessionDay(now, everyDay)), p2: on(l), ...scale };
    }
    // Dónde empieza la vela del precio, contando desde la última del gráfico (las semanas, en lunes).
    let [from] = sessionCount(Date.parse(chart.bars.at(-1)!.t) / 86_400_000, everyDay);
    if (chart.step === 'W') from -= (from + (everyDay ? 3 : 0)) % week;
    const start = from + Math.floor((now - from) / each) * each;
    return { t1: iso(sessionDay(start - each, everyDay)), p1: on(l - 1), t2: iso(sessionDay(start, everyDay)), p2: on(l), every: each, ...scale };
  }
  const grid = chartGrid(symbol, step, chart.bars);
  const { slots } = grid;
  const hours = sessionGrid(session, step);
  const extended = chart.bars.some((x) => x.s);
  const position = gridClock(symbol, grid, extended);
  const bar = position(when);
  const time = {
    t1: barStart(grid, bar - 1), t2: barStart(grid, bar), step,
    ...(extended ? { ext: Math.max(0, slots.length - hours.slots.length) } : {}),
    // Con las velas del horario no hace falta decirlas.
    ...(extended || grid.tz !== hours.tz || slots.join() !== hours.slots.join() ? { grid: { tz: grid.tz, slots: packSlots(slots, step) } } : {}),
  };
  // La vela del precio en el gráfico; si del precio solo se sabe el día, la última de su sesión.
  let moment: number;
  if (extended) {
    // El último minuto de sesión: detrás van las velas de fuera, que no son de este precio.
    const minutes = sessionGrid(session, 1);
    const minute = barAt(minutes, when);
    const perDay = minutes.slots.length;
    moment = chart.at(barStart(minutes, when.length === 10 ? (Math.floor(minute / perDay) + 1) * perDay - 1 : minute));
  } else {
    moment = chart.at(when.length === 10 ? barStart(grid, bar + slots.length - 1) : `${new Date(when).toISOString().slice(0, 16)}Z`);
  }
  const l = moment >= chart.bars.length - 1 && looseEnd(chart.bars, step) ? moment - 1 : moment;
  return { ...time, p1: on(l - bar + position(time.t1)), p2: on(l), ...scale };
}
