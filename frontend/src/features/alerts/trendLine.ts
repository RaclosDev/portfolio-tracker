import type { Settings } from '@/shared';

export type TrendLine = NonNullable<Settings['priceAlerts'][number]['line']>;

interface Session { tz: string; open: number; close: number; everyDay?: boolean }

/** Horario por el sufijo del símbolo de Yahoo (minutos del día en la zona de la bolsa); sin sufijo, Estados Unidos. */
const HOURS: [RegExp, string, number, number][] = [
  [/\.MC$|^\^IBEX$/, 'Europe/Madrid', 540, 1050],
  [/\.(DE|F)$|^\^(GDAXI|STOXX50E)$/, 'Europe/Berlin', 540, 1050],
  [/\.PA$|^\^FCHI$/, 'Europe/Paris', 540, 1050],
  [/\.AS$/, 'Europe/Amsterdam', 540, 1050],
  [/\.MI$/, 'Europe/Rome', 540, 1050],
  [/\.BR$/, 'Europe/Brussels', 540, 1050],
  [/\.LS$/, 'Europe/Lisbon', 480, 990],
  [/\.L$|^\^FTSE$/, 'Europe/London', 480, 990],
  [/\.SW$/, 'Europe/Zurich', 540, 1050],
  [/\.TO$/, 'America/Toronto', 570, 960],
  [/\.T$/, 'Asia/Tokyo', 540, 930],
  [/\.HK$/, 'Asia/Hong_Kong', 570, 960],
  [/^[A-Z]+(-[A-Z]{1,2})?$|^\^(GSPC|DJI|IXIC|NDX|RUT)$/, 'America/New_York', 570, 960],
];

function sessionOf(symbol: string): Session {
  if (/-[A-Z]{3,}$/.test(symbol)) return { tz: 'UTC', open: 0, close: 1440, everyDay: true };
  const hit = HOURS.find(([re]) => re.test(symbol));
  // Divisas, futuros y bolsas sin horario conocido: el día entero, de lunes a viernes.
  return hit ? { tz: hit[1], open: hit[2], close: hit[3] } : { tz: 'UTC', open: 0, close: 1440 };
}

const DAY = 86_400_000;

/** Día (desde 1970) y minuto del día de un instante en una zona. */
function localTime(ms: number, tz: string): [number, number] {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', {
    timeZone: tz, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric',
  }).formatToParts(ms).map((x) => [x.type, Number(x.value)]));
  return [Date.UTC(p.year!, p.month! - 1, p.day!) / DAY, p.hour! * 60 + p.minute!];
}

/**
 * Valor de una línea de tendencia ahora, como la calcula el servidor (`TrendTime.java`) y la pinta el gráfico: el tiempo
 * corre por velas. En diario, un día por sesión; en intradía, solo las horas de sesión de su bolsa; las criptomonedas,
 * también el fin de semana. Lo único que no sabe son los festivos.
 */
export function trendValueNow(symbol: string, { t1, p1, t2, p2, step }: TrendLine, now = Date.now()): number | null {
  const { tz, open, close, everyDay } = sessionOf(symbol);
  const daily = t1.length === 10 && t2.length === 10;
  const position = (day: number, minute: number) => {
    // El 1-1-1970 fue jueves: se cuenta desde el lunes anterior (día −3).
    const fromMonday = day + 3;
    const dow = ((fromMonday % 7) + 7) % 7;
    const days = everyDay ? day : Math.floor(fromMonday / 7) * 5 + Math.min(dow, 5);
    if (daily) return days;
    const length = close - open;
    const closed = !everyDay && dow >= 5;
    if (!step) return (days * length + (closed ? 0 : Math.min(Math.max(minute - open, 0), length))) / 60;
    // Antes de abrir y en fin de semana, la última vela es la de la sesión anterior.
    const bars = Math.ceil(length / step);
    return days * bars + (closed || minute < open ? -1 : Math.min(Math.floor((minute - open) / step), bars - 1));
  };
  // Una fecha sin hora es, en intradía, la primera vela de ese día.
  const at = (t: string) => (t.length === 10 ? position(Date.parse(`${t}T00:00:00Z`) / DAY, open) : position(...localTime(Date.parse(t), tz)));
  const a = at(t1);
  const b = at(t2);
  if (a === b) return null;
  return p1 + ((p2 - p1) * (position(...localTime(now, daily ? 'UTC' : tz)) - a)) / (b - a);
}

/**
 * La línea del aviso a partir del dibujo. `step`: minutos de la vela del gráfico intradía, o null si es de días o más:
 * ahí un punto dibujado en intradía cae en la vela de su día.
 */
export function alertLine([a, b]: { t: string; p: number }[], step: number | null): TrendLine {
  const [d1, d2] = [a!.t.slice(0, 10), b!.t.slice(0, 10)];
  const daily = (a!.t.length === 10 && b!.t.length === 10) || (step == null && d1 !== d2);
  return daily ? { t1: d1, p1: a!.p, t2: d2, p2: b!.p } : { t1: a!.t, p1: a!.p, t2: b!.t, p2: b!.p, ...(step ? { step } : {}) };
}
