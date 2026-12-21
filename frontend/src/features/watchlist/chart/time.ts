/** Tiempo de las velas para la librería del gráfico, con la zona horaria elegida. */
import { type Time, type UTCTimestamp } from 'lightweight-charts';

const MIN = 60_000;
const DAY = 86_400_000;

/** Desfase de la zona al empezar cada día UTC, por zona: casi ningún día lo cambia y pedirlo cuesta un Intl. */
const dayOffsets = new Map<string, Map<number, number>>();
function dayOffset(day: number, tz?: string): number {
  const key = tz ?? '';
  let m = dayOffsets.get(key);
  if (!m) dayOffsets.set(key, (m = new Map()));
  let v = m.get(day);
  if (v === undefined) m.set(day, (v = tzOffsetMin(day * DAY, tz)));
  return v;
}

/** Hora verdadera («02:00») de las velas de la hora repetida, por el tiempo que se le da a la librería. */
const REPEATED = new Map<number, string>();

/**
 * Tiempo de una vela para Lightweight Charts: la fecha de sesión tal cual o, en intradía, segundos desplazados
 * a la hora de la zona elegida (la del equipo si no hay ninguna), porque la librería pinta las marcas en UTC.
 *
 * La noche de octubre en que se atrasa el reloj, de 2 a 3 pasa dos veces, y la librería no admite dos velas con la
 * misma hora (el gráfico salía en blanco). Las de la segunda vez se aprietan en el último minuto de la primera: van
 * detrás de ella y delante de las 3:00, y `repeatedHour` les pone su hora en los ejes. Las posiciones del gráfico
 * son por vela, no por tiempo, así que se ven con la misma separación que las demás.
 */
export function chartTime(t: string, tz?: string): Time {
  if (t.length === 10) return t as Time;
  const ms = Date.parse(t);
  const day = Math.floor(ms / DAY);
  const usual = dayOffset(day, tz);
  if (usual === dayOffset(day + 1, tz) && usual === dayOffset(day - 1, tz)) return (ms / 1000 + usual * 60) as UTCTimestamp;
  const now = tzOffsetMin(ms, tz);
  // Minutos que se ha atrasado el reloj en las dos últimas horas: 60 (30 en Lord Howe), o nada.
  const fold = tzOffsetMin(ms - 120 * MIN, tz) - now;
  const fake = ms / 1000 + now * 60;
  if (fold <= 0 || tzOffsetMin(ms - fold * MIN, tz) === now) return fake as UTCTimestamp;
  let since = 0;
  while (since < fold && tzOffsetMin(ms - (since + 1) * MIN, tz) === now) since++;
  // `since`: minutos desde el cambio. Las 3:00 son `fold - since` minutos después de la hora repetida.
  const squeezed = fake + (fold - since) * 60 - 60 + (60 * (since + 0.5)) / fold;
  REPEATED.set(squeezed, new Date(fake * 1000).toISOString().slice(11, 16));
  return squeezed as UTCTimestamp;
}

/** Hora que hay que escribir en el eje para una vela de la hora repetida; `null` en las demás (la escribe la librería). */
export const repeatedHour = (time: Time): string | null => (typeof time === 'number' ? REPEATED.get(time) ?? null : null);

/** Fecha de la cruz en el eje («24 nov '26   15:30»), como la escribe la librería, con la hora buena en la repetida. */
export function crosshairTime(time: Time): string {
  const d = typeof time === 'number' ? new Date(time * 1000) : new Date(`${String(time)}T00:00:00Z`);
  const month = d.toLocaleString('es-ES', { month: 'short', timeZone: 'UTC' });
  const date = `${String(d.getUTCDate()).padStart(2, '0')} ${month} '${String(d.getUTCFullYear() % 100).padStart(2, '0')}`;
  return typeof time === 'number' ? `${date}   ${repeatedHour(time) ?? d.toISOString().slice(11, 16)}` : date;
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
