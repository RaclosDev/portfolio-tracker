import { sessionOf, type Session } from './marketHours.ts';

/*
 * Las velas de un valor contadas por sesiones y no por reloj: la misma cuenta para lo que pinta el gráfico fuera de sus
 * velas (`chartDrawing.ts`) y para el aviso de una línea (`trendLine.ts`, y `TrendTime.java` en el servidor).
 */

// Divisas, futuros y bolsas sin horario conocido: el día entero, de lunes a viernes.
export const ALL_DAY: Session = { tz: 'UTC', open: 0, close: 1440 };

const DAY = 86_400_000;
const HOUR = 3_600_000;

const formats = new Map<string, Intl.DateTimeFormat>();
/** Por zona, lo que se adelanta a UTC cada día; null, el día en que cambia la hora. */
const offsets = new Map<string, Map<number, number | null>>();

/** Lo que se adelanta a UTC una zona al empezar una hora. */
function offsetOf(hourStart: number, tz: string): number {
  let format = formats.get(tz);
  if (!format) {
    format = new Intl.DateTimeFormat('en-US', {
      timeZone: tz, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric',
    });
    formats.set(tz, format);
  }
  const p = Object.fromEntries(format.formatToParts(hourStart).map((x) => [x.type, Number(x.value)]));
  return Date.UTC(p.year!, p.month! - 1, p.day!, p.hour, p.minute) - hourStart;
}

/**
 * Lo que va por delante de UTC una zona en ese momento (los cambios de hora caen siempre en una hora en punto UTC). Se
 * guarda por día: por hora no cabía toda la historia y se volvía a calcular entera con cada precio.
 */
function offsetAt(ms: number, tz: string): number {
  if (tz === 'UTC') return 0;
  let days = offsets.get(tz);
  if (!days) offsets.set(tz, (days = new Map()));
  const day = Math.floor(ms / DAY);
  let known = days.get(day);
  if (known === undefined) {
    const start = offsetOf(day * DAY, tz);
    known = start === offsetOf((day + 1) * DAY, tz) ? start : null;
    days.set(day, known);
  }
  return known ?? offsetOf(Math.floor(ms / HOUR) * HOUR, tz);
}

/** Día (desde 1970) y minuto del día de un instante en una zona. */
export function localTime(ms: number, tz: string): [number, number] {
  const local = ms + offsetAt(ms, tz);
  const day = Math.floor(local / DAY);
  return [day, Math.floor((local - day * DAY) / 60_000)];
}

/** Sesiones hasta un día (sin festivos) y si ese día no la hay. */
export function sessionCount(day: number, everyDay?: boolean): [number, boolean] {
  if (everyDay) return [day, false];
  // El 1-1-1970 fue jueves: se cuenta desde el lunes anterior (día −3).
  const week = Math.floor((day + 3) / 7);
  const dow = day + 3 - week * 7;
  return [week * 5 + Math.min(dow, 5), dow >= 5];
}

/** El día de una sesión: al revés que `sessionCount`. */
export function sessionDay(count: number, everyDay?: boolean): number {
  if (everyDay) return count;
  const week = Math.floor(count / 5);
  return week * 7 + (count - week * 5) - 3;
}

/**
 * Las velas intradía de cada sesión: en qué minuto del día empieza cada una, en la zona de su bolsa. `cut`: minuto del
 * viernes en que se para la semana; lo que quede de esa sesión son las velas del domingo por la noche.
 */
export interface BarGrid { tz: string; everyDay?: boolean; cut?: number; slots: readonly number[] }

/** Zona de las bolsas de las que no se sabe el horario: para contar sus velas basta con ella. */
const ZONES: [RegExp, string][] = [
  [/\.(KS|KQ)$|^\^K(S11|Q11|S200)$/, 'Asia/Seoul'],
  [/\.TWO?$|^\^TWII$/, 'Asia/Taipei'],
  [/\.(SS|SZ)$/, 'Asia/Shanghai'],
  [/\.SI$|^\^STI$/, 'Asia/Singapore'],
  [/\.JK$|^\^JKSE$/, 'Asia/Jakarta'],
  [/\.BK$/, 'Asia/Bangkok'],
  [/\.SA$|^\^BVSP$/, 'America/Sao_Paulo'],
  [/\.MX$|^\^MXX$/, 'America/Mexico_City'],
  [/\.(V|CN|NE)$/, 'America/Toronto'],
  [/\.PR$/, 'Europe/Prague'],
  [/\.BD$/, 'Europe/Budapest'],
  [/\.AT$/, 'Europe/Athens'],
  [/\.IS$/, 'Europe/Istanbul'],
  [/\.JO$/, 'Africa/Johannesburg'],
];
const NEW_YORK = 'America/New_York';

/** Dónde se cuentan las velas de un valor. Divisas y futuros van de domingo a viernes con el reloj de Nueva York. */
function weekOf(symbol: string): Session & { cut?: number } {
  const session = sessionOf(symbol);
  // La sesión nocturna de Estados Unidos acaba el viernes a las 20:00.
  if (session) return session.tz === NEW_YORK ? { ...session, cut: 1200 } : session;
  const zone = ZONES.find(([re]) => re.test(symbol))?.[1];
  return zone ? { tz: zone, open: 0, close: 1440 } : { tz: NEW_YORK, open: 0, close: 1440, cut: 1020 };
}

/** Velas de `step` minutos desde que abre la bolsa hasta que cierra. */
export function sessionGrid({ tz, open, close, everyDay, cut }: Session & { cut?: number }, step: number): BarGrid {
  return { tz, everyDay, cut, slots: Array.from({ length: Math.ceil((close - open) / step) }, (_, i) => open + i * step) };
}

/** Sesiones de las que salen las velas de un gráfico, y las que hacen falta para no ir al horario. */
const RECENT = 20;
const ENOUGH = 2;

/**
 * Recién salido a bolsa: el horario de su bolsa y las velas de fuera de él que ya ha tenido (horario ampliado). De una
 * bolsa sin horario conocido, las de su primera sesión entera, en vez de las del día entero.
 */
function fewSessions(symbol: string, week: Session & { cut?: number }, step: number, bars: readonly { t: string }[]): BarGrid {
  const hours = sessionGrid(week, step);
  if (step >= 1440 || !bars.length) return hours;
  const times = bars.map((b) => Date.parse(b.t));
  // La fuente añade detrás una vela con la hora del último precio, que no es de ninguna.
  if (times.length > 1 && times.at(-1)! - times.at(-2)! < step * 60_000) times.pop();
  const at = times.map((t) => localTime(t, week.tz));
  const known = !!sessionOf(symbol);
  const today = at.at(-1)![0];
  if (!known && at.every(([day]) => day === today)) return hours;
  const seen = [...new Set(at.filter(([day]) => known || day !== today).map(([, m]) => m))];
  const missing = known ? hours.slots.filter((h) => !seen.some((m) => m >= week.open && Math.abs(m - h) < step)) : [];
  return { ...hours, slots: [...seen, ...missing].sort((a, b) => a - b) };
}

/**
 * Las velas de cada sesión en un gráfico: las que el valor ha tenido en las últimas, sin contar la que está a medias.
 * Cuántas, las de una sesión corriente (la media sin los días más cortos ni los más largos: no la mueve una media
 * jornada); a qué hora, las que más se repiten. Así, un valor que unos días tiene dos velas y otros nueve avanza al paso que lleva de verdad, y
 * ese paso solo cambia de una sesión a otra si cambia el valor. Sin sesiones bastantes, `fewSessions`.
 */
export function chartGrid(symbol: string, step: number, bars: readonly { t: string }[]): BarGrid {
  const week = weekOf(symbol);
  const { tz, everyDay, cut } = week;
  const seen = new Map<number, number>();
  const perSession = new Map<number, number>();
  let current: number | undefined;
  // Un gráfico de días no tiene horas que contar.
  for (let i = step < 1440 ? bars.length - 1 : -1; i >= 0; i--) {
    const [day, minute] = localTime(Date.parse(bars[i]!.t), tz);
    const [count, closed] = sessionCount(day, everyDay);
    const session = closed ? count - 1 : count;
    current ??= session;
    if (session === current) continue;
    if (!perSession.has(session) && perSession.size === RECENT) break;
    perSession.set(session, (perSession.get(session) ?? 0) + 1);
    seen.set(minute, (seen.get(minute) ?? 0) + 1);
  }
  if (perSession.size < ENOUGH) return fewSessions(symbol, week, step, bars);
  const sizes = [...perSession.values()].sort((a, b) => a - b);
  // La mitad del medio: con unas pocas sesiones, solo la del centro.
  const trim = sizes.length < 8 ? (sizes.length - 1) >> 1 : sizes.length >> 2;
  const usual = sizes.slice(trim, sizes.length - trim);
  const size = Math.round(usual.reduce((a, n) => a + n, 0) / usual.length);
  const slots = [...seen].sort(([a, n], [b, m]) => m - n || a - b).slice(0, size).map(([m]) => m).sort((a, b) => a - b);
  return { tz, everyDay, cut, slots };
}

/** La última vela que ha empezado en un minuto del día; −1, ninguna. */
function slotAt(slots: readonly number[], minute: number): number {
  let i = slots.length - 1;
  while (i >= 0 && slots[i]! > minute) i--;
  return i;
}

/** Número de la vela en la que cae un momento. Con la bolsa cerrada, la última que hubo; una fecha sin hora, la primera de ese día. */
export function barAt({ tz, everyDay, cut, slots }: BarGrid, t: string): number {
  const [day, minute] = t.length === 10 ? [Date.parse(t) / DAY, slots[0]!] : localTime(Date.parse(t), tz);
  const [count, closed] = sessionCount(day, everyDay);
  if (!closed) return count * slots.length + slotAt(slots, minute);
  if (cut == null) return count * slots.length - 1;
  // El domingo por la noche sigue la sesión del viernes; hasta entonces, la última vela es la del viernes.
  const sunday = sessionCount(day + 1)[1] === false;
  return (count - 1) * slots.length + slotAt(slots, sunday ? Math.max(minute, cut) : cut);
}

/** Fecha y hora UTC (YYYY-MM-DDTHH:MMZ) en que empieza una vela: al revés que `barAt`. */
export function barStart({ tz, everyDay, cut, slots }: BarGrid, bar: number): string {
  const count = Math.floor(bar / slots.length);
  const minute = slots[bar - count * slots.length]!;
  const friday = !everyDay && count - Math.floor(count / 5) * 5 === 4;
  const local = (sessionDay(count, everyDay) + (friday && cut != null && minute >= cut ? 2 : 0)) * DAY + minute * 60_000;
  const guess = local - offsetAt(local, tz);
  return `${new Date(local - offsetAt(guess, tz)).toISOString().slice(0, 16)}Z`;
}
