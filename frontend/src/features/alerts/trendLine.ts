import type { Settings } from '@/shared';
import { sessionOf, type Session } from '../../lib/marketHours.ts';

export type TrendLine = NonNullable<Settings['priceAlerts'][number]['line']>;

// Divisas, futuros y bolsas sin horario conocido: el día entero, de lunes a viernes.
const ALL_DAY: Session = { tz: 'UTC', open: 0, close: 1440 };

const DAY = 86_400_000;

const formats = new Map<string, Intl.DateTimeFormat>();

/** Día (desde 1970) y minuto del día de un instante en una zona. */
function localTime(ms: number, tz: string): [number, number] {
  let format = formats.get(tz);
  if (!format) {
    format = new Intl.DateTimeFormat('en-US', {
      timeZone: tz, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric',
    });
    formats.set(tz, format);
  }
  const p = Object.fromEntries(format.formatToParts(ms).map((x) => [x.type, Number(x.value)]));
  return [Date.UTC(p.year!, p.month! - 1, p.day!) / DAY, p.hour! * 60 + p.minute!];
}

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
  const { tz, open, close, everyDay } = sessionOf(symbol) ?? ALL_DAY;
  const daily = t1.length === 10 && t2.length === 10;
  const position = (day: number, minute: number) => {
    // El 1-1-1970 fue jueves: se cuenta desde el lunes anterior (día −3).
    const fromMonday = day + 3;
    const dow = ((fromMonday % 7) + 7) % 7;
    const days = everyDay ? day : Math.floor(fromMonday / 7) * 5 + Math.min(dow, 5);
    const closed = !everyDay && dow >= 5;
    // Hasta que abre la siguiente sesión, la última vela es la de la anterior.
    if (daily) return closed || minute < open ? days - 1 : days;
    const length = close - open;
    if (!step) return (days * length + (closed ? 0 : Math.min(Math.max(minute - open, 0), length))) / 60;
    // Antes de abrir y en fin de semana, la última vela es la de la sesión anterior. Con horario ampliado, entre una
    // sesión y la siguiente pasan además las `ext` de fuera; ahí la línea espera: el precio que se mira es el de la sesión.
    const bars = Math.ceil(length / step);
    const outside = ext ?? 0;
    return days * (bars + outside) + (closed || minute < open ? -1 - outside : Math.min(Math.floor((minute - open) / step), bars - 1));
  };
  // Una fecha sin hora es, en intradía, la primera vela de ese día.
  return (t) => (t.length === 10 ? position(Date.parse(`${t}T00:00:00Z`) / DAY, open) : position(...localTime(Date.parse(t), tz)));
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

/** El gráfico donde está dibujada la línea: sus velas y en qué posición cae cada fecha. */
export interface LineChart {
  bars: readonly { t: string; s?: string }[];
  at: (t: string) => number;
  /** Con escala logarítmica. */
  log?: boolean;
}

/** Sesiones recientes con las que se cuentan las velas de fuera de horario. */
const RECENT = 10;

/**
 * La línea dibujada con horario ampliado: dos velas de sesión sobre ella y cuántas de fuera (`ext`) pasan entre una
 * sesión y la siguiente. Se cuentan en el gráfico y no con un horario: fuera de la sesión solo hay vela cuando alguien
 * negocia, así que cada valor tiene las suyas. null si no hay velas de fuera o no llegan para contarlas.
 */
function extendedLine([a, b]: { t: string; p: number }[], step: number, symbol: string, { bars, at, log }: LineChart): TrendLine | null {
  if (!bars.some((x) => x.s)) return null;
  const { tz, open, close } = sessionOf(symbol) ?? ALL_DAY;
  const [la, lb] = [at(a!.t), at(b!.t)];
  if (la === lb) return { t1: a!.t, p1: a!.p, t2: a!.t, p2: b!.p, step };
  const session: number[] = [];
  const starts: number[] = [];
  let day = -1;
  // Hacia atrás: con toda la historia son decenas de miles de velas y solo hacen falta las últimas sesiones.
  for (let i = bars.length - 1; i >= 0; i--) {
    const x = bars[i]!;
    if (x.s) continue;
    const [d, minute] = localTime(Date.parse(x.t), tz);
    // La fuente añade detrás una vela con la hora del último precio: esa no cuenta.
    const loose = i > 0 && i === bars.length - 1 && Date.parse(x.t) - Date.parse(bars[i - 1]!.t) < step * 60_000;
    if (loose || minute < open || minute >= close) continue;
    if (d !== day && starts.length > RECENT) break;
    // La primera de cada sesión: la última que se ve de ella yendo hacia atrás.
    if (d !== day) starts.push(i);
    else starts[starts.length - 1] = i;
    day = d;
    session.push(i);
  }
  if (starts.length < 2) return null;
  const perDay = (starts[0]! - starts.at(-1)!) / (starts.length - 1);
  const ext = Math.min(1440, Math.max(0, Math.round(perDay) - Math.ceil((close - open) / step)));
  // La última vela de sesión y otra anterior, sobre la línea dibujada.
  const z = session[0]!;
  const t2 = bars[z]!.t;
  const on = (i: number) => priceAt(a!.p, b!.p, (i - la) / (lb - la), log);
  const position = clock(symbol, { t1: t2, t2, step, ext });
  const y = session.find((i) => position(bars[i]!.t) < position(t2));
  if (y == null) return null;
  const t1 = bars[y]!.t;
  return { t1, p1: on(z - position(t2) + position(t1)), t2, p2: on(z), step, ext };
}

/**
 * La línea del aviso a partir del dibujo. `step`: minutos de la vela del gráfico intradía, o null si es de días o más:
 * ahí un punto dibujado en intradía cae en la vela de su día.
 */
export function alertLine(points: { t: string; p: number }[], step: number | null, symbol: string, chart?: LineChart): TrendLine {
  const extended = step && chart ? extendedLine(points, step, symbol, chart) : null;
  const log = chart?.log ? { log: true } : {};
  if (extended) return { ...extended, ...log };
  const [a, b] = points;
  const [d1, d2] = [a!.t.slice(0, 10), b!.t.slice(0, 10)];
  const daily = (a!.t.length === 10 && b!.t.length === 10) || (step == null && d1 !== d2);
  return daily ? { t1: d1, p1: a!.p, t2: d2, p2: b!.p, ...log } : { t1: a!.t, p1: a!.p, t2: b!.t, p2: b!.p, ...(step ? { step } : {}), ...log };
}
