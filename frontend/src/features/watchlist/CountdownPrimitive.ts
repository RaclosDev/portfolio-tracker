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

/** Hora de cierre de la sesión según la bolsa (por el sufijo del símbolo de Yahoo). */
const SESSIONS: [RegExp, string, number, number][] = [
  [/\.MC$/, 'Europe/Madrid', 17, 30],
  [/\.(DE|F)$/, 'Europe/Berlin', 17, 30],
  [/\.PA$/, 'Europe/Paris', 17, 30],
  [/\.AS$/, 'Europe/Amsterdam', 17, 30],
  [/\.MI$/, 'Europe/Rome', 17, 30],
  [/\.BR$/, 'Europe/Brussels', 17, 30],
  [/\.LS$/, 'Europe/Lisbon', 16, 30],
  [/\.L$/, 'Europe/London', 16, 30],
  [/\.SW$/, 'Europe/Zurich', 17, 30],
  [/\.TO$/, 'America/Toronto', 16, 0],
  [/\.T$/, 'Asia/Tokyo', 15, 30],
  [/\.HK$/, 'Asia/Hong_Kong', 16, 0],
];

export function sessionClose(symbol: string): { tz: string; h: number; m: number } {
  const hit = SESSIONS.find(([re]) => re.test(symbol));
  return hit ? { tz: hit[1], h: hit[2], m: hit[3] } : { tz: 'America/New_York', h: 16, m: 0 };
}

/**
 * Zona de la bolsa para saber dónde empieza cada sesión, o `undefined` (el día UTC) si no se conoce: `sessionClose`
 * da la de Nueva York a todo lo demás, y con ella se partiría en dos la sesión de Bombay o el día de una criptomoneda.
 */
export function sessionZone(symbol: string): string | undefined {
  if (/\.AX$/.test(symbol)) return 'Australia/Sydney';
  const hit = SESSIONS.find(([re]) => re.test(symbol));
  if (hit) return hit[1];
  // Sin sufijo, Estados Unidos (también «BRK-B»); no lo son «BTC-USD», «EURUSD=X» ni los índices («^N225»).
  return /^[A-Z]+(-[A-Z]{1,2})?$/.test(symbol) ? 'America/New_York' : undefined;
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
  const { tz, h, m } = sessionClose(symbol);
  if (sessionZone(symbol) !== tz) return left;
  const close = msToClose(now, tz, h, m);
  return close > 0 ? Math.min(left, close) : null;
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
