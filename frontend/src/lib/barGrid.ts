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
const offsets = new Map<string, number>();

/** Lo que va por delante de UTC una zona en ese momento (los cambios de hora caen siempre en una hora en punto UTC). */
function offsetAt(ms: number, tz: string): number {
  if (tz === 'UTC') return 0;
  const hour = Math.floor(ms / HOUR);
  const key = `${tz}|${hour}`;
  const known = offsets.get(key);
  if (known !== undefined) return known;
  let format = formats.get(tz);
  if (!format) {
    format = new Intl.DateTimeFormat('en-US', {
      timeZone: tz, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric',
    });
    formats.set(tz, format);
  }
  const p = Object.fromEntries(format.formatToParts(hour * HOUR).map((x) => [x.type, Number(x.value)]));
  const offset = Date.UTC(p.year!, p.month! - 1, p.day!, p.hour, p.minute) - hour * HOUR;
  if (offsets.size > 5000) offsets.clear();
  offsets.set(key, offset);
  return offset;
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

/** Las velas intradía de cada sesión: en qué minuto del día empieza cada una, en la zona de su bolsa. */
export interface BarGrid { tz: string; everyDay?: boolean; slots: readonly number[] }

/** Velas de `step` minutos desde que abre la bolsa hasta que cierra. */
export function sessionGrid({ tz, open, close, everyDay }: Session, step: number): BarGrid {
  return { tz, everyDay, slots: Array.from({ length: Math.ceil((close - open) / step) }, (_, i) => open + i * step) };
}

/** Días recientes de los que salen las velas de un gráfico con horario ampliado. */
const RECENT = 10;

/**
 * Las velas de cada sesión en un gráfico. Con horario ampliado no hay un horario que valga (fuera de la sesión solo hay
 * vela cuando alguien negocia): cuentan las que ha habido al menos la mitad de los últimos días.
 */
export function chartGrid(symbol: string, step: number, bars: readonly { t: string; s?: string }[]): BarGrid {
  const session = sessionOf(symbol) ?? ALL_DAY;
  if (!bars.some((b) => b.s)) return sessionGrid(session, step);
  const seen = new Map<number, number>();
  const days = new Set<number>();
  // Sin la última, que puede llevar la hora del último precio.
  for (let i = bars.length - 2; i >= 0; i--) {
    const [day, minute] = localTime(Date.parse(bars[i]!.t), session.tz);
    if (!days.has(day) && days.size === RECENT) break;
    days.add(day);
    seen.set(minute, (seen.get(minute) ?? 0) + 1);
  }
  const slots = [...seen].filter(([, n]) => n >= days.size / 2).map(([m]) => m).sort((a, b) => a - b);
  return slots.length ? { tz: session.tz, everyDay: session.everyDay, slots } : sessionGrid(session, step);
}

/** Número de la vela en la que cae un momento. Con la bolsa cerrada, la última que hubo; una fecha sin hora, la primera de ese día. */
export function barAt({ tz, everyDay, slots }: BarGrid, t: string): number {
  const [day, minute] = t.length === 10 ? [Date.parse(t) / DAY, slots[0]!] : localTime(Date.parse(t), tz);
  const [count, closed] = sessionCount(day, everyDay);
  if (closed) return count * slots.length - 1;
  let i = slots.length - 1;
  while (i >= 0 && slots[i]! > minute) i--;
  return count * slots.length + i;
}

/** Fecha y hora UTC (YYYY-MM-DDTHH:MMZ) en que empieza una vela: al revés que `barAt`. */
export function barStart({ tz, everyDay, slots }: BarGrid, bar: number): string {
  const count = Math.floor(bar / slots.length);
  const local = sessionDay(count, everyDay) * DAY + slots[bar - count * slots.length]! * 60_000;
  const guess = local - offsetAt(local, tz);
  return `${new Date(local - offsetAt(guess, tz)).toISOString().slice(0, 16)}Z`;
}
