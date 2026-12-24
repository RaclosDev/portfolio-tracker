import { INTRADAY_MINUTES, type Settings } from '@/shared';
import { ALL_DAY, barAt, barStart, localTime, sessionCount, sessionDay, sessionGrid } from '../../lib/barGrid.ts';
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

/** Posición de cada fecha en el tiempo de una línea (ver `trendValueAt`). */
function clock(symbol: string, { t1, t2, step, ext }: Pick<TrendLine, 't1' | 't2' | 'step' | 'ext'>): (t: string) => number {
  const session = sessionOf(symbol) ?? ALL_DAY;
  const { tz, open, close, everyDay } = session;
  const daily = t1.length === 10 && t2.length === 10;
  if (step && !daily) {
    // Antes de abrir y en fin de semana, la última vela es la de la sesión anterior. Con horario ampliado, entre una
    // sesión y la siguiente pasan además las `ext` de fuera; ahí la línea espera: el precio que se mira es el de la sesión.
    const grid = sessionGrid(session, step);
    return (t) => { const bar = barAt(grid, t); return bar + (ext ?? 0) * Math.floor(bar / grid.slots.length); };
  }
  return (t) => {
    const [day, minute] = t.length === 10 ? [Date.parse(t) / 86_400_000, open] : localTime(Date.parse(t), tz);
    const [count, closed] = sessionCount(day, everyDay);
    // Hasta que abre la siguiente sesión, la última vela es la de la anterior.
    if (daily) return closed || minute < open ? count - 1 : count;
    const length = close - open;
    return (count * length + (closed ? 0 : Math.min(Math.max(minute - open, 0), length))) / 60;
  };
}

/** Precio de la línea en `f` (0 en el primer punto, 1 en el segundo): recta en precio o, con escala logarítmica, en su logaritmo. */
const priceAt = (p1: number, p2: number, f: number, log?: boolean | null) =>
  (log && p1 > 0 && p2 > 0 ? p1 * (p2 / p1) ** f : p1 + (p2 - p1) * f);

/**
 * Valor de una línea de tendencia en un momento, como la calcula el servidor (`TrendTime.java`) y la pinta el gráfico: el
 * tiempo corre por velas. En diario, un día por sesión; en intradía, solo las horas de sesión de su bolsa (y, con horario
 * ampliado, las velas que hubo fuera de ella); las criptomonedas, también el fin de semana. Lo único que no sabe son los
 * festivos.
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

/** Sesiones recientes con las que se cuentan las velas de fuera de horario. */
const RECENT = 10;

/** La fuente añade detrás una vela con la hora del último precio, que desaparece al llegar la siguiente. */
const looseEnd = (bars: LineChart['bars'], step: number) =>
  bars.length > 1 && bars.at(-1)!.s === bars.at(-2)!.s && Date.parse(bars.at(-1)!.t) - Date.parse(bars.at(-2)!.t) < step * 60_000;

/**
 * Con horario ampliado, cuántas velas de fuera pasan entre una sesión y la siguiente. Se cuentan en el gráfico y no con
 * un horario: fuera de la sesión solo hay vela cuando alguien negocia, así que cada valor tiene las suyas.
 */
function outsideBars(symbol: string, bars: LineChart['bars'], step: number): number | undefined {
  if (!bars.some((x) => x.s)) return undefined;
  const { tz, open, close } = sessionOf(symbol) ?? ALL_DAY;
  /** La primera vela de cada sesión, de la más nueva a la más vieja. */
  const starts: number[] = [];
  let day = -1;
  // Hacia atrás: con toda la historia son decenas de miles de velas y solo hacen falta las últimas sesiones.
  for (let i = bars.length - (looseEnd(bars, step) ? 2 : 1); i >= 0; i--) {
    const x = bars[i]!;
    if (x.s) continue;
    const [d, minute] = localTime(Date.parse(x.t), tz);
    if (minute < open || minute >= close) continue;
    if (d !== day && starts.length > RECENT) break;
    if (d !== day) starts.push(i);
    else starts[starts.length - 1] = i;
    day = d;
  }
  const perDay = starts.length < 2 ? 0 : (starts[0]! - starts.at(-1)!) / (starts.length - 1);
  return Math.min(1440, Math.max(0, Math.round(perDay) - Math.ceil((close - open) / step)));
}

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
    const count = clock(symbol, { t1: '1970-01-01', t2: '1970-01-01' })(when);
    const day = iso(sessionDay(count, everyDay));
    // Sesiones de cada vela: en semanas y meses, el aviso avanza un poco cada día y no de golpe.
    const each = chart.n * { D: 1, W: everyDay ? 7 : 5, M: (everyDay ? 365.25 : 261) / 12 }[chart.step as 'D' | 'W' | 'M'];
    const l = chart.at(day);
    return { t1: iso(sessionDay(count - 1, everyDay)), p1: on(l - 1 / each), t2: day, p2: on(l), ...scale };
  }
  const ext = outsideBars(symbol, chart.bars, step);
  const grid = sessionGrid(session, step);
  const bar = barAt(grid, when);
  const time = { t1: barStart(grid, bar - 1), t2: barStart(grid, bar), step, ...(ext == null ? {} : { ext }) };
  const position = clock(symbol, time);
  // La vela del precio en el gráfico: la del último minuto de sesión (con la bolsa cerrada, o si del precio solo se sabe
  // el día, el último antes del cierre).
  const minutes = sessionGrid(session, 1);
  const minute = barAt(minutes, when);
  const perDay = minutes.slots.length;
  const moment = chart.at(barStart(minutes, when.length === 10 ? (Math.floor(minute / perDay) + 1) * perDay - 1 : minute));
  const l = moment >= chart.bars.length - 1 && looseEnd(chart.bars, step) ? moment - 1 : moment;
  return { ...time, p1: on(l - position(time.t2) + position(time.t1)), p2: on(l), ...scale };
}
