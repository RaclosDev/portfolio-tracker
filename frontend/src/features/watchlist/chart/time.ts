/** Tiempo de las velas para la librería del gráfico, con la zona horaria elegida. */
import { type Time, type UTCTimestamp } from 'lightweight-charts';

/**
 * Tiempo de una vela para Lightweight Charts: la fecha de sesión tal cual o, en intradía, segundos desplazados
 * a la hora de la zona elegida (la del equipo si no hay ninguna), porque la librería pinta las marcas en UTC.
 */
export function chartTime(t: string, tz?: string): Time {
  if (t.length === 10) return t as Time;
  const ms = Date.parse(t);
  return (ms / 1000 + tzOffsetMin(ms, tz) * 60) as UTCTimestamp;
}

export const TIMES = new Map<string, Map<string, Time>>();

/**
 * `chartTime` recordado por zona y fecha: con zona horaria cuesta un Intl por vela, y las líneas de los indicadores
 * lo pedían para cada punto en cada precio en directo. Se vacía si crece demasiado (muchos valores e intervalos).
 */
export function timeOf(t: string, tz?: string): Time {
  const key = tz ?? '';
  let m = TIMES.get(key);
  if (!m) TIMES.set(key, (m = new Map()));
  let v = m.get(t);
  if (v === undefined) {
    if (m.size > 200_000) m.clear();
    m.set(t, (v = chartTime(t, tz)));
  }
  return v;
}

export const tzFormats = new Map<string, Intl.DateTimeFormat>();

/** Minutos que la zona `tz` va por delante de UTC en ese instante (con su horario de verano). */
export function tzOffsetMin(ms: number, tz?: string): number {
  if (!tz) return -new Date(ms).getTimezoneOffset();
  let f = tzFormats.get(tz);
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', { timeZone: tz, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric' });
    tzFormats.set(tz, f);
  }
  const p = Object.fromEntries(f.formatToParts(ms).map((x) => [x.type, x.value]));
  const asUtc = Date.UTC(Number(p.year), Number(p.month) - 1, Number(p.day), Number(p.hour) % 24, Number(p.minute));
  return Math.round((asUtc - (ms - (ms % 60_000))) / 60_000);
}
