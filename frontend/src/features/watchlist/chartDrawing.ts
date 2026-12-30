import { DRAWING_POINTS, INTRADAY_MINUTES, type Candle, type IntradayInterval, type ChartDrawing, type ChartDrawingType, type ChartPoint } from '@/shared';
import { ALL_DAY, barAt, barStart, localTime, sessionGrid, type BarGrid } from '../../lib/barGrid.ts';
import { indexAtOrBefore } from './chartSync.ts';

/*
 * Geometría de los dibujos del gráfico de velas. Los puntos se guardan como fecha de sesión y precio; en
 * pantalla se pasan a «posición lógica» (índice de la vela). Más allá de la última vela (o antes de la
 * primera) se cuentan las velas de cada sesión (`barGrid.ts`), para que una línea pueda llegar al futuro y no se
 * mueva cuando entran velas nuevas.
 */

const DAY = 86_400_000;
const utc = (t: string) => Date.parse(t.length > 10 ? t : `${t}T00:00:00Z`);
const iso = (ms: number) => new Date(ms).toISOString().slice(0, 10);
const isWeekday = (ms: number) => { const d = new Date(ms).getUTCDay(); return d !== 0 && d !== 6; };

/** Días laborables en los `days` días que siguen a `ms` (excluido): 5 por semana entera y el resto, contado. */
function weekdaysAfter(ms: number, days: number): number {
  const dow = new Date(ms).getUTCDay();
  let n = Math.floor(days / 7) * 5;
  for (let d = 1; d <= days % 7; d++) {
    const w = (dow + d) % 7;
    if (w !== 0 && w !== 6) n++;
  }
  return n;
}

/**
 * Días laborables de `from` (excluido) a `to` (incluido); negativo si `to` es anterior. Sin recorrer día a día:
 * un dibujo años fuera de las velas se recolocaba en cada repintado con miles de vueltas.
 */
export function weekdaysBetween(from: string, to: string): number {
  const a = utc(from);
  const b = utc(to);
  if (b >= a) return weekdaysAfter(a, Math.floor((b - a) / DAY));
  // Hacia atrás cuentan los k días anteriores a `from` (hasta `to`, incluido).
  const k = Math.floor((a - b) / DAY);
  return 0 - weekdaysAfter(a - (k + 1) * DAY, k);
}

/** Fecha `n` días laborables después (o antes, si es negativo) de `from`: semanas enteras de golpe y el resto, a pie. */
export function addWeekdays(from: string, n: number): string {
  let ms = utc(from);
  const step = n >= 0 ? 1 : -1;
  // Siete días son siempre cinco laborables; se deja al menos uno para el bucle, que acaba en día laborable.
  const weeks = n === 0 ? 0 : Math.floor((Math.abs(n) - 1) / 5);
  ms += step * weeks * 7 * DAY;
  for (let left = Math.abs(n) - weeks * 5; left > 0;) {
    ms += step * DAY;
    if (isWeekday(ms)) left--;
  }
  return iso(ms);
}

/** Intervalo de las velas: intradía, diario, semanal o mensual (las dos últimas se agregan de las diarias). */
export type Step = IntradayInterval | 'D' | 'W' | 'M';
export const isIntraday = (step: Step): step is IntradayInterval => step in INTRADAY_MINUTES;
/** Duración de una vela intradía en milisegundos. */
const barMs = (step: IntradayInterval) => INTRADAY_MINUTES[step] * 60_000;
/** Fecha y hora UTC de una vela intradía (YYYY-MM-DDTHH:MMZ). */
const iso16 = (ms: number) => `${new Date(ms).toISOString().slice(0, 16)}Z`;

/** Lunes de la semana de una fecha. */
export function mondayOf(t: string): string {
  const ms = utc(t);
  return iso(ms - ((new Date(ms).getUTCDay() + 6) % 7) * DAY);
}
const monthsBetween = (from: string, to: string) =>
  (Number(to.slice(0, 4)) - Number(from.slice(0, 4))) * 12 + Number(to.slice(5, 7)) - Number(from.slice(5, 7));
function addMonths(from: string, n: number): string {
  const m = Number(from.slice(5, 7)) - 1 + n;
  const y = Number(from.slice(0, 4)) + Math.floor(m / 12);
  return `${y}-${String((((m % 12) + 12) % 12) + 1).padStart(2, '0')}-01`;
}
/** Las velas de cada sesión de un valor; sin él, el día entero de lunes a viernes. */
const gridOf = (step: IntradayInterval, grid?: BarGrid) => grid ?? sessionGrid(ALL_DAY, INTRADAY_MINUTES[step]);
/** Barras de `from` a `to` fuera de los datos. */
function barsBetween(from: string, to: string, step: Step, grid?: BarGrid): number {
  if (isIntraday(step)) return barAt(gridOf(step, grid), to) - barAt(gridOf(step, grid), from);
  if (step === 'W') return Math.round((utc(mondayOf(to)) - utc(mondayOf(from))) / (7 * DAY));
  if (step === 'M') return monthsBetween(from, to);
  return grid?.everyDay ? Math.round((utc(to) - utc(from)) / DAY) : weekdaysBetween(from, to);
}
function shiftBars(from: string, n: number, step: Step, grid?: BarGrid): string {
  if (isIntraday(step)) return barStart(gridOf(step, grid), barAt(gridOf(step, grid), from) + n);
  if (step === 'W') return iso(utc(mondayOf(from)) + n * 7 * DAY);
  if (step === 'M') return addMonths(from, n);
  return grid?.everyDay ? iso(utc(from) + n * DAY) : addWeekdays(from, n);
}

/**
 * Posición lógica de una fecha dentro de las barras `dates` (ordenadas, fecha de inicio de cada una). `n`: velas
 * juntadas en cada barra («25D»); en intradía ya van juntas en `grid`, las velas de cada sesión del valor.
 */
export function toLogical(dates: string[], t: string, step: Step = 'D', n = 1, grid?: BarGrid): number {
  if (!dates.length) return 0;
  // Un punto dibujado en intradía cae en la vela de su día en los intervalos de días o más.
  if (!isIntraday(step)) t = t.slice(0, 10);
  const last = dates.length - 1;
  const grouped = n > 1 && !isIntraday(step);
  const outside = (from: string) => (grouped ? Math.floor(barsBetween(from, t, step, grid) / n) : barsBetween(from, t, step, grid));
  if (t > dates[last]!) return last + outside(dates[last]!);
  if (t < dates[0]!) return outside(dates[0]!);
  let lo = 0;
  let hi = last;
  while (lo < hi) {
    const mid = (lo + hi) >> 1;
    if (dates[mid]! < t) lo = mid + 1;
    else hi = mid;
  }
  // En semanas, meses, velas de varios días e intradía el punto cae en la barra que lo contiene (la última que empieza
  // antes); una fecha sin hora, en la primera vela de ese día.
  return (step === 'D' && !grouped) || dates[lo] === t || (isIntraday(step) && t.length === 10) ? lo : lo - 1;
}

/** Fecha de una posición lógica (redondeada a la barra más cercana). */
export function fromLogical(dates: string[], logical: number, step: Step = 'D', n = 1, grid?: BarGrid): string {
  const i = Math.round(logical);
  const each = isIntraday(step) ? 1 : n;
  const last = dates.length - 1;
  if (i > last) return shiftBars(dates[last]!, (i - last) * each, step, grid);
  if (i < 0) return shiftBars(dates[0]!, i * each, step, grid);
  return dates[i]!;
}

/** Barra en la que se marca algo de un día (un dividendo): la que lo contiene; null si cae fuera de las velas. */
export function eventBar(dates: string[], date: string, step: Step, n = 1): number | null {
  if (!dates.length || date < dates[0]!.slice(0, 10)) return null;
  const last = dates.length - 1;
  // La última vela de días o intradía es de un solo día; las demás siguen abiertas.
  if ((isIntraday(step) || (step === 'D' && n === 1)) && date > dates[last]!.slice(0, 10)) return null;
  const i = toLogical(dates, date, step, n);
  // En intradía, la fecha sin hora del primer día va antes que su primera vela.
  return i > last ? null : Math.max(0, i);
}

/**
 * Compras y ventas, juntas por vela y lado: cada una en la vela que contiene su fecha. `end`: en la repetición, el primer
 * día que aún no se enseña; lo de ese día en adelante no sale.
 */
export function markBars<S extends string>(dates: string[], marks: readonly { date: string; side: S }[], end?: string): { bar: number; side: S; n: number }[] {
  const grouped = new Map<string, { bar: number; side: S; n: number }>();
  const days = dates.map((t) => ({ t: t.slice(0, 10) }));
  for (const m of marks) {
    const bar = end && m.date >= end ? -1 : indexAtOrBefore(days, m.date);
    if (bar < 0) continue;
    const g = grouped.get(`${bar}-${m.side}`) ?? { bar, side: m.side, n: 0 };
    g.n++;
    grouped.set(`${bar}-${m.side}`, g);
  }
  return [...grouped.values()].sort((a, b) => a.bar - b.bar);
}

/**
 * Mete el último precio en directo en las velas diarias o intradía: actualiza la vela en curso o abre la
 * siguiente. Un precio anterior a la última vela no cambia nada; sin hora, solo se toca la vela en curso.
 */
export function mergeLive(candles: Candle[], price: number, at: string | undefined, step: 'D' | IntradayInterval, session?: Candle['s']): Candle[] {
  const last = candles.at(-1);
  const ms = at ? Date.parse(at) : last ? Date.parse(last.t.length === 10 ? `${last.t}T12:00:00Z` : last.t) : NaN;
  if (!last || !(price > 0) || Number.isNaN(ms)) return candles;
  // Las barras intradía siguen el horario de la bolsa, no la hora en punto UTC: en Nueva York las de 1h y 4h
  // empiezan a y media (14:30, 15:30…). Se cuentan barras enteras desde la última, así que la nueva cae donde la
  // pondría la fuente, también en la sesión siguiente (de 20:30 a 14:30 hay 18 horas justas).
  const lastMs = Date.parse(last.t);
  const t = step === 'D'
    ? new Date(ms).toISOString().slice(0, 10)
    : ms < lastMs ? '' : iso16(lastMs + Math.floor((ms - lastMs) / barMs(step)) * barMs(step));
  if (t < last.t) return candles;
  if (t > last.t) return [...candles, { t, o: price, h: price, l: price, c: price, ...(session ? { s: session } : {}) }];
  if (last.c === price && price <= last.h && price >= last.l) return candles;
  return [...candles.slice(0, -1), { ...last, c: price, h: Math.max(last.h, price), l: Math.min(last.l, price) }];
}

/** Velas que se ven al repetir hasta la que empieza en `at` (incluida): dos como poco. */
export const barsUntil = (bars: readonly Candle[], at: string) => Math.max(2, indexAtOrBefore(bars, at) + 1);

/** Velas semanales o mensuales a partir de las diarias. */
export function aggregate(candles: Candle[], step: Step): Candle[] {
  if (step === 'D') return candles;
  const out: Candle[] = [];
  let key = '';
  for (const c of candles) {
    const k = step === 'W' ? mondayOf(c.t) : c.t.slice(0, 7);
    const bar = out.at(-1);
    if (bar && k === key) {
      bar.h = Math.max(bar.h, c.h);
      bar.l = Math.min(bar.l, c.l);
      bar.c = c.c;
      if (c.v != null) bar.v = (bar.v ?? 0) + c.v;
    } else {
      out.push({ ...c });
      key = k;
    }
  }
  return out;
}

/** Media simple de `n` barras (null mientras no hay suficientes). */
export function sma(values: number[], n: number): (number | null)[] {
  let sum = 0;
  return values.map((v, i) => {
    sum += v - (i >= n ? values[i - n]! : 0);
    return i >= n - 1 ? sum / n : null;
  });
}

/** Media exponencial de `n` barras, empezando por la simple de las primeras `n`. */
export function ema(values: number[], n: number): (number | null)[] {
  const k = 2 / (n + 1);
  let prev: number | null = null;
  return sma(values, n).map((s, i) => {
    if (s == null) return null;
    prev = prev == null ? s : values[i]! * k + prev * (1 - k);
    return prev;
  });
}

/** Imán: el precio de la vela (apertura, máximo, mínimo o cierre) más cercano. */
export function snapPrice(c: Candle, p: number): number {
  return [c.o, c.h, c.l, c.c].reduce((best, v) => (Math.abs(v - p) < Math.abs(best - p) ? v : best));
}

/** Los rangos de la barra de abajo de TradingView, con sus nombres en español. */
export const PERIODS = [
  ['1d', '1D'], ['5d', '5D'], ['1m', '1M'], ['3m', '3M'], ['6m', '6M'], ['ytd', 'Año'],
  ['1y', '1A'], ['5y', '5A'], ['max', 'Todo'],
] as const;
export type PeriodId = (typeof PERIODS)[number][0];

const PERIOD_MONTHS = { '1m': 1, '3m': 3, '6m': 6, '1y': 12, '5y': 60 } as const;

/** Fecha `months` meses antes de `t`, el mismo día (o el último del mes si no existe). */
function monthsBack(t: string, months: number): string {
  const first = addMonths(t, -months);
  const lastDay = new Date(Date.UTC(Number(first.slice(0, 4)), Number(first.slice(5, 7)), 0)).getUTCDate();
  return `${first.slice(0, 8)}${String(Math.min(Number(t.slice(8)), lastDay)).padStart(2, '0')}`;
}

/** Índice de la vela diaria de referencia de un periodo (su cierre es la base de la rentabilidad). */
export function periodBase(candles: Candle[], id: PeriodId): number | null {
  const n = candles.length;
  if (!n) return null;
  if (id === 'max') return 0;
  if (id === '1d' || id === '5d') {
    const i = n - 1 - (id === '1d' ? 1 : 5);
    return i >= 0 ? i : null;
  }
  const last = candles[n - 1]!.t;
  // El YTD se mide desde el cierre del año anterior; los demás, desde la última sesión hasta esa fecha.
  const limit = id === 'ytd' ? `${last.slice(0, 4)}-01-01` : monthsBack(last, PERIOD_MONTHS[id]);
  let i = -1;
  for (let k = 0; k < n; k++) {
    const t = candles[k]!.t;
    if (id === 'ytd' ? t < limit : t <= limit) i = k;
    else break;
  }
  return i >= 0 ? i : null;
}

/** Periodo de serie de cada tamaño de vela: ni un año de velas de un minuto ni un día de velas diarias. */
export function defaultPeriod(step: Step, n = 1): PeriodId {
  if (isIntraday(step)) {
    const minutes = INTRADAY_MINUTES[step] * n;
    return minutes < 15 ? '1d' : minutes < 60 ? '5d' : minutes < 240 ? '1m' : '3m';
  }
  if (step === 'M') return 'max';
  return step === 'W' || n >= 5 ? '5y' : n > 1 ? '1y' : '6m';
}

const SESSIONS = { '1d': 1, '5d': 5, '1m': 21, '3m': 63, '6m': 126, '1y': 252, '5y': 1260 } as const;
/** Sesiones de un periodo, más o menos: las de este año dependen del día que sea. */
function sessionsOf(id: PeriodId, now: Date): number {
  if (id === 'max') return Infinity;
  if (id !== 'ytd') return SESSIONS[id];
  return Math.max(1, Math.round(((now.getTime() - Date.UTC(now.getUTCFullYear(), 0, 1)) / DAY) * (5 / 7)));
}

/** Si un periodo se lee con esa vela: ni cuatro velas sueltas ni miles que no se distinguen (o que la fuente no da). */
export function periodFits(id: PeriodId, step: Step, n = 1, now = new Date()): boolean {
  if (id === defaultPeriod(step, n)) return true;
  if (id === 'max') return !isIntraday(step);
  const sessions = sessionsOf(id, now);
  if (isIntraday(step)) {
    const bars = sessions * Math.ceil(510 / (INTRADAY_MINUTES[step] * n));
    return bars >= 30 && bars <= 800;
  }
  return sessions / ((step === 'D' ? 1 : step === 'W' ? 5 : 21) * n) >= 30;
}

/** La vela con la que mejor se lee un periodo, para cambiar a ella si la de ahora no vale. */
export function stepFor(id: PeriodId, now = new Date()): CustomInterval {
  const sessions = sessionsOf(id, now);
  if (sessions <= 1) return { step: '5m', n: 1 };
  if (sessions <= 6) return { step: '15m', n: 1 };
  if (sessions <= 25) return { step: '1h', n: 2 };
  if (sessions <= 70) return { step: '4h', n: 1 };
  return { step: sessions <= 300 ? 'D' : 'W', n: 1 };
}

/** Sin negociar más de esto entre dos velas, empieza otra sesión. */
const SESSION_GAP = 8 * 3_600_000;

/**
 * Primera vela intradía de un periodo. Los días son sesiones con negociación: en fin de semana, en festivo o antes de
 * abrir, «1D» es la última que hubo, y las velas de la preapertura de hoy van detrás. Lo que cotiza sin parar (cripto)
 * cuenta 24 horas por día. `short`: no hay velas de tan atrás.
 */
export function intradayStart(bars: readonly Candle[], id: PeriodId): { from: number; short: boolean } {
  const all = { from: 0, short: true };
  let last = bars.length - 1;
  while (last > 0 && bars[last]!.s) last--;
  if (last < 0 || id === 'max') return all;
  if (id === '1d' || id === '5d') {
    const days = id === '1d' ? 1 : 5;
    let sessions = 1;
    let first = last;
    let opened = utc(bars[last]!.t);
    for (let i = last - 1; i >= 0; i--) {
      if (bars[i]!.s) continue;
      const t = utc(bars[i]!.t);
      if (utc(bars[first]!.t) - t > SESSION_GAP) {
        if (sessions === days) return { from: first, short: false };
        sessions++;
        opened = t;
      } else if (opened - t >= DAY) {
        const since = utc(bars[last]!.t) - days * DAY;
        const from = bars.findIndex((b) => utc(b.t) > since);
        return { from, short: from === 0 };
      }
      first = i;
    }
    return sessions === days ? { from: first, short: false } : all;
  }
  const day = bars[last]!.t.slice(0, 10);
  const limit = id === 'ytd' ? `${Number(day.slice(0, 4)) - 1}-12-31` : monthsBack(day, PERIOD_MONTHS[id]);
  const from = bars.findIndex((b) => b.t.slice(0, 10) > limit);
  // Con velas de hasta unos días después del límite, está entero: puede caer en festivo.
  return { from, short: from === 0 && utc(bars[0]!.t.slice(0, 10)) - utc(limit) > 5 * DAY };
}

/** Vela del cierre anterior: en intradía, la última de la sesión anterior (sin el horario ampliado); en diario o más, la de antes. */
export function prevCloseBar(bars: readonly Candle[], intraday: boolean): Candle | undefined {
  if (!intraday) return bars.at(-2);
  const day = bars.at(-1)?.t.slice(0, 10) ?? '';
  return bars.findLast((b) => !b.s && b.t.slice(0, 10) < day);
}

/** Rentabilidad de un periodo, en tanto por uno (null si no hay datos de tan atrás). */
export function periodReturn(candles: Candle[], id: PeriodId): number | null {
  const i = periodBase(candles, id);
  const base = i == null ? null : candles[i]!.c;
  return base ? candles.at(-1)!.c / base - 1 : null;
}

export const round7 = (p: number) => Number(p.toPrecision(7));

/** Dibujo desplazado `dl` barras y `dp` de precio (las horizontales no se mueven en el tiempo, ni las verticales en precio). */
export function moveDrawing(d: ChartDrawing, dl: number, dp: number, dates: string[], step: Step, n = 1, grid?: BarGrid): ChartDrawing {
  return {
    ...d,
    points: d.points.map((p) => ({
      t: dl === 0 || d.type === 'hline' ? p.t : fromLogical(dates, toLogical(dates, p.t, step, n, grid) + dl, step, n, grid),
      p: d.type === 'vline' ? p.p : round7(p.p + dp),
    })),
  };
}

/**
 * Lo arrastrado, sobre el dibujo como está ahora: al empezar a arrastrar, el campo del texto pierde el foco y lo guarda,
 * y la copia con la que empezó el arrastre es la de antes.
 */
export const placeDrawing = (now: ChartDrawing, moved: ChartDrawing): ChartDrawing => ({
  ...now,
  points: moved.points,
  ...(now.type === 'anchoredtext' ? { levels: moved.levels } : {}),
});

/** Cambia el estilo de los dibujos `ids`; los bloqueados se quedan como están, salvo para desbloquearlos. */
export const patchDrawings = (all: ChartDrawing[], ids: ReadonlySet<string>, patch: Partial<ChartDrawing>): ChartDrawing[] =>
  all.map((d) => (ids.has(d.id) && (!d.locked || 'locked' in patch) ? { ...d, ...patch } : d));

/** Dibujo con el punto `i` llevado a `to` (arrastrando su asa). */
export function dragHandle(d: ChartDrawing, i: number, to: ChartPoint): ChartDrawing {
  // El stop de una posición solo cambia de precio: la caja va de la entrada a la fecha del objetivo.
  const keepT = d.type === 'hline' || ((d.type === 'long' || d.type === 'short') && i === 2);
  return {
    ...d,
    points: d.points.map((p, k) => (k !== i ? p : { t: keepT ? p.t : to.t, p: d.type === 'vline' ? p.p : to.p })),
  };
}

/** Distancia de un punto al segmento AB (en píxeles). */
export function distToSegment(px: number, py: number, ax: number, ay: number, bx: number, by: number): number {
  const dx = bx - ax;
  const dy = by - ay;
  const len = dx * dx + dy * dy;
  const k = len ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / len)) : 0;
  return Math.hypot(px - (ax + k * dx), py - (ay + k * dy));
}

/** Si un punto cae dentro de un polígono (regla par-impar). */
export function insidePolygon(px: number, py: number, poly: [number, number][]): boolean {
  let inside = false;
  for (let i = 0, j = poly.length - 1; i < poly.length; j = i++) {
    const [xi, yi] = poly[i]!;
    const [xj, yj] = poly[j]!;
    if (yi > py !== yj > py && px < ((xj - xi) * (py - yi)) / (yj - yi) + xi) inside = !inside;
  }
  return inside;
}

/** Paralela de un canal: los dos puntos de la línea base desplazados lo que marca el tercero. */
export function channelOffset(dates: string[], [a, b, c]: [ChartPoint, ChartPoint, ChartPoint], step: Step = 'D', n = 1, grid?: BarGrid): number {
  const la = toLogical(dates, a.t, step, n, grid);
  const lb = toLogical(dates, b.t, step, n, grid);
  const lc = toLogical(dates, c.t, step, n, grid);
  const onBase = lb === la ? a.p : a.p + ((b.p - a.p) * (lc - la)) / (lb - la);
  return c.p - onBase;
}

export const DRAWING_COLORS = ['#2962ff', '#e53935', '#43a047', '#fb8c00', '#8e24aa', '#00897b', '#f6c344', '#787b86'] as const;
export const DEFAULT_DRAWING_COLOR = DRAWING_COLORS[0];

/** Niveles del retroceso de Fibonacci (0 en el segundo punto, 1 en el primero). */
export const FIB_LEVELS = [0, 0.236, 0.382, 0.5, 0.618, 0.786, 1] as const;

/** Extensión de Fibonacci basada en tendencia: niveles sobre el tramo A-B, contados desde C. */
export const FIB_EXT_LEVELS = [0, 0.236, 0.382, 0.5, 0.618, 0.786, 1, 1.618, 2.618, 3.618, 4.236];
/** Zonas horarias de Fibonacci: líneas a 0, 1, 2, 3, 5, 8… veces la distancia entre los dos puntos. */
export const FIB_TIME = [0, 1, 2, 3, 5, 8, 13, 21, 34, 55, 89];
/** Rectas del abanico de Gann (nombre y pendiente relativa a la 1x1). */
export const GANN_RATIOS: [string, number][] = [['8x1', 8], ['4x1', 4], ['3x1', 3], ['2x1', 2], ['1x1', 1], ['1x2', 0.5], ['1x3', 1 / 3], ['1x4', 0.25], ['1x8', 0.125]];
/** Dibujos que llevan un texto que se escribe. */
export const TEXT_TYPES = new Set<ChartDrawingType>(['text', 'note', 'callout', 'emoji', 'anchoredtext', 'comment', 'signpost']);

/**
 * Recta de regresión de los cierres entre las velas `from` y `to` (incluidas): ordenada en `from`, pendiente por
 * vela y desviación típica de los residuos (el canal va a ±2 desviaciones, como en TradingView).
 */
export function regression(closes: number[], from: number, to: number): { a: number; b: number; sd: number } | null {
  const lo = Math.max(0, from);
  const hi = Math.min(closes.length - 1, to);
  const n = hi - lo + 1;
  if (n < 2) return null;
  let sx = 0; let sy = 0; let sxy = 0; let sxx = 0;
  for (let i = lo; i <= hi; i++) {
    const x = i - from;
    const y = closes[i]!;
    sx += x; sy += y; sxy += x * y; sxx += x * x;
  }
  const b = (n * sxy - sx * sy) / (n * sxx - sx * sx || 1);
  const a = (sy - b * sx) / n;
  let ss = 0;
  for (let i = lo; i <= hi; i++) ss += (closes[i]! - (a + b * (i - from))) ** 2;
  return { a, b, sd: Math.sqrt(ss / n) };
}

/** «0; 0,382; 1,618» → [0, 0.382, 1.618] (con coma o punto decimal); null si algo no es un número. */
export function parseLevels(text: string): number[] | null {
  const parts = text.split(/[;\s]+/).map((x) => x.trim()).filter(Boolean);
  const out = parts.map((x) => Number(x.replace(',', '.')));
  return out.length && out.length <= 24 && out.every((n) => Number.isFinite(n) && n >= -10 && n <= 10) ? [...new Set(out)].sort((a, b) => a - b) : null;
}

/**
 * Ruptura de línea (Line break) de TradingView: una línea nueva solo cuando el cierre supera el máximo (o baja del
 * mínimo) de las `n` últimas; cada una lleva la fecha de la vela que la provocó, así que nunca hay dos en una fecha.
 */
export function lineBreak(bars: Candle[], n = 3): Candle[] {
  const out: Candle[] = [];
  for (const b of bars) {
    const last = out.at(-1);
    if (!last) {
      out.push({ ...b, o: b.o, h: Math.max(b.o, b.c), l: Math.min(b.o, b.c) });
      continue;
    }
    const recent = out.slice(-n);
    const hi = Math.max(...recent.map((x) => Math.max(x.o, x.c)));
    const lo = Math.min(...recent.map((x) => Math.min(x.o, x.c)));
    const up = last.c >= last.o;
    if (b.c > hi) {
      const o = up ? last.c : last.o;
      out.push({ ...b, o, h: b.c, l: o });
    } else if (b.c < lo) {
      const o = up ? last.o : last.c;
      out.push({ ...b, o, h: o, l: b.c });
    }
  }
  return out;
}

export type Tool = 'cursor' | 'measure' | 'zoom' | ChartDrawingType;
/**
 * Clics que necesita cada herramienta: las posiciones se crean con uno (la entrada) y se ajustan después; el
 * pincel y la trayectoria, los que se hagan (Infinity: se terminan aparte).
 */
export const TOOL_CLICKS: Record<ChartDrawingType, number> = Object.fromEntries(
  Object.entries({ ...DRAWING_POINTS, long: 1, short: 1 }).map(([k, v]) => [k, v === 0 ? Infinity : v]),
) as Record<ChartDrawingType, number>;

export const newDrawingId = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 7)}`;

// --- Intervalos personalizados (2h, 3m, 2D…), como TradingView -----------------------------------

export interface CustomInterval { step: Step; n: number }
const MINUTE_BASES: [IntradayInterval, number][] = [['30m', 30], ['15m', 15], ['5m', 5], ['1m', 1]];

/**
 * Lee un intervalo escrito como en TradingView: «5» o «5m» son minutos, «2h» horas, «D», «2D», «S»/«W», «M».
 * Se arma con el intervalo de la fuente más grande que lo divide (45m = 3 × 15m; 2h = 2 × 1h; 8h = 2 × 4h).
 */
export function parseInterval(text: string): CustomInterval | null {
  const m = /^\s*(\d{0,4})\s*([mhdswMHDSW]?)\s*$/.exec(text);
  if (!m) return null;
  const n = m[1] ? Number(m[1]) : 1;
  if (!Number.isInteger(n) || n < 1 || n > 1440) return null;
  const unit = m[2] === '' ? 'm' : m[2] === 'M' ? 'M' : m[2]!.toLowerCase();
  if (unit === 'm') {
    if (!m[1]) return null;
    if (n % 60 === 0) return parseInterval(`${n / 60}h`);
    const [base, mins] = MINUTE_BASES.find(([, b]) => n % b === 0)!;
    return { step: base, n: n / mins };
  }
  if (unit === 'h') return n % 4 === 0 ? { step: '4h', n: n / 4 } : { step: '1h', n };
  if (n > 120) return null;
  if (unit === 'd') return { step: 'D', n };
  if (unit === 's' || unit === 'w') return { step: 'W', n };
  return { step: 'M', n };
}

/** Cómo se escribe en la barra: 3m, 2h, 2D, 2S, 3M (y los de siempre, 1h, D, S, M). */
export function intervalLabel(step: Step, n: number): string {
  if (isIntraday(step)) {
    const mins = INTRADAY_MINUTES[step] * n;
    return mins % 60 === 0 ? `${mins / 60}h` : `${mins}m`;
  }
  const u = step === 'W' ? 'S' : step;
  return n === 1 ? u : `${n}${u}`;
}

/** Nombre largo: «3 minutos», «2 horas», «2 días»… */
export function intervalTitle(step: Step, n: number): string {
  const label = intervalLabel(step, n);
  const k = Number.parseInt(label, 10) || 1;
  const u = label.replace(/^\d+/, '');
  const names: Record<string, [string, string]> = { m: ['minuto', 'minutos'], h: ['hora', 'horas'], D: ['día', 'días'], S: ['semana', 'semanas'], M: ['mes', 'meses'] };
  const [one, many] = names[u] ?? ['', ''];
  return `${k} ${k === 1 ? one : many}`;
}

/**
 * Junta las velas de `n` en `n`. En intradía, sin pasar de un día a otro (cada sesión empieza un grupo nuevo,
 * como las velas de 2 h de TradingView, que arrancan en la apertura). `tz`: zona de la bolsa, que en Sídney la sesión
 * pasa por la medianoche UTC (y en Nueva York, el horario ampliado).
 */
export function groupBars(bars: readonly Candle[], n: number, intraday: boolean, tz?: string): Candle[] {
  if (n <= 1) return bars as Candle[];
  const out: Candle[] = [];
  let count = 0;
  let day: string | number = '';
  for (const c of bars) {
    const d = intraday && tz ? localTime(Date.parse(c.t), tz)[0] : c.t.slice(0, 10);
    const bar = out.at(-1);
    if (bar && count < n && (!intraday || d === day)) {
      bar.h = Math.max(bar.h, c.h);
      bar.l = Math.min(bar.l, c.l);
      bar.c = c.c;
      if (c.v != null) bar.v = (bar.v ?? 0) + c.v;
      count++;
    } else {
      out.push({ ...c });
      count = 1;
      day = d;
    }
  }
  return out;
}
