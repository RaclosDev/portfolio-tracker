import { sessionOf } from '../../lib/marketHours.ts';
import { addWeekdays, mondayOf, weekdaysBetween } from './chartDrawing.ts';
import type { ISeriesPrimitive, ISeriesPrimitiveAxisView, SeriesAttachedParameter, SeriesType, Time } from 'lightweight-charts';

/** Alto de la etiqueta del último precio de la librería (letra de 12 px y su relleno): la cuenta atrás va justo debajo. */
const LABEL_H = 19;

/**
 * Cuenta atrás hasta el cierre de la vela, en la escala de precios y debajo de la etiqueta del último precio, del
 * mismo color (como en TradingView). Se refresca cada segundo mientras haya algo que contar.
 */
export class CountdownPrimitive implements ISeriesPrimitive<Time> {
  private param: SeriesAttachedParameter<Time, SeriesType> | null = null;
  private price: number | null = null;
  private color = '#089981';
  private text = '';
  private timer: ReturnType<typeof setInterval> | null = null;
  private readonly view: ISeriesPrimitiveAxisView;

  constructor(private readonly remaining: () => number | null) {
    this.view = {
      coordinate: () => {
        const y = this.price == null ? null : this.param?.series.priceToCoordinate(this.price);
        return y == null ? -100 : y + LABEL_H;
      },
      text: () => this.text,
      textColor: () => '#FFFFFF',
      backColor: () => this.color,
      visible: () => !!this.text && this.price != null,
      tickVisible: () => false,
    };
  }

  attached(param: SeriesAttachedParameter<Time, SeriesType>) {
    // La misma primitiva se engancha a la serie nueva cada vez que se rehace el gráfico (otro tipo de gráfico): sin
    // esto quedaba vivo el temporizador anterior y se apilaba uno más por cada cambio.
    if (this.timer) clearInterval(this.timer);
    this.param = param;
    this.tick();
    this.timer = setInterval(() => this.tick(), 1000);
  }

  detached() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    this.param = null;
  }

  priceAxisViews() { return [this.view]; }

  /** Último precio y su color (el de la vela): la etiqueta se pega a la suya. */
  setLast(price: number | null, color: string) {
    this.price = price;
    this.color = color;
    this.tick();
  }

  private tick() {
    const ms = this.remaining();
    const next = ms == null || ms <= 0 ? '' : formatCountdown(ms);
    if (next === this.text) return;
    this.text = next;
    this.param?.requestUpdate();
  }
}

/** 3725000 → «01:02:05»; más de un día → «2d 05h», como TradingView. */
export function formatCountdown(ms: number): string {
  const s = Math.floor(ms / 1000);
  const d = Math.floor(s / 86400);
  const h = Math.floor((s % 86400) / 3600);
  const m = Math.floor((s % 3600) / 60);
  const pad = (n: number) => String(n).padStart(2, '0');
  if (d > 0) return `${d}d ${pad(h)}h`;
  return h > 0 ? `${pad(h)}:${pad(m)}:${pad(s % 60)}` : `${pad(m)}:${pad(s % 60)}`;
}

/** Zona de la bolsa para saber dónde empieza cada sesión, o `undefined` (el día UTC) si no se conoce o cotiza siempre. */
export function sessionZone(symbol: string): string | undefined {
  const session = sessionOf(symbol);
  return session?.everyDay ? undefined : session?.tz;
}

/**
 * Milisegundos hasta que acaba la vela intradía en curso (de `minutes` × `n`), contando desde donde empiezan las velas:
 * en Nueva York las de 1h y 4h van a y media, no con el reloj en punto. La última del día acaba con la sesión.
 */
export function msToBarClose(now: Date, bars: readonly { t: string; s?: string }[], minutes: number, n: number, symbol: string): number | null {
  const ms = minutes * n * 60_000;
  let i = bars.length - 1;
  if (i < 0) return null;
  const at = (k: number) => Date.parse(bars[k]!.t);
  // La fuente añade detrás una vela con la hora del último precio (15:47): la que está en curso es la de antes (15:30).
  while (i > 0 && bars[i]!.s === bars[i - 1]!.s && at(i) - at(i - 1) < ms) i--;
  const since = now.getTime() - at(i);
  // Varias velas juntadas se cuentan desde la apertura: de un día para otro no siguen el mismo paso.
  if (since < 0 || (n > 1 && since > 8 * 3_600_000 && since >= ms)) return null;
  const left = ms - (since % ms);
  const session = sessionOf(symbol);
  if (!session || session.everyDay) return left;
  const close = msToClose(now, session.tz, 0, session.close);
  return close > 0 ? Math.min(left, close) : null;
}

const DAY = 86_400_000;
const utc = (day: string) => Date.parse(`${day}T00:00:00Z`);

/**
 * Milisegundos hasta que acaba la vela de `n` días, semanas o meses en curso, o null si no se conoce la bolsa o ya ha
 * cerrado hoy. `units`: las velas de un día (o semana, o mes) de las que salen las de `n`, que se juntan desde la primera.
 */
export function msToPeriodClose(now: Date, symbol: string, step: 'D' | 'W' | 'M', n: number, units: readonly { t: string }[]): number | null {
  const session = sessionOf(symbol);
  if (!session) return null;
  const { tz, close, everyDay } = session;
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }).format(now);
  const weekend = [0, 6].includes(new Date(utc(today)).getUTCDay());
  if ((weekend && !everyDay) || msToClose(now, tz, 0, close) <= 0) return null;
  const month = (t: string) => Number(t.slice(0, 4)) * 12 + Number(t.slice(5, 7)) - 1;
  const last = units.at(-1)?.t.slice(0, 10) ?? today;
  // Hoy puede no tener vela todavía: se cuenta como si ya estuviera.
  const since = Math.max(0, step === 'W' ? (utc(mondayOf(today)) - utc(mondayOf(last))) / (7 * DAY)
    : step === 'M' ? month(today) - month(last)
      : everyDay ? (utc(today) - utc(last)) / DAY : weekdaysBetween(last, today));
  const left = n - 1 - ((Math.max(units.length, 1) - 1 + since) % n);
  let end: number;
  if (step === 'D') end = everyDay ? utc(today) + left * DAY : utc(addWeekdays(today, left));
  else if (step === 'W') end = utc(mondayOf(today)) + (left * 7 + (everyDay ? 6 : 4)) * DAY;
  else {
    end = Date.UTC(Number(today.slice(0, 4)), Number(today.slice(5, 7)) + left, 0);
    while (!everyDay && [0, 6].includes(new Date(end).getUTCDay())) end -= DAY;
  }
  const wait = end - utc(today);
  return wait + msToClose(new Date(now.getTime() + wait), tz, 0, close);
}

/** Milisegundos que faltan para la hora h:m de hoy en la zona `tz` (negativo si ya pasó). */
export function msToClose(now: Date, tz: string, h: number, m: number): number {
  const parts = Object.fromEntries(
    new Intl.DateTimeFormat('en-GB', { timeZone: tz, hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23' })
      .formatToParts(now).map((p) => [p.type, p.value]),
  );
  const secs = Number(parts.hour) * 3600 + Number(parts.minute) * 60 + Number(parts.second);
  return (h * 3600 + m * 60 - secs) * 1000 - now.getMilliseconds();
}
