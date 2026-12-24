import type { Candle } from '@/shared';

/** Un valor por vela; `null` donde aún no hay barras suficientes. */
export type Series = (number | null)[];

export type IndKind =
  | 'sma' | 'ema' | 'wma' | 'hma' | 'dema'
  | 'bb' | 'donchian' | 'ichimoku' | 'psar'
  | 'keltner' | 'supertrend' | 'vwap'
  | 'rsi' | 'macd' | 'stoch' | 'cci' | 'willr' | 'roc'
  | 'ao' | 'stochrsi' | 'adx' | 'aroon' | 'trix' | 'mom' | 'uo'
  | 'atr'
  | 'volume' | 'obv' | 'mfi' | 'cmf' | 'vpvr'
  | 'smma' | 'vwma' | 'bbp' | 'bbw' | 'hv' | 'efi' | 'cmo' | 'dpo'
  | 'tema' | 'alma' | 'lsma' | 'envelope' | 'ppo' | 'fisher' | 'vortex' | 'coppock' | 'kst' | 'bop' | 'chop'
  | 'rvi' | 'mass' | 'elderray' | 'tsi' | 'ad' | 'eom' | 'pvt' | 'vo' | 'stdev' | 'ulcer';
export type IndGroup = 'medias' | 'bandas' | 'osciladores' | 'volatilidad' | 'volumen';

export const IND_GROUPS: [IndGroup, string][] = [
  ['medias', 'Medias móviles'],
  ['bandas', 'Bandas y canales'],
  ['osciladores', 'Osciladores'],
  ['volatilidad', 'Volatilidad'],
  ['volumen', 'Volumen'],
];

export interface ParamDef {
  key: string;
  label: string;
  def: number;
  min: number;
  max: number;
  step?: number;
  /** Si es una lista cerrada (la fuente: cierre, apertura…), los nombres de cada valor. */
  options?: string[];
  /** Con el valor de serie, la cifra la pone el gráfico: la casilla sale vacía, con «Automático». */
  auto?: boolean;
}

export interface LineDef {
  key: string;
  label: string;
  style?: 'line' | 'dashed' | 'dots' | 'histogram';
  /** Color fijo; sin él, el del indicador. */
  color?: string;
  width?: number;
  /**
   * Color del histograma: según la vela suba o baje (volumen), según la barra suba o baje respecto a la anterior
   * (Awesome Oscillator) o, sin él, según el signo.
   */
  tone?: 'candle' | 'rise';
  /** Apagada de serie: se enciende en «Estilo». */
  off?: boolean;
}

export interface IndicatorDef {
  kind: IndKind;
  name: string;
  short: string;
  group: IndGroup;
  /** Encima del precio o en un panel propio debajo. */
  pane: 'price' | 'sub';
  params: ParamDef[];
  lines: LineDef[];
  /** Líneas de referencia del panel (p. ej. 30 y 70 en el RSI). */
  levels?: number[];
  /** Escala fija del panel. */
  range?: [number, number];
  /** Relleno entre dos líneas; con colores fijos si cambia según cuál va arriba (nube de Ichimoku). */
  fill?: { a: string; b: string; up?: string; down?: string };
  /** Decimales en su panel; sin él, los del precio. */
  precision?: number;
  /** Cifras grandes abreviadas (18,6 M), como el volumen. */
  format?: 'volume';
  /**
   * En el panel del precio pero con escala propia y oculta, pegado abajo (el volumen de TradingView ocupa el 20 %
   * inferior del gráfico, debajo de las velas).
   */
  overlay?: boolean;
  /** Franja sombreada entre dos niveles (30 y 70 en el RSI); sin ella, entre los dos niveles si hay justo dos. */
  band?: [number, number];
  /**
   * Una cifra por vela, alineada con ellas. Una línea puede traer más cifras que velas: las de después de la
   * última son su proyección hacia las próximas sesiones (la nube de Ichimoku). `tz`: zona de la bolsa del valor.
   */
  compute: (bars: Candle[], p: Record<string, number>, tz?: string) => Record<string, Series>;
}

export interface Indicator {
  id: string;
  kind: IndKind;
  params: Record<string, number>;
  color: string;
  hidden?: boolean;
  /**
   * Panel en el que va: `main` (el del precio) u otra clave que comparten los indicadores del mismo panel. Sin ella,
   * el de su tipo: las medias sobre el precio y cada oscilador en uno propio (su id).
   */
  pane?: string;
  /** Indicador sobre otro indicador (como en TradingView): el id de aquel; se calcula con su línea principal. */
  on?: string;
  /** Estilo propio de cada línea (pestaña «Estilo» de sus ajustes): color, grosor y si se ve. */
  style?: Record<string, { color?: string; width?: number; off?: boolean }>;
}

/** Color con el que se pinta una línea de un indicador: el suyo propio, el fijo de la línea o el del indicador. */
export const lineColor = (ind: Indicator, l: LineDef) => ind.style?.[l.key]?.color ?? l.color ?? ind.color;

/** Si una línea está apagada: lo elegido en «Estilo» o, sin tocar, lo de serie. */
export const lineOff = (ind: Indicator, l: LineDef) => ind.style?.[l.key]?.off ?? !!l.off;

/** Líneas con cifra en la leyenda, en los datos y en la imagen: las de serie y las que se hayan encendido. */
export const listedLines = (ind: Indicator) => INDICATOR_DEFS[ind.kind].lines.filter((l) => !l.off || !lineOff(ind, l));

// --- Cálculos base ---------------------------------------------------------------------------------

const nulls = (n: number): Series => new Array<number | null>(n).fill(null);

/** Media simple de las últimas `n` cifras seguidas sin huecos. */
export function smaS(v: Series, n: number): Series {
  const out = nulls(v.length);
  let sum = 0;
  let run = 0;
  // Ceros seguidos: con la ventana entera a cero la suma es cero justo, sin el resto que dejan las restas (un minuto
  // sin volumen salía con un resto de 1e-9 y el MFI o la VWMA dividían entre él).
  let zeros = 0;
  for (let i = 0; i < v.length; i++) {
    const x = v[i];
    if (x == null) { sum = 0; run = 0; zeros = 0; continue; }
    sum += x;
    run++;
    if (run > n) sum -= v[i - n]!;
    zeros = x === 0 ? zeros + 1 : 0;
    if (zeros >= n) sum = 0;
    if (run >= n) out[i] = sum / n;
  }
  return out;
}

/** Media exponencial (por defecto 2/(n+1); Wilder usa 1/n), sembrada con la media simple. */
export function emaS(v: Series, n: number, alpha = 2 / (n + 1)): Series {
  const out = nulls(v.length);
  let prev: number | null = null;
  let sum = 0;
  let run = 0;
  for (let i = 0; i < v.length; i++) {
    const x = v[i];
    if (x == null) {
      if (prev == null) { sum = 0; run = 0; }
      continue;
    }
    if (prev == null) {
      sum += x;
      if (++run === n) out[i] = prev = sum / n;
    } else {
      out[i] = prev = prev + alpha * (x - prev);
    }
  }
  return out;
}

const wilder = (v: Series, n: number) => emaS(v, n, 1 / n);

/**
 * Media ponderada: la última vela pesa n, la anterior n-1… En tiempo lineal: al entrar una vela, cada una de las de
 * la ventana pierde una unidad de peso (se resta la suma) y la nueva entra con n (antes, n operaciones por vela).
 */
export function wmaS(v: Series, n: number): Series {
  const out = nulls(v.length);
  const div = (n * (n + 1)) / 2;
  let run = 0;
  let sum = 0;
  let wsum = 0;
  for (let i = 0; i < v.length; i++) {
    const x = v[i];
    if (x == null) { run = 0; sum = 0; wsum = 0; continue; }
    run++;
    if (run <= n) {
      wsum += x * run;
      sum += x;
    } else {
      wsum += n * x - sum;
      sum += x - v[i - n]!;
    }
    if (run >= n) out[i] = wsum / div;
  }
  return out;
}

const zip = (a: Series, b: Series, f: (x: number, y: number) => number): Series =>
  a.map((x, i) => (x == null || b[i] == null ? null : f(x, b[i]!)));

/** Hull: WMA(2·WMA(n/2) − WMA(n), √n). Sigue al precio con muy poco retraso. */
export function hmaS(v: Series, n: number): Series {
  const half = wmaS(v, Math.max(1, Math.floor(n / 2)));
  const full = wmaS(v, n);
  return wmaS(zip(half, full, (h, f) => 2 * h - f), Math.max(1, Math.floor(Math.sqrt(n))));
}

/** Doble exponencial: 2·EMA − EMA(EMA). */
export function demaS(v: Series, n: number): Series {
  const e = emaS(v, n);
  return zip(e, emaS(e, n), (a, b) => 2 * a - b);
}

/**
 * Máximo (o mínimo) de las últimas `n` cifras en tiempo lineal: una cola con los candidatos que aún pueden
 * ganar, de mejor a peor. Con periodos largos (hasta 500) no se recorre la ventana entera en cada vela.
 */
function rollingExtreme(v: number[], n: number, better: (a: number, b: number) => boolean): Series {
  const out = nulls(v.length);
  const q = new Int32Array(v.length);
  let head = 0;
  let tail = 0;
  for (let i = 0; i < v.length; i++) {
    while (tail > head && !better(v[q[tail - 1]!]!, v[i]!)) tail--;
    q[tail++] = i;
    if (q[head]! <= i - n) head++;
    if (i >= n - 1) out[i] = v[q[head]!]!;
  }
  return out;
}
const highest = (v: number[], n: number) => rollingExtreme(v, n, (a, b) => a > b);
const lowest = (v: number[], n: number) => rollingExtreme(v, n, (a, b) => a < b);
const shift = (v: Series, by: number): Series => v.map((_, i) => v[i - by] ?? null);
/** Desplaza `by` velas hacia delante sin perder la cola: la lista crece `by` posiciones, más allá de la última vela. */
const ahead = (v: Series, by: number): Series => Array.from({ length: v.length + by }, (_, i) => v[i - by] ?? null);

// --- Indicadores -----------------------------------------------------------------------------------

const closes = (b: Candle[]) => b.map((c) => c.c);

export function bollinger(c: number[], n: number, k: number) {
  const mid = smaS(c, n);
  const sd = stdevS(c, n);
  return { mid, upper: zip(mid, sd, (m, d) => m + k * d), lower: zip(mid, sd, (m, d) => m - k * d) };
}

export function donchian(b: Candle[], n: number) {
  const upper = highest(b.map((x) => x.h), n);
  const lower = lowest(b.map((x) => x.l), n);
  return { upper, lower, mid: zip(upper, lower, (u, l) => (u + l) / 2) };
}

/**
 * Ichimoku como TradingView: el desplazamiento cuenta la vela actual, así que con Kijun 26 la nube va 25 velas
 * adelante y la Chikou 25 atrás. La nube se proyecta al futuro: Span A y Span B llevan 25 cifras más que velas,
 * las de las próximas 25 sesiones (es lo que más se mira: hacia dónde va la nube).
 */
export function ichimoku(b: Candle[], t: number, k: number, s: number) {
  const h = b.map((x) => x.h);
  const l = b.map((x) => x.l);
  const mid = (n: number) => zip(highest(h, n), lowest(l, n), (a, z) => (a + z) / 2);
  const tenkan = mid(t);
  const kijun = mid(k);
  const by = Math.max(0, k - 1);
  return {
    tenkan,
    kijun,
    spanA: ahead(zip(tenkan, kijun, (a, z) => (a + z) / 2), by),
    spanB: ahead(mid(s), by),
    chikou: shift(closes(b), -by),
  };
}

/**
 * Parabólico SAR de Wilder, paso a paso como `ta.sar` de TradingView: en la segunda vela arranca desde el
 * mínimo (o máximo) de la primera hacia el extremo de la segunda; en cada vela avanza hacia el extremo, se gira
 * si el precio lo cruza (y entonces sale del extremo anterior, nunca dentro de la vela) y, al final, no puede
 * quedar dentro del rango de las dos velas anteriores.
 */
export function psar(b: Candle[], step: number, max: number): Series {
  const out = nulls(b.length);
  if (b.length < 2) return out;
  let below = b[1]!.c > b[0]!.c;
  let ep = below ? b[1]!.h : b[1]!.l;
  let sar = below ? b[0]!.l : b[0]!.h;
  let af = step;
  for (let i = 1; i < b.length; i++) {
    const bar = b[i]!;
    let first = i === 1;
    sar += af * (ep - sar);
    if (below && sar > bar.l) {
      first = true;
      below = false;
      sar = Math.max(bar.h, ep);
      ep = bar.l;
      af = step;
    } else if (!below && sar < bar.h) {
      first = true;
      below = true;
      sar = Math.min(bar.l, ep);
      ep = bar.h;
      af = step;
    }
    if (!first) {
      if (below && bar.h > ep) {
        ep = bar.h;
        af = Math.min(af + step, max);
      } else if (!below && bar.l < ep) {
        ep = bar.l;
        af = Math.min(af + step, max);
      }
    }
    const p1 = b[i - 1]!;
    const p2 = i > 1 ? b[i - 2]! : p1;
    sar = below ? Math.min(sar, p1.l, p2.l) : Math.max(sar, p1.h, p2.h);
    out[i] = sar;
  }
  return out;
}

export function rsi(c: number[], n: number): Series {
  const gain: Series = c.map((x, i) => (i === 0 ? null : Math.max(x - c[i - 1]!, 0)));
  const loss: Series = c.map((x, i) => (i === 0 ? null : Math.max(c[i - 1]! - x, 0)));
  return zip(wilder(gain, n), wilder(loss, n), (g, l) => (l === 0 ? (g === 0 ? 50 : 100) : 100 - 100 / (1 + g / l)));
}

export function macd(c: number[], fast: number, slow: number, signal: number) {
  const line = zip(emaS(c, fast), emaS(c, slow), (a, b) => a - b);
  const sig = emaS(line, signal);
  return { macd: line, signal: sig, hist: zip(line, sig, (a, b) => a - b) };
}

export function stochastic(b: Candle[], n: number, smooth: number, d: number) {
  const hh = highest(b.map((x) => x.h), n);
  const ll = lowest(b.map((x) => x.l), n);
  const raw = b.map((x, i) => (hh[i] == null ? null : hh[i]! === ll[i]! ? 50 : (100 * (x.c - ll[i]!)) / (hh[i]! - ll[i]!)));
  const k = smaS(raw, smooth);
  return { k, d: smaS(k, d) };
}

export function atr(b: Candle[], n: number): Series {
  const tr = b.map((x, i) => {
    const pc = b[i - 1]?.c;
    return pc == null ? x.h - x.l : Math.max(x.h - x.l, Math.abs(x.h - pc), Math.abs(x.l - pc));
  });
  return wilder(tr, n);
}

export function cci(b: Candle[], n: number): Series {
  const tp = b.map((x) => (x.h + x.l + x.c) / 3);
  const m = smaS(tp, n);
  return tp.map((x, i) => {
    const avg = m[i];
    if (avg == null) return null;
    let md = 0;
    for (let j = i - n + 1; j <= i; j++) md += Math.abs(tp[j]! - avg);
    md /= n;
    return md === 0 ? 0 : (x - avg) / (0.015 * md);
  });
}

export function williamsR(b: Candle[], n: number): Series {
  const hh = highest(b.map((x) => x.h), n);
  const ll = lowest(b.map((x) => x.l), n);
  return b.map((x, i) => (hh[i] == null ? null : hh[i]! === ll[i]! ? -50 : (-100 * (hh[i]! - x.c)) / (hh[i]! - ll[i]!)));
}

export function roc(c: number[], n: number): Series {
  return c.map((x, i) => (i < n || !c[i - n] ? null : (100 * (x - c[i - n]!)) / c[i - n]!));
}

/**
 * Aplica un cálculo de números a una serie con huecos al principio (p. ej. el RSI): se calcula sobre la parte con
 * cifras y se devuelve alineada con la original.
 */
function onValid(v: Series, f: (x: number[]) => Series): Series {
  const first = v.findIndex((x) => x != null);
  if (first < 0) return nulls(v.length);
  const rest = v.slice(first);
  if (rest.some((x) => x == null)) return nulls(v.length);
  return [...nulls(first), ...f(rest as number[])];
}

/** Suma de las últimas `n` cifras (null mientras no hay suficientes). */
function sumS(v: Series, n: number): Series {
  return smaS(v, n).map((m) => (m == null ? null : m * n));
}

const hl2 = (b: Candle[]) => b.map((x) => (x.h + x.l) / 2);
const hlc3 = (b: Candle[]) => b.map((x) => (x.h + x.l + x.c) / 3);

/** Awesome Oscillator de Bill Williams: media simple de 5 menos la de 34 del precio medio (máximo + mínimo) / 2. */
export function awesome(b: Candle[], fast: number, slow: number): Series {
  const m = hl2(b);
  return zip(smaS(m, fast), smaS(m, slow), (a, z) => a - z);
}

/** RSI estocástico (como TradingView): el estocástico del RSI, suavizado (%K) y su media (%D). */
export function stochRsi(c: number[], rsiLen: number, stochLen: number, kLen: number, dLen: number) {
  const r = rsi(c, rsiLen);
  const raw = onValid(r, (x) => {
    const hh = highest(x, stochLen);
    const ll = lowest(x, stochLen);
    return x.map((v, i) => (hh[i] == null ? null : hh[i] === ll[i] ? 0 : (100 * (v - ll[i]!)) / (hh[i]! - ll[i]!)));
  });
  const k = smaS(raw, kLen);
  return { k, d: smaS(k, dLen) };
}

/** Rango verdadero de cada vela; la primera, sin cierre anterior, no tiene. */
function trueRange(b: Candle[]): Series {
  return b.map((x, i) => {
    const pc = b[i - 1]?.c;
    return pc == null ? null : Math.max(x.h - x.l, Math.abs(x.h - pc), Math.abs(x.l - pc));
  });
}

/** DMI y ADX de Wilder (como el DMI de TradingView): +DI, −DI y la fuerza de la tendencia. */
export function dmi(b: Candle[], diLen: number, adxLen: number) {
  const plusDM: Series = b.map((x, i) => {
    if (i === 0) return null;
    const up = x.h - b[i - 1]!.h;
    const down = b[i - 1]!.l - x.l;
    return up > down && up > 0 ? up : 0;
  });
  const minusDM: Series = b.map((x, i) => {
    if (i === 0) return null;
    const up = x.h - b[i - 1]!.h;
    const down = b[i - 1]!.l - x.l;
    return down > up && down > 0 ? down : 0;
  });
  const tr = wilder(trueRange(b), diLen);
  const plus = zip(wilder(plusDM, diLen), tr, (dm, t) => (t === 0 ? 0 : (100 * dm) / t));
  const minus = zip(wilder(minusDM, diLen), tr, (dm, t) => (t === 0 ? 0 : (100 * dm) / t));
  const dx = zip(plus, minus, (p, m) => Math.abs(p - m) / (p + m === 0 ? 1 : p + m));
  return { adx: wilder(dx, adxLen).map((v) => (v == null ? null : 100 * v)), plus, minus };
}

/**
 * Aroon: cuánto hace (en % del periodo) del máximo y del mínimo de las últimas `n` + 1 velas. Con una cola de
 * candidatos por lado (tiempo lineal); con empate gana la más reciente, como highestbars y lowestbars de TradingView.
 */
export function aroon(b: Candle[], n: number) {
  const up = nulls(b.length);
  const down = nulls(b.length);
  const hiQ = new Int32Array(b.length);
  const loQ = new Int32Array(b.length);
  let hh = 0, ht = 0, lh = 0, lt = 0;
  for (let i = 0; i < b.length; i++) {
    while (ht > hh && b[hiQ[ht - 1]!]!.h <= b[i]!.h) ht--;
    hiQ[ht++] = i;
    while (lt > lh && b[loQ[lt - 1]!]!.l >= b[i]!.l) lt--;
    loQ[lt++] = i;
    if (hiQ[hh]! < i - n) hh++;
    if (loQ[lh]! < i - n) lh++;
    if (i < n) continue;
    up[i] = (100 * (n - (i - hiQ[hh]!))) / n;
    down[i] = (100 * (n - (i - loQ[lh]!))) / n;
  }
  return { up, down };
}

/** TRIX como TradingView: variación (×10.000) de la triple media exponencial del logaritmo del cierre. */
export function trix(c: number[], n: number): Series {
  const t = emaS(emaS(emaS(c.map(Math.log), n), n), n);
  return t.map((v, i) => (v == null || t[i - 1] == null ? null : 10_000 * (v - t[i - 1]!)));
}

/** Momento: cierre menos el de hace `n` velas. */
export function momentum(c: number[], n: number): Series {
  return c.map((x, i) => (i < n ? null : x - c[i - n]!));
}

/** Oscilador definitivo de Williams: presión compradora frente al rango verdadero en tres plazos (4:2:1). */
export function ultimate(b: Candle[], a: number, m: number, l: number): Series {
  const bp: Series = b.map((x, i) => (i === 0 ? null : x.c - Math.min(x.l, b[i - 1]!.c)));
  const tr: Series = b.map((x, i) => (i === 0 ? null : Math.max(x.h, b[i - 1]!.c) - Math.min(x.l, b[i - 1]!.c)));
  const avg = (n: number) => zip(sumS(bp, n), sumS(tr, n), (p, t) => (t === 0 ? 0 : p / t));
  const [s, md, lg] = [avg(a), avg(m), avg(l)];
  return s.map((x, i) => (x == null || md[i] == null || lg[i] == null ? null : (100 * (4 * x + 2 * md[i]! + lg[i]!)) / 7));
}

/** Canales de Keltner (como TradingView): media exponencial del cierre ± veces el ATR. */
export function keltner(b: Candle[], n: number, mult: number, atrLen: number) {
  const mid = emaS(closes(b), n);
  const range = atr(b, atrLen);
  return { mid, upper: zip(mid, range, (m, r) => m + mult * r), lower: zip(mid, range, (m, r) => m - mult * r) };
}

/**
 * SuperTrend (como `ta.supertrend` de TradingView): bandas del precio medio ± veces el ATR que solo se mueven a
 * favor de la tendencia; la línea va debajo en subida (`up`) y encima en bajada (`down`), con un hueco al girar.
 */
export function supertrend(b: Candle[], factor: number, atrLen: number) {
  const a = atr(b, atrLen);
  const up = nulls(b.length);
  const down = nulls(b.length);
  let prevUpper = 0;
  let prevLower = 0;
  let prevSt: number | null = null;
  let prevAtr: number | null = null;
  for (let i = 0; i < b.length; i++) {
    const x = b[i]!;
    const r = a[i];
    if (r == null) continue;
    const src = (x.h + x.l) / 2;
    const pc = b[i - 1]?.c ?? x.c;
    let upper = src + factor * r;
    let lower = src - factor * r;
    lower = lower > prevLower || pc < prevLower ? lower : prevLower;
    upper = upper < prevUpper || pc > prevUpper ? upper : prevUpper;
    let dir: number;
    if (prevAtr == null) dir = 1;
    else if (prevSt === prevUpper) dir = x.c > upper ? -1 : 1;
    else dir = x.c < lower ? 1 : -1;
    const st = dir === -1 ? lower : upper;
    if (dir === -1) up[i] = st;
    else down[i] = st;
    prevUpper = upper;
    prevLower = lower;
    prevSt = st;
    prevAtr = r;
  }
  return { up, down };
}

/**
 * Día de la sesión de cada vela en la hora de su bolsa. Por el día UTC, la sesión de Sídney o la de después del
 * cierre de Nueva York se partían en dos. Se pregunta una vez por media hora UTC: cada una cuesta un Intl, y las
 * zonas van a horas o medias horas enteras (o a cuartos, pero ahí no cambia el día con la bolsa abierta).
 */
function sessionDays(b: Candle[], tz: string | undefined): string[] {
  const fmt = tz ? new Intl.DateTimeFormat('en-CA', { timeZone: tz, year: 'numeric', month: '2-digit', day: '2-digit' }) : null;
  let hour = '';
  let day = '';
  return b.map((x) => {
    if (!fmt || x.t.length === 10) return x.t.slice(0, 10);
    const k = `${x.t.slice(0, 14)}${x.t[14]! < '3' ? '0' : '3'}`;
    if (k !== hour) { hour = k; day = fmt.format(Date.parse(x.t)); }
    return day;
  });
}

/**
 * VWAP por sesión: precio típico ponderado por volumen, que vuelve a empezar cada día de la bolsa. Una vela sin
 * volumen a mitad de sesión no lo mueve (sigue la cifra); sin volumen desde que abre, nada.
 */
export function vwap(b: Candle[], tz?: string): Series {
  const out = nulls(b.length);
  const days = sessionDays(b, tz);
  let day = '';
  let pv = 0;
  let vol = 0;
  for (let i = 0; i < b.length; i++) {
    const x = b[i]!;
    const d = days[i]!;
    if (d !== day) { day = d; pv = 0; vol = 0; }
    if (x.v != null && x.v > 0) {
      pv += ((x.h + x.l + x.c) / 3) * x.v;
      vol += x.v;
    }
    if (vol > 0) out[i] = pv / vol;
  }
  return out;
}

/** Volumen en balance: suma el volumen de las velas que suben y resta el de las que bajan. */
export function obv(b: Candle[]): Series {
  let acc = 0;
  return b.map((x, i) => {
    if (i > 0) acc += Math.sign(x.c - b[i - 1]!.c) * (x.v ?? 0);
    return acc;
  });
}

/** Índice de flujo de dinero: un RSI del precio típico ponderado por volumen. Sin flujo en la ventana, sin cifra (salía 100). */
export function mfi(b: Candle[], n: number): Series {
  const tp = hlc3(b);
  const pos: Series = b.map((x, i) => (i === 0 ? null : tp[i]! > tp[i - 1]! ? tp[i]! * (x.v ?? 0) : 0));
  const neg: Series = b.map((x, i) => (i === 0 ? null : tp[i]! < tp[i - 1]! ? tp[i]! * (x.v ?? 0) : 0));
  const [up, down] = [sumS(pos, n), sumS(neg, n)];
  return up.map((u, i) => {
    const d = down[i];
    if (u == null || d == null || (u === 0 && d === 0)) return null;
    return d === 0 ? 100 : 100 - 100 / (1 + u / d);
  });
}

/** Chaikin Money Flow: dónde cierra cada vela dentro de su rango, ponderado por volumen, en `n` velas. */
export function cmf(b: Candle[], n: number): Series {
  const ad: Series = b.map((x) => (x.h === x.l ? 0 : (((2 * x.c - x.l - x.h) / (x.h - x.l)) * (x.v ?? 0))));
  return zip(sumS(ad, n), sumS(b.map((x) => x.v ?? 0), n), (a, v) => (v === 0 ? 0 : a / v));
}

/**
 * Desviación típica (poblacional) de las últimas `n` cifras seguidas sin huecos, en tiempo lineal: sumas deslizantes
 * de las diferencias con un valor de referencia, que se recalculan exactas cada `n` velas para que el error de
 * redondeo no se acumule. Una ventana casi plana se calcula entera, que restando sumas quedaría ruido.
 */
function stdevS(v: Series, n: number): Series {
  const out = nulls(v.length);
  let run = 0;
  let ref = 0;
  let s1 = 0;
  let s2 = 0;
  let since = 0;
  const exact = (i: number) => {
    let m = 0;
    for (let j = i - n + 1; j <= i; j++) m += v[j]!;
    m /= n;
    let q = 0;
    for (let j = i - n + 1; j <= i; j++) q += (v[j]! - m) ** 2;
    return Math.sqrt(q / n);
  };
  for (let i = 0; i < v.length; i++) {
    const x = v[i];
    if (x == null) { run = 0; continue; }
    if (++run === 1) { ref = x; s1 = 0; s2 = 0; since = 0; }
    s1 += x - ref;
    s2 += (x - ref) ** 2;
    if (run > n) {
      const o = v[i - n]! - ref;
      s1 -= o;
      s2 -= o * o;
    }
    if (run < n) continue;
    if (++since >= n) {
      // Nueva referencia en la media de la ventana y sumas exactas otra vez.
      ref += s1 / n;
      s1 = 0;
      s2 = 0;
      for (let j = i - n + 1; j <= i; j++) { s1 += v[j]! - ref; s2 += (v[j]! - ref) ** 2; }
      since = 0;
    }
    const m = s1 / n;
    const variance = s2 / n - m * m;
    const mean = ref + m;
    out[i] = variance <= 1e-9 * (mean * mean + 1) ? exact(i) : Math.sqrt(variance);
  }
  return out;
}

/** Media ponderada por volumen de `n` velas. Sin volumen en la ventana, sin cifra (salía 0 y hundía la escala). */
export function vwmaS(b: Candle[], n: number): Series {
  const pv = sumS(b.map((x) => x.c * (x.v ?? 0)), n);
  const vv = sumS(b.map((x) => x.v ?? 0), n);
  return pv.map((a, i) => (a == null || !vv[i] ? null : a / vv[i]!));
}

/** Volatilidad histórica (anualizada, en %): desviación de los rendimientos logarítmicos. */
export function histVol(c: number[], n: number, periods: number): Series {
  const r: Series = c.map((x, i) => (i === 0 || !c[i - 1] ? null : Math.log(x / c[i - 1]!)));
  return stdevS(r, n).map((s) => (s == null ? null : s * Math.sqrt(periods) * 100));
}

/** Índice de fuerza de Elder: variación del cierre por el volumen, suavizada. */
export function elderForce(b: Candle[], n: number): Series {
  return emaS(b.map((x, i) => (i === 0 ? null : (x.c - b[i - 1]!.c) * (x.v ?? 0))), n);
}

/** Oscilador de momento de Chande: subidas menos bajadas entre su suma, de −100 a 100. */
export function chandeMO(c: number[], n: number): Series {
  const up = sumS(c.map((x, i) => (i === 0 ? null : Math.max(0, x - c[i - 1]!))), n);
  const dn = sumS(c.map((x, i) => (i === 0 ? null : Math.max(0, c[i - 1]! - x))), n);
  return zip(up, dn, (u, d) => (u + d === 0 ? 0 : (100 * (u - d)) / (u + d)));
}

/** Oscilador de precio sin tendencia: el cierre menos la media de hace n/2 + 1 velas. */
export function detrended(c: number[], n: number): Series {
  const m = smaS(c, n);
  const back = Math.floor(n / 2) + 1;
  return c.map((x, i) => (m[i - back] == null ? null : x - m[i - back]!));
}

/** Triple exponencial: 3·EMA − 3·EMA(EMA) + EMA(EMA(EMA)). */
export function temaS(v: Series, n: number): Series {
  const e1 = emaS(v, n);
  const e2 = emaS(e1, n);
  const e3 = emaS(e2, n);
  return e1.map((a, i) => (a == null || e2[i] == null || e3[i] == null ? null : 3 * a - 3 * e2[i]! + e3[i]!));
}

/** Media de Arnaud Legoux: pesos en campana de Gauss desplazada hacia las velas recientes. */
export function almaS(v: Series, n: number, offset = 0.85, sigma = 6): Series {
  const m = offset * (n - 1);
  const s = n / sigma;
  const w = Array.from({ length: n }, (_, k) => Math.exp(-((k - m) ** 2) / (2 * s * s)));
  const norm = w.reduce((a, b) => a + b, 0);
  const out = nulls(v.length);
  for (let i = n - 1; i < v.length; i++) {
    let acc = 0;
    let ok = true;
    for (let k = 0; k < n; k++) {
      const x = v[i - n + 1 + k];
      if (x == null) { ok = false; break; }
      acc += w[k]! * x;
    }
    if (ok) out[i] = acc / norm;
  }
  return out;
}

/**
 * Regresión lineal de las últimas `n` cifras, en su último punto (LSMA). En tiempo lineal: al deslizar la ventana
 * cada cifra baja una posición (Σk·y pierde Σy) y la nueva entra en la última; cada `n` velas se recalcula exacta.
 */
export function lsmaS(v: Series, n: number): Series {
  const out = nulls(v.length);
  const sx = (n * (n - 1)) / 2;
  const sxx = ((n - 1) * n * (2 * n - 1)) / 6;
  const den = n * sxx - sx * sx;
  let run = 0;
  let sy = 0;
  let sxy = 0;
  let since = 0;
  for (let i = 0; i < v.length; i++) {
    const y = v[i];
    if (y == null) { run = 0; sy = 0; sxy = 0; since = 0; continue; }
    run++;
    if (run <= n) {
      sxy += (run - 1) * y;
      sy += y;
    } else {
      const old = v[i - n]!;
      sxy += -(sy - old) + (n - 1) * y;
      sy += y - old;
      if (++since >= n) {
        sy = 0;
        sxy = 0;
        for (let k = 0; k < n; k++) { sy += v[i - n + 1 + k]!; sxy += k * v[i - n + 1 + k]!; }
        since = 0;
      }
    }
    if (run < n) continue;
    const slope = den === 0 ? 0 : (n * sxy - sx * sy) / den;
    out[i] = (sy - slope * sx) / n + slope * (n - 1);
  }
  return out;
}

/** Oscilador de precio en porcentaje (PPO): el MACD dividido por la media lenta. */
export function ppo(c: number[], fast: number, slow: number, signal: number) {
  const f = emaS(c, fast);
  const sl = emaS(c, slow);
  const v = zip(f, sl, (a, b) => (b === 0 ? 0 : (100 * (a - b)) / b));
  const sig = emaS(v, signal);
  return { v, signal: sig, hist: zip(v, sig, (a, b) => a - b) };
}

/** Transformada de Fisher de Ehlers sobre el precio medio, con su línea de disparo (el valor anterior). */
export function fisher(b: Candle[], n: number) {
  const m = hl2(b);
  const hi = highest(m, n);
  const lo = lowest(m, n);
  const fish = nulls(b.length);
  let val = 0;
  let prev = 0;
  for (let i = 0; i < b.length; i++) {
    if (hi[i] == null || lo[i] == null) continue;
    const range = hi[i]! - lo[i]! || 1e-9;
    val = 0.66 * ((m[i]! - lo[i]!) / range - 0.5) + 0.67 * val;
    // Como TradingView: lo que pasa de ±0,99 salta a ±0,999.
    if (Math.abs(val) > 0.99) val = 0.999 * Math.sign(val);
    prev = 0.5 * Math.log((1 + val) / (1 - val)) + 0.5 * prev;
    fish[i] = prev;
  }
  return { v: fish, trigger: shift(fish, 1) };
}

/** Indicador Vortex: movimiento hacia arriba y hacia abajo entre el rango verdadero de `n` velas. */
export function vortex(b: Candle[], n: number) {
  const up: Series = b.map((x, i) => (i === 0 ? null : Math.abs(x.h - b[i - 1]!.l)));
  const dn: Series = b.map((x, i) => (i === 0 ? null : Math.abs(x.l - b[i - 1]!.h)));
  const tr = sumS(trueRange(b), n);
  return { plus: zip(sumS(up, n), tr, (a, t) => (t === 0 ? 0 : a / t)), minus: zip(sumS(dn, n), tr, (a, t) => (t === 0 ? 0 : a / t)) };
}

/** Curva de Coppock: media ponderada de la suma de dos tasas de cambio. */
export function coppock(c: number[], wl: number, longR: number, shortR: number): Series {
  return wmaS(zip(roc(c, longR), roc(c, shortR), (a, z) => a + z), wl);
}

/** Know Sure Thing: cuatro tasas de cambio suavizadas y ponderadas 1 a 4, con su señal. */
export function kst(c: number[], sig: number) {
  const parts = ([[10, 10], [15, 10], [20, 10], [30, 15]] as const).map(([r, m]) => smaS(roc(c, r), m));
  const v: Series = c.map((_, i) => (parts.some((q) => q[i] == null) ? null : parts.reduce((acc, q, k) => acc + q[i]! * (k + 1), 0)));
  return { v, signal: smaS(v, sig) };
}

/** Índice de choppiness: 100 si el precio va de lado, cerca de 0 si tiene tendencia. */
export function choppiness(b: Candle[], n: number): Series {
  // Con periodo 1 el divisor log10(1) es 0: TradingView no da cifra (antes salía Infinity o NaN y llegaba al gráfico).
  if (n < 2) return nulls(b.length);
  const tr = sumS(trueRange(b), n);
  const hi = highest(b.map((x) => x.h), n);
  const lo = lowest(b.map((x) => x.l), n);
  return tr.map((t, i) => (t == null || hi[i] == null || lo[i] == null || hi[i] === lo[i] ? null : (100 * Math.log10(t / (hi[i]! - lo[i]!))) / Math.log10(n)));
}

/** Índice de vigor relativo: dónde cierra la vela respecto a su apertura frente a su rango, con su señal. */
export function rvi(b: Candle[], n: number) {
  const sym = (f: (x: Candle) => number): Series =>
    b.map((_, i) => (i < 3 ? null : (f(b[i]!) + 2 * f(b[i - 1]!) + 2 * f(b[i - 2]!) + f(b[i - 3]!)) / 6));
  const v = zip(sumS(sym((x) => x.c - x.o), n), sumS(sym((x) => x.h - x.l), n), (a, d) => (d === 0 ? 0 : a / d));
  const signal: Series = v.map((_, i) => (i < 3 || [0, 1, 2, 3].some((k) => v[i - k] == null) ? null : (v[i]! + 2 * v[i - 1]! + 2 * v[i - 2]! + v[i - 3]!) / 6));
  return { v, signal };
}

/** Índice de masa de Dorsey: suma de la relación entre dos medias del rango. Más de 27 avisa de giro. */
export function massIndex(b: Candle[], n: number, sum: number): Series {
  const e1 = emaS(b.map((x) => x.h - x.l), n);
  const e2 = emaS(e1, n);
  return sumS(zip(e1, e2, (a, z) => (z === 0 ? 1 : a / z)), sum);
}

/** Índice de fuerza verdadera (TSI): la variación del cierre doblemente suavizada, entre su valor absoluto. */
export function tsi(c: number[], long: number, short: number, sig: number) {
  const pc: Series = c.map((x, i) => (i === 0 ? null : x - c[i - 1]!));
  const num = emaS(emaS(pc, long), short);
  const den = emaS(emaS(pc.map((x) => (x == null ? null : Math.abs(x))), long), short);
  const v = zip(num, den, (a, d) => (d === 0 ? 0 : (100 * a) / d));
  return { v, signal: emaS(v, sig) };
}

/** Acumulación/distribución: suma acumulada del volumen según dónde cierra la vela en su rango. */
export function accDist(b: Candle[]): Series {
  let acc = 0;
  return b.map((x) => (acc += x.h === x.l ? 0 : (((2 * x.c - x.l - x.h) / (x.h - x.l)) * (x.v ?? 0))));
}

/** Facilidad de movimiento: cuánto se mueve el precio medio por cada unidad de volumen. */
export function easeOfMovement(b: Candle[], n: number, div: number): Series {
  const m = hl2(b);
  return smaS(b.map((x, i) => (i === 0 || !x.v ? null : (div * (m[i]! - m[i - 1]!) * (x.h - x.l)) / x.v)), n);
}

/** Tendencia precio-volumen: suma acumulada del volumen por la variación porcentual del cierre. */
export function priceVolumeTrend(b: Candle[]): Series {
  let acc = 0;
  return b.map((x, i) => (i === 0 || !b[i - 1]!.c ? null : (acc += ((x.c - b[i - 1]!.c) / b[i - 1]!.c) * (x.v ?? 0))));
}

/** Índice de úlcera: profundidad y duración de las caídas desde el máximo de `n` velas. */
export function ulcer(c: number[], n: number): Series {
  const hi = highest(c, n);
  const dd2: Series = c.map((x, i) => (hi[i] == null || hi[i] === 0 ? null : (100 * (x - hi[i]!) / hi[i]!) ** 2));
  return smaS(dd2, n).map((m) => (m == null ? null : Math.sqrt(m)));
}

// --- Catálogo --------------------------------------------------------------------------------------

const P = (key: string, label: string, def: number, min = 1, max = 500, step = 1): ParamDef => ({ key, label, def, min, max, step });
const period = (def: number) => P('n', 'Periodo', def);
const avg = (kind: IndKind, short: string, name: string, f: (v: Series, n: number) => Series, def: number): IndicatorDef => ({
  kind, short, name, group: 'medias', pane: 'price', params: [period(def)], lines: [{ key: 'v', label: short, width: 1 }],
  compute: (b, p) => ({ v: f(closes(b), p.n!) }),
});
const SIGNAL = '#ff6d00';
/** Verde y rojo de las líneas que van en el sentido de la tendencia (SuperTrend, +DI y −DI, Aroon). */
const UP = '#22ab94';
const DOWN = '#f23645';

export const INDICATOR_DEFS: Record<IndKind, IndicatorDef> = {
  sma: avg('sma', 'SMA', 'Media simple', smaS, 20),
  ema: avg('ema', 'EMA', 'Media exponencial', emaS, 20),
  wma: avg('wma', 'WMA', 'Media ponderada', wmaS, 20),
  hma: avg('hma', 'HMA', 'Media de Hull', hmaS, 21),
  dema: avg('dema', 'DEMA', 'Media exponencial doble', demaS, 20),
  smma: avg('smma', 'SMMA', 'Media móvil suavizada', (v, n) => emaS(v, n, 1 / n), 7),
  tema: avg('tema', 'TEMA', 'Media exponencial triple', temaS, 9),
  lsma: avg('lsma', 'LSMA', 'Media de mínimos cuadrados (regresión lineal)', lsmaS, 25),
  alma: {
    kind: 'alma', short: 'ALMA', name: 'Media de Arnaud Legoux', group: 'medias', pane: 'price',
    params: [period(9), P('bias', 'Desplazamiento de la campana', 0.85, 0, 1, 0.01), P('sig', 'Sigma', 6, 1, 50, 0.5)],
    lines: [{ key: 'v', label: 'ALMA', width: 1 }],
    compute: (b, p) => ({ v: almaS(closes(b), p.n!, p.bias!, p.sig!) }),
  },
  envelope: {
    kind: 'envelope', short: 'Env', name: 'Envolvente', group: 'bandas', pane: 'price',
    params: [period(20), P('k', 'Porcentaje', 10, 0.1, 50, 0.1)],
    lines: [{ key: 'upper', label: 'Sup.', color: '#F23645' }, { key: 'mid', label: 'Base', color: '#FF6D00' }, { key: 'lower', label: 'Inf.', color: '#2962FF' }],
    fill: { a: 'upper', b: 'lower', up: 'rgba(33, 150, 243, 0.05)', down: 'rgba(33, 150, 243, 0.05)' },
    compute: (b, p) => {
      const mid = smaS(closes(b), p.n!);
      return { mid, upper: mid.map((m) => (m == null ? null : m * (1 + p.k! / 100))), lower: mid.map((m) => (m == null ? null : m * (1 - p.k! / 100))) };
    },
  },
  vwma: {
    kind: 'vwma', short: 'VWMA', name: 'Media ponderada por volumen', group: 'medias', pane: 'price',
    params: [period(20)], lines: [{ key: 'v', label: 'VWMA', width: 1 }],
    compute: (b, p) => ({ v: vwmaS(b, p.n!) }),
  },
  bb: {
    kind: 'bb', short: 'BB', name: 'Bandas de Bollinger', group: 'bandas', pane: 'price',
    params: [period(20), P('k', 'Desviaciones', 2, 0.5, 5, 0.1)],
    // Colores de TradingView: base azul, superior roja, inferior verde y un relleno azul muy tenue.
    lines: [{ key: 'upper', label: 'Sup.', color: '#F23645' }, { key: 'mid', label: 'Base', color: '#2962FF' }, { key: 'lower', label: 'Inf.', color: '#089981' }],
    fill: { a: 'upper', b: 'lower', up: 'rgba(33, 150, 243, 0.05)', down: 'rgba(33, 150, 243, 0.05)' },
    compute: (b, p) => bollinger(closes(b), p.n!, p.k!),
  },
  bbp: {
    kind: 'bbp', short: '%B', name: 'Bandas de Bollinger %B', group: 'bandas', pane: 'sub',
    params: [period(20), P('k', 'Desviaciones', 2, 0.5, 5, 0.1)], lines: [{ key: 'v', label: '%B', width: 1 }], levels: [0, 1], precision: 2,
    compute: (b, p) => {
      const { upper, lower } = bollinger(closes(b), p.n!, p.k!);
      return { v: b.map((x, i) => (upper[i] == null || lower[i] == null || upper[i] === lower[i] ? null : (x.c - lower[i]!) / (upper[i]! - lower[i]!))) };
    },
  },
  bbw: {
    kind: 'bbw', short: 'BBW', name: 'Ancho de las bandas de Bollinger', group: 'bandas', pane: 'sub',
    params: [period(20), P('k', 'Desviaciones', 2, 0.5, 5, 0.1)], lines: [{ key: 'v', label: 'BBW', width: 1 }], precision: 4,
    compute: (b, p) => {
      const { upper, lower, mid } = bollinger(closes(b), p.n!, p.k!);
      return { v: b.map((_, i) => (upper[i] == null || lower[i] == null || !mid[i] ? null : (upper[i]! - lower[i]!) / mid[i]!)) };
    },
  },
  donchian: {
    kind: 'donchian', short: 'DC', name: 'Canal de Donchian', group: 'bandas', pane: 'price',
    params: [period(20)],
    lines: [{ key: 'upper', label: 'Sup.' }, { key: 'mid', label: 'Media', style: 'dashed' }, { key: 'lower', label: 'Inf.' }],
    fill: { a: 'upper', b: 'lower' },
    compute: (b, p) => donchian(b, p.n!),
  },
  ichimoku: {
    kind: 'ichimoku', short: 'Ichimoku', name: 'Nube de Ichimoku', group: 'bandas', pane: 'price',
    params: [P('t', 'Tenkan', 9), P('k', 'Kijun', 26), P('s', 'Senkou B', 52)],
    lines: [
      { key: 'tenkan', label: 'Tenkan' },
      { key: 'kijun', label: 'Kijun', color: '#b71c1c' },
      { key: 'spanA', label: 'Span A', color: '#43a047' },
      { key: 'spanB', label: 'Span B', color: '#e53935' },
      { key: 'chikou', label: 'Chikou', color: '#9c27b0', style: 'dashed' },
    ],
    fill: { a: 'spanA', b: 'spanB', up: 'rgba(67, 160, 71, 0.14)', down: 'rgba(229, 57, 53, 0.14)' },
    compute: (b, p) => ichimoku(b, p.t!, p.k!, p.s!),
  },
  psar: {
    kind: 'psar', short: 'SAR', name: 'Parabólico SAR', group: 'bandas', pane: 'price',
    params: [P('step', 'Paso', 0.02, 0.001, 0.5, 0.001), P('max', 'Máximo', 0.2, 0.01, 1, 0.01)],
    lines: [{ key: 'v', label: 'SAR', style: 'dots' }],
    compute: (b, p) => ({ v: psar(b, p.step!, p.max!) }),
  },
  keltner: {
    kind: 'keltner', short: 'KC', name: 'Canales de Keltner', group: 'bandas', pane: 'price',
    params: [period(20), P('mult', 'Múltiplo', 2, 0.1, 10, 0.1), P('atr', 'ATR', 10)],
    lines: [{ key: 'upper', label: 'Sup.' }, { key: 'mid', label: 'Media', style: 'dashed' }, { key: 'lower', label: 'Inf.' }],
    fill: { a: 'upper', b: 'lower' },
    compute: (b, p) => keltner(b, p.n!, p.mult!, p.atr!),
  },
  supertrend: {
    kind: 'supertrend', short: 'SuperTrend', name: 'SuperTrend', group: 'bandas', pane: 'price',
    params: [P('factor', 'Factor', 3, 0.1, 20, 0.1), P('atr', 'ATR', 10)],
    lines: [{ key: 'up', label: 'Alcista', color: UP, width: 1 }, { key: 'down', label: 'Bajista', color: DOWN, width: 1 }],
    compute: (b, p) => supertrend(b, p.factor!, p.atr!),
  },
  vwap: {
    kind: 'vwap', short: 'VWAP', name: 'VWAP (precio medio ponderado por volumen, por sesión)', group: 'bandas', pane: 'price',
    params: [], lines: [{ key: 'v', label: 'VWAP', width: 1 }],
    compute: (b, _p, tz) => ({ v: vwap(b, tz) }),
  },
  rsi: {
    kind: 'rsi', short: 'RSI', name: 'Índice de fuerza relativa', group: 'osciladores', pane: 'sub',
    params: [period(14), P('ma', 'Media del RSI', 14)],
    // Como el RSI de TradingView: con su media (amarilla) encima.
    lines: [{ key: 'v', label: 'RSI', width: 1 }, { key: 'ma', label: 'Media', color: '#F7C548' }],
    levels: [30, 50, 70], band: [30, 70], range: [0, 100], precision: 2,
    compute: (b, p) => {
      const v = rsi(closes(b), p.n!);
      return { v, ma: smaS(v, p.ma!) };
    },
  },
  macd: {
    kind: 'macd', short: 'MACD', name: 'MACD', group: 'osciladores', pane: 'sub',
    params: [P('fast', 'Rápida', 12), P('slow', 'Lenta', 26), P('signal', 'Señal', 9)],
    lines: [{ key: 'hist', label: 'Hist.', style: 'histogram' }, { key: 'macd', label: 'MACD', width: 1 }, { key: 'signal', label: 'Señal', color: SIGNAL }],
    levels: [0],
    compute: (b, p) => macd(closes(b), p.fast!, p.slow!, p.signal!),
  },
  stoch: {
    kind: 'stoch', short: 'Estoc.', name: 'Estocástico', group: 'osciladores', pane: 'sub',
    params: [period(14), P('smooth', 'Suavizado %K', 3), P('d', '%D', 3)],
    lines: [{ key: 'k', label: '%K', width: 1 }, { key: 'd', label: '%D', color: SIGNAL }], levels: [20, 80], range: [0, 100], precision: 2,
    compute: (b, p) => stochastic(b, p.n!, p.smooth!, p.d!),
  },
  cci: {
    kind: 'cci', short: 'CCI', name: 'Índice del canal de materias primas', group: 'osciladores', pane: 'sub',
    params: [period(20)], lines: [{ key: 'v', label: 'CCI', width: 1 }], levels: [-100, 100], precision: 1,
    compute: (b, p) => ({ v: cci(b, p.n!) }),
  },
  willr: {
    kind: 'willr', short: '%R', name: 'Williams %R', group: 'osciladores', pane: 'sub',
    params: [period(14)], lines: [{ key: 'v', label: '%R', width: 1 }], levels: [-80, -20], range: [-100, 0], precision: 2,
    compute: (b, p) => ({ v: williamsR(b, p.n!) }),
  },
  roc: {
    kind: 'roc', short: 'ROC', name: 'Tasa de cambio', group: 'osciladores', pane: 'sub',
    params: [period(12)], lines: [{ key: 'v', label: 'ROC', width: 1 }], levels: [0], precision: 2,
    compute: (b, p) => ({ v: roc(closes(b), p.n!) }),
  },
  ao: {
    kind: 'ao', short: 'AO', name: 'Awesome Oscillator', group: 'osciladores', pane: 'sub',
    params: [P('fast', 'Rápida', 5), P('slow', 'Lenta', 34)],
    lines: [{ key: 'v', label: 'AO', style: 'histogram', tone: 'rise' }], levels: [0],
    compute: (b, p) => ({ v: awesome(b, p.fast!, p.slow!) }),
  },
  stochrsi: {
    kind: 'stochrsi', short: 'RSI estoc.', name: 'RSI estocástico', group: 'osciladores', pane: 'sub',
    params: [P('rsi', 'RSI', 14), P('n', 'Estocástico', 14), P('k', '%K', 3), P('d', '%D', 3)],
    lines: [{ key: 'k', label: '%K', width: 1 }, { key: 'd', label: '%D', color: SIGNAL }], levels: [20, 80], range: [0, 100], precision: 2,
    compute: (b, p) => stochRsi(closes(b), p.rsi!, p.n!, p.k!, p.d!),
  },
  adx: {
    kind: 'adx', short: 'DMI', name: 'ADX y DMI (fuerza y dirección de la tendencia)', group: 'osciladores', pane: 'sub',
    params: [P('di', 'DI', 14), P('adx', 'Suavizado ADX', 14)],
    lines: [{ key: 'adx', label: 'ADX', width: 1 }, { key: 'plus', label: '+DI', color: UP }, { key: 'minus', label: '−DI', color: DOWN }],
    levels: [25], precision: 2,
    compute: (b, p) => dmi(b, p.di!, p.adx!),
  },
  aroon: {
    kind: 'aroon', short: 'Aroon', name: 'Aroon', group: 'osciladores', pane: 'sub',
    params: [period(14)], lines: [{ key: 'up', label: 'Arriba', color: UP, width: 1 }, { key: 'down', label: 'Abajo', color: DOWN, width: 1 }],
    range: [0, 100], precision: 2,
    compute: (b, p) => aroon(b, p.n!),
  },
  trix: {
    kind: 'trix', short: 'TRIX', name: 'TRIX', group: 'osciladores', pane: 'sub',
    params: [period(18)], lines: [{ key: 'v', label: 'TRIX', width: 1 }], levels: [0], precision: 3,
    compute: (b, p) => ({ v: trix(closes(b), p.n!) }),
  },
  mom: {
    kind: 'mom', short: 'Mom', name: 'Momento', group: 'osciladores', pane: 'sub',
    params: [period(10)], lines: [{ key: 'v', label: 'Momento', width: 1 }], levels: [0],
    compute: (b, p) => ({ v: momentum(closes(b), p.n!) }),
  },
  uo: {
    kind: 'uo', short: 'UO', name: 'Oscilador definitivo', group: 'osciladores', pane: 'sub',
    params: [P('a', 'Corto', 7), P('m', 'Medio', 14), P('l', 'Largo', 28)],
    lines: [{ key: 'v', label: 'UO', width: 1 }], levels: [30, 70], range: [0, 100], precision: 2,
    compute: (b, p) => ({ v: ultimate(b, p.a!, p.m!, p.l!) }),
  },
  hv: {
    kind: 'hv', short: 'HV', name: 'Volatilidad histórica', group: 'volatilidad', pane: 'sub',
    params: [period(10), { ...P('y', 'Velas al año', 252, 1, 100000), auto: true }], lines: [{ key: 'v', label: 'HV', width: 1 }], precision: 2,
    compute: (b, p) => ({ v: histVol(closes(b), p.n!, p.y!) }),
  },
  cmo: {
    kind: 'cmo', short: 'CMO', name: 'Oscilador de momento de Chande', group: 'osciladores', pane: 'sub',
    params: [period(9)], lines: [{ key: 'v', label: 'CMO', width: 1 }], levels: [-50, 0, 50], precision: 2,
    compute: (b, p) => ({ v: chandeMO(closes(b), p.n!) }),
  },
  dpo: {
    kind: 'dpo', short: 'DPO', name: 'Oscilador de precio sin tendencia', group: 'osciladores', pane: 'sub',
    params: [period(21)], lines: [{ key: 'v', label: 'DPO', width: 1 }], levels: [0],
    compute: (b, p) => ({ v: detrended(closes(b), p.n!) }),
  },
  ppo: {
    kind: 'ppo', short: 'PPO', name: 'Oscilador de precio en porcentaje', group: 'osciladores', pane: 'sub',
    params: [P('fast', 'Rápida', 12), P('slow', 'Lenta', 26), P('sig', 'Señal', 9)], levels: [0], precision: 2,
    lines: [{ key: 'hist', label: 'Hist.', style: 'histogram' }, { key: 'v', label: 'PPO', width: 1, color: '#2962FF' }, { key: 'signal', label: 'Señal', width: 1, color: SIGNAL }],
    compute: (b, p) => ppo(closes(b), p.fast!, p.slow!, p.sig!),
  },
  fisher: {
    kind: 'fisher', short: 'Fisher', name: 'Transformada de Fisher', group: 'osciladores', pane: 'sub',
    params: [period(9)], levels: [-1.5, -0.75, 0, 0.75, 1.5], precision: 2,
    lines: [{ key: 'v', label: 'Fisher', width: 1, color: '#2962FF' }, { key: 'trigger', label: 'Disparo', width: 1, color: SIGNAL }],
    compute: (b, p) => fisher(b, p.n!),
  },
  vortex: {
    kind: 'vortex', short: 'VI', name: 'Indicador Vortex', group: 'osciladores', pane: 'sub',
    params: [period(14)], precision: 3,
    lines: [{ key: 'plus', label: 'VI+', width: 1, color: '#2962FF' }, { key: 'minus', label: 'VI−', width: 1, color: '#E91E63' }],
    compute: (b, p) => vortex(b, p.n!),
  },
  coppock: {
    kind: 'coppock', short: 'Coppock', name: 'Curva de Coppock', group: 'osciladores', pane: 'sub',
    params: [P('wl', 'Media ponderada', 10), P('lr', 'ROC largo', 14), P('sr', 'ROC corto', 11)], levels: [0], precision: 2,
    lines: [{ key: 'v', label: 'Coppock', width: 1 }],
    compute: (b, p) => ({ v: coppock(closes(b), p.wl!, p.lr!, p.sr!) }),
  },
  kst: {
    kind: 'kst', short: 'KST', name: 'Know Sure Thing', group: 'osciladores', pane: 'sub',
    params: [P('sig', 'Señal', 9)], levels: [0], precision: 2,
    lines: [{ key: 'v', label: 'KST', width: 1, color: '#089981' }, { key: 'signal', label: 'Señal', width: 1, color: '#F23645' }],
    compute: (b, p) => kst(closes(b), p.sig!),
  },
  bop: {
    kind: 'bop', short: 'BOP', name: 'Equilibrio de poder', group: 'osciladores', pane: 'sub',
    params: [period(14)], levels: [0], range: [-1, 1], precision: 3,
    lines: [{ key: 'v', label: 'BOP', style: 'histogram' }],
    compute: (b, p) => ({ v: smaS(b.map((x) => (x.h === x.l ? 0 : (x.c - x.o) / (x.h - x.l))), p.n!) }),
  },
  chop: {
    kind: 'chop', short: 'CHOP', name: 'Índice de choppiness', group: 'volatilidad', pane: 'sub',
    params: [period(14)], levels: [38.2, 61.8], range: [0, 100], precision: 2,
    lines: [{ key: 'v', label: 'CHOP', width: 1 }],
    compute: (b, p) => ({ v: choppiness(b, p.n!) }),
  },
  rvi: {
    kind: 'rvi', short: 'RVGI', name: 'Índice de vigor relativo', group: 'osciladores', pane: 'sub',
    params: [period(10)], levels: [0], precision: 3,
    lines: [{ key: 'v', label: 'RVGI', width: 1, color: '#089981' }, { key: 'signal', label: 'Señal', width: 1, color: '#F23645' }],
    compute: (b, p) => rvi(b, p.n!),
  },
  mass: {
    kind: 'mass', short: 'MI', name: 'Índice de masa', group: 'volatilidad', pane: 'sub',
    params: [P('n', 'Media del rango', 9), P('sum', 'Suma', 25)], levels: [26.5, 27], precision: 2,
    lines: [{ key: 'v', label: 'MI', width: 1 }],
    compute: (b, p) => ({ v: massIndex(b, p.n!, p.sum!) }),
  },
  elderray: {
    kind: 'elderray', short: 'Elder', name: 'Poder alcista y bajista (Elder Ray)', group: 'osciladores', pane: 'sub',
    params: [period(13)], levels: [0],
    lines: [{ key: 'bull', label: 'Alcista', style: 'histogram', color: UP }, { key: 'bear', label: 'Bajista', style: 'histogram', color: DOWN }],
    compute: (b, p) => {
      const e = emaS(closes(b), p.n!);
      return { bull: b.map((x, i) => (e[i] == null ? null : x.h - e[i]!)), bear: b.map((x, i) => (e[i] == null ? null : x.l - e[i]!)) };
    },
  },
  tsi: {
    kind: 'tsi', short: 'TSI', name: 'Índice de fuerza verdadera', group: 'osciladores', pane: 'sub',
    params: [P('long', 'Larga', 25), P('short', 'Corta', 13), P('sig', 'Señal', 13)], levels: [0], precision: 2,
    lines: [{ key: 'v', label: 'TSI', width: 1, color: '#2962FF' }, { key: 'signal', label: 'Señal', width: 1, color: '#E91E63' }],
    compute: (b, p) => tsi(closes(b), p.long!, p.short!, p.sig!),
  },
  stdev: {
    kind: 'stdev', short: 'Desv.', name: 'Desviación típica', group: 'volatilidad', pane: 'sub',
    params: [period(20)], lines: [{ key: 'v', label: 'Desv.', width: 1 }],
    compute: (b, p) => ({ v: stdevS(closes(b), p.n!) }),
  },
  ulcer: {
    kind: 'ulcer', short: 'UI', name: 'Índice de úlcera', group: 'volatilidad', pane: 'sub',
    params: [period(14)], precision: 2, lines: [{ key: 'v', label: 'UI', width: 1 }],
    compute: (b, p) => ({ v: ulcer(closes(b), p.n!) }),
  },
  atr: {
    kind: 'atr', short: 'ATR', name: 'Rango verdadero medio', group: 'volatilidad', pane: 'sub',
    params: [period(14)], lines: [{ key: 'v', label: 'ATR', width: 1 }],
    compute: (b, p) => ({ v: atr(b, p.n!) }),
  },
  volume: {
    kind: 'volume', short: 'Vol', name: 'Volumen', group: 'volumen', pane: 'price', format: 'volume', overlay: true,
    params: [P('n', 'Media', 20)],
    // Como en TradingView: solo las barras; la media existe pero va apagada.
    lines: [{ key: 'v', label: 'Volumen', style: 'histogram', tone: 'candle' }, { key: 'ma', label: 'Media', width: 1, color: '#2962FF', off: true }],
    compute: (b, p) => {
      const v = b.map((c) => c.v ?? null);
      return { v, ma: smaS(v, p.n!) };
    },
  },
  obv: {
    kind: 'obv', short: 'OBV', name: 'Volumen en balance (OBV)', group: 'volumen', pane: 'sub', format: 'volume',
    params: [], lines: [{ key: 'v', label: 'OBV', width: 1 }],
    compute: (b) => ({ v: obv(b) }),
  },
  mfi: {
    kind: 'mfi', short: 'MFI', name: 'Índice de flujo de dinero (MFI)', group: 'volumen', pane: 'sub',
    params: [period(14)], lines: [{ key: 'v', label: 'MFI', width: 1 }], levels: [20, 80], range: [0, 100], precision: 2,
    compute: (b, p) => ({ v: mfi(b, p.n!) }),
  },
  efi: {
    kind: 'efi', short: 'EFI', name: 'Índice de fuerza de Elder', group: 'volumen', pane: 'sub', format: 'volume',
    params: [period(13)], lines: [{ key: 'v', label: 'EFI', width: 1 }], levels: [0],
    compute: (b, p) => ({ v: elderForce(b, p.n!) }),
  },
  vpvr: {
    kind: 'vpvr', short: 'VRVP', name: 'Perfil de volumen del rango visible', group: 'volumen', pane: 'price',
    params: [P('rows', 'Filas', 24, 4, 200), P('va', 'Área de valor (%)', 70, 10, 100), P('w', 'Ancho (%)', 30, 5, 80)],
    // Sin líneas: lo pinta su primitiva (barras horizontales a la derecha, con el POC y el área de valor).
    lines: [],
    compute: () => ({}),
  },
  ad: {
    kind: 'ad', short: 'A/D', name: 'Acumulación/distribución', group: 'volumen', pane: 'sub', format: 'volume',
    params: [], lines: [{ key: 'v', label: 'A/D', width: 1 }],
    compute: (b) => ({ v: accDist(b) }),
  },
  eom: {
    kind: 'eom', short: 'EOM', name: 'Facilidad de movimiento', group: 'volumen', pane: 'sub',
    params: [period(14), P('div', 'Divisor', 10000, 1, 1e9)], levels: [0], precision: 3,
    lines: [{ key: 'v', label: 'EOM', width: 1 }],
    compute: (b, p) => ({ v: easeOfMovement(b, p.n!, p.div!) }),
  },
  pvt: {
    kind: 'pvt', short: 'PVT', name: 'Tendencia precio-volumen', group: 'volumen', pane: 'sub', format: 'volume',
    params: [], lines: [{ key: 'v', label: 'PVT', width: 1 }],
    compute: (b) => ({ v: priceVolumeTrend(b) }),
  },
  vo: {
    kind: 'vo', short: 'VO', name: 'Oscilador de volumen', group: 'volumen', pane: 'sub',
    params: [P('fast', 'Rápida', 5), P('slow', 'Lenta', 10)], levels: [0], precision: 2,
    lines: [{ key: 'v', label: 'VO', width: 1 }],
    compute: (b, p) => {
      const v = b.map((x) => x.v ?? null);
      return { v: zip(emaS(v, p.fast!), emaS(v, p.slow!), (a, z) => (z === 0 ? 0 : (100 * (a - z)) / z)) };
    },
  },
  cmf: {
    kind: 'cmf', short: 'CMF', name: 'Chaikin Money Flow', group: 'volumen', pane: 'sub',
    params: [period(20)], lines: [{ key: 'v', label: 'CMF', width: 1 }], levels: [0], precision: 3,
    compute: (b, p) => ({ v: cmf(b, p.n!) }),
  },
};

// --- Fuente y desplazamiento (entradas de TradingView) ---------------------------------------------

/** Fuentes de precio que admiten las medias y los osciladores de cierre, como en TradingView. */
export const SOURCES = ['Cierre', 'Apertura', 'Máximo', 'Mínimo', '(M+m)/2', '(M+m+C)/3', '(A+M+m+C)/4'];
const sourceOf = (b: Candle, k: number) =>
  [b.c, b.o, b.h, b.l, (b.h + b.l) / 2, (b.h + b.l + b.c) / 3, (b.o + b.h + b.l + b.c) / 4][k] ?? b.c;
/** Indicadores calculados sobre el cierre: aceptan otra fuente. */
export const SOURCE_KINDS: IndKind[] = ['sma', 'ema', 'wma', 'hma', 'dema', 'smma', 'tema', 'alma', 'lsma', 'envelope', 'bb', 'rsi', 'macd', 'ppo', 'roc', 'trix', 'mom', 'cmo', 'dpo', 'coppock', 'kst', 'tsi', 'stdev'];
/** Indicadores que se pueden desplazar velas a la derecha o a la izquierda. */
const OFFSET_KINDS: IndKind[] = ['sma', 'ema', 'wma', 'hma', 'dema', 'smma', 'tema', 'alma', 'lsma', 'envelope', 'vwma', 'bb', 'donchian', 'keltner', 'vwap'];
const SRC: ParamDef = { key: 'src', label: 'Fuente', def: 0, min: 0, max: SOURCES.length - 1, options: SOURCES };
const OFF: ParamDef = { key: 'off', label: 'Desplazamiento', def: 0, min: -200, max: 200 };
/** Corre una serie `k` velas (a la derecha si es positivo), como el «Offset» de TradingView. */
export function offsetSeries(v: Series, k: number): Series {
  if (!k) return v;
  if (k > 0) return [...new Array<number | null>(k).fill(null), ...v];
  return v.slice(-k);
}
for (const kind of SOURCE_KINDS) {
  const def = INDICATOR_DEFS[kind];
  const compute = def.compute;
  def.params = [...def.params, SRC];
  def.compute = (b, p) => compute(p.src ? b.map((x) => ({ ...x, c: sourceOf(x, p.src!) })) : b, p);
}
for (const kind of OFFSET_KINDS) {
  const def = INDICATOR_DEFS[kind];
  const compute = def.compute;
  def.params = [...def.params, OFF];
  def.compute = (b, p, tz) => Object.fromEntries(Object.entries(compute(b, p, tz)).map(([k, v]) => [k, offsetSeries(v, p.off ?? 0)]));
}

/** Indicadores que necesitan volumen: sin él (fondos, algunas fuentes) no se ofrecen ni se pintan. */
export const NEEDS_VOLUME = new Set<IndKind>(['volume', 'obv', 'mfi', 'cmf', 'vwap', 'vwma', 'efi', 'vpvr', 'ad', 'eom', 'pvt', 'vo']);

/** Hay volumen que pintar: alguna vela trae títulos negociados. */
export const hasVolume = (bars: Candle[]) => bars.some((b) => b.v != null && b.v > 0);

/** 18.612.987 → «18,61 M». */
const COMPACT = new Intl.NumberFormat('es-ES', { notation: 'compact', maximumFractionDigits: 2 });
export const fmtVolume = (v: number) => COMPACT.format(v);

export const IND_COLORS = ['#f6a609', '#2962ff', '#e040fb', '#00bcd4', '#43a047', '#ef5350', '#8d6e63'];

/**
 * Color con el que TradingView añade cada indicador. El primero de cada tipo sale con él; si ya hay otro igual
 * (dos medias), el siguiente toma uno de la paleta para que se distingan.
 */
export const TV_COLORS: Partial<Record<IndKind, string>> = {
  sma: '#2962FF', ema: '#2962FF', wma: '#2962FF', hma: '#2962FF', dema: '#2962FF', bb: '#2962FF', donchian: '#2962FF',
  ichimoku: '#2962FF', psar: '#2962FF', keltner: '#2962FF', vwap: '#2962FF', rsi: '#7E57C2', macd: '#2962FF',
  stoch: '#2962FF', cci: '#2962FF', willr: '#7E57C2', roc: '#2962FF', stochrsi: '#2962FF', adx: '#FF5252',
  trix: '#F23645', mom: '#2962FF', uo: '#F23645', atr: '#B71C1C', obv: '#2962FF', mfi: '#7E57C2', cmf: '#43A047',
  volume: '#2962FF', smma: '#2962FF', vwma: '#2962FF', bbp: '#22AB94', bbw: '#138484', hv: '#2196F3', efi: '#F23645', cmo: '#2962FF', dpo: '#43A047',
  tema: '#2962FF', alma: '#2962FF', lsma: '#2962FF', coppock: '#2962FF', bop: '#F23645', chop: '#2962FF', mass: '#2962FF',
  stdev: '#089981', ulcer: '#2962FF', ad: '#999915', eom: '#43A047', pvt: '#2962FF', vo: '#2962FF',
};

export const defaultParams = (kind: IndKind) =>
  Object.fromEntries(INDICATOR_DEFS[kind].params.map((p) => [p.key, p.def]));

/** Valor admisible de un parámetro: dentro de sus límites y, si cuenta velas, entero (con 14,5 no sale ninguna cifra). */
export function cleanParam(p: ParamDef, v: number): number {
  const x = Math.min(p.max, Math.max(p.min, v));
  return Number.isInteger(p.step ?? 1) ? Math.round(x) : x;
}

/**
 * Indicador guardado en el navegador, validado. Acepta el formato antiguo de las medias
 * (`{ kind: 'sma', period: 20 }`) y completa o recorta los parámetros fuera de rango.
 */
export function normalizeIndicator(v: unknown): Indicator | null {
  if (!v || typeof v !== 'object') return null;
  const o = v as Record<string, unknown>;
  const def = typeof o.kind === 'string' ? INDICATOR_DEFS[o.kind as IndKind] : undefined;
  if (!def || typeof o.id !== 'string' || typeof o.color !== 'string') return null;
  const raw = (o.params && typeof o.params === 'object' ? o.params : { n: o.period }) as Record<string, unknown>;
  const params = Object.fromEntries(
    def.params.map((p) => {
      const x = Number(raw[p.key]);
      return [p.key, Number.isFinite(x) ? cleanParam(p, x) : p.def];
    }),
  );
  const pane = typeof o.pane === 'string' && /^[\w-]{1,80}$/.test(o.pane) ? o.pane : undefined;
  const on = typeof o.on === 'string' && o.on.length <= 80 ? o.on : undefined;
  let style: Indicator['style'];
  if (o.style && typeof o.style === 'object') {
    style = {};
    for (const l of def.lines) {
      const x = (o.style as Record<string, unknown>)[l.key] as Record<string, unknown> | undefined;
      if (!x || typeof x !== 'object') continue;
      const color = typeof x.color === 'string' && /^#[0-9a-fA-F]{6}$/.test(x.color) ? x.color : undefined;
      const width = typeof x.width === 'number' && x.width >= 1 && x.width <= 4 ? Math.round(x.width) : undefined;
      const st = { ...(color ? { color } : {}), ...(width ? { width } : {}), ...(typeof x.off === 'boolean' && x.off !== !!l.off ? { off: x.off } : {}) };
      if (Object.keys(st).length) style[l.key] = st;
    }
    if (!Object.keys(style).length) style = undefined;
  }
  return { id: o.id, kind: def.kind, params, color: o.color, ...(o.hidden === true ? { hidden: true } : {}), ...(pane ? { pane } : {}), ...(on ? { on } : {}), ...(style ? { style } : {}) };
}

// --- Paneles ---------------------------------------------------------------------------------------

/** Clave del panel del precio. */
export const MAIN_PANE = 'main';

/** Panel en el que va un indicador. */
export const paneOf = (ind: Indicator) => ind.pane ?? (INDICATOR_DEFS[ind.kind].pane === 'price' ? MAIN_PANE : ind.id);

/** Paneles en orden de arriba abajo: el del precio y luego en el orden en que aparecen sus indicadores. */
export function paneOrder(inds: Indicator[]): string[] {
  const out = [MAIN_PANE];
  for (const i of inds) if (!out.includes(paneOf(i))) out.push(paneOf(i));
  return out;
}

/**
 * Reordena la lista para que los indicadores salgan agrupados por panel y en el orden pedido (el de los paneles
 * sale del orden de la lista). Dentro de cada panel se respeta el orden que tenían.
 */
function regroup(inds: Indicator[], order: string[]): Indicator[] {
  return order.flatMap((k) => inds.filter((i) => paneOf(i) === k));
}

/** Mueve un indicador a un panel que ya existe (`main` para superponerlo al precio). */
export function moveToPane(inds: Indicator[], id: string, pane: string): Indicator[] {
  const order = paneOrder(inds);
  const next = inds.map((i) => (i.id === id ? { ...i, pane } : i));
  return regroup(next, order.includes(pane) ? order : [...order, pane]);
}

/** Saca un indicador a un panel nuevo justo encima o debajo del que está (encima del todo no: ahí va el precio). */
export function moveToNewPane(inds: Indicator[], id: string, where: 'above' | 'below'): Indicator[] {
  const ind = inds.find((i) => i.id === id);
  if (!ind) return inds;
  const from = paneOf(ind);
  const key = `p-${id}-${inds.length}-${Date.now().toString(36)}`;
  const order = paneOrder(inds);
  const at = order.indexOf(from) + (where === 'below' || from === MAIN_PANE ? 1 : 0);
  order.splice(Math.max(1, at), 0, key);
  return regroup(inds.map((i) => (i.id === id ? { ...i, pane: key } : i)), order);
}

/** Sube o baja un panel entero (el del precio no se mueve y nada pasa por encima de él). */
export function movePane(inds: Indicator[], pane: string, dir: -1 | 1): Indicator[] {
  const order = paneOrder(inds);
  const k = order.indexOf(pane);
  const j = k + dir;
  if (k < 1 || j < 1 || j >= order.length) return inds;
  [order[k], order[j]] = [order[j]!, order[k]!];
  return regroup(inds, order);
}

/** Los que hay que quitar al quitar `ids`: ellos y los que van encima, que sin su base cambiarían de cifras. */
export function withDependents(inds: Indicator[], ids: string[]): Indicator[] {
  const out = new Set(ids);
  for (let n = -1; n !== out.size;) {
    n = out.size;
    for (const i of inds) if (i.on && out.has(i.on)) out.add(i.id);
  }
  return inds.filter((i) => out.has(i.id));
}

/** Devuelve a su sitio los quitados de `before`, sin deshacer lo que se haya cambiado después. */
export function restoreIndicators(now: Indicator[], before: Indicator[], removed: Indicator[]): Indicator[] {
  const out = [...now];
  for (const r of removed) if (!out.some((i) => i.id === r.id)) out.splice(before.findIndex((i) => i.id === r.id), 0, r);
  return out;
}

/** Los que se ven y, aunque estén ocultos, aquellos sobre los que van: hacen falta para sus cifras. */
export function withBases(shown: Indicator[], all: Indicator[]): Indicator[] {
  const out = [...shown];
  for (const i of out) {
    const base = i.on && !out.some((o) => o.id === i.on) ? all.find((o) => o.id === i.on) : undefined;
    if (base) out.push(base);
  }
  return out;
}

/** Línea de un indicador que usan los que van encima: la principal, no el histograma (salvo que solo tenga eso). */
export const mainLine = (def: IndicatorDef): LineDef | undefined => def.lines.find((l) => l.style !== 'histogram' && !l.off) ?? def.lines[0];

export const indicatorLabel = (ind: Indicator) => {
  const def = INDICATOR_DEFS[ind.kind];
  // TradingView escribe solo «Vol»: la media del volumen va apagada.
  if (ind.kind === 'volume') return def.short;
  // La fuente y el desplazamiento solo se escriben si no son los de serie (como TradingView: «EMA 20 Apertura 5»).
  const parts = def.params.flatMap((p) => {
    const v = ind.params[p.key]!;
    if (p.options) return v ? [p.options[v] ?? ''] : [];
    if (p.auto && v === p.def) return [];
    if (p.key === 'off') return v ? [v.toLocaleString('es-ES')] : [];
    return [v.toLocaleString('es-ES')];
  });
  return `${def.short} ${parts.join(' ')}`;
};

export const TEMPLATES: { id: string; label: string; title: string; items: { kind: IndKind; params?: Record<string, number>; color?: string }[] }[] = [
  { id: 'trend', label: 'Tendencia', title: 'EMA 50 y EMA 200', items: [{ kind: 'ema', params: { n: 50 }, color: '#2962ff' }, { kind: 'ema', params: { n: 200 }, color: '#e040fb' }] },
  { id: 'momentum', label: 'Momento', title: 'RSI 14 y MACD 12 26 9', items: [{ kind: 'rsi', color: '#7e57c2' }, { kind: 'macd', color: '#2962ff' }] },
  { id: 'volatility', label: 'Volatilidad', title: 'Bandas de Bollinger 20 2 y ATR 14', items: [{ kind: 'bb', color: '#00897b' }, { kind: 'atr', color: '#ef5350' }] },
];

const HV_YEAR = 252;

/**
 * Velas del gráfico en un año, para anualizar: 52 semanas, 12 meses, 252 sesiones (365 días si cotiza a diario) y, en
 * intradía, esas sesiones por las velas de una (la mediana de los días enteros que hay: el primero y el de hoy, no).
 */
export function barsPerYear(bars: Candle[], step: string, mult: number, everyDay: boolean, tz?: string): number {
  if (step === 'W') return 52 / mult;
  if (step === 'M') return 12 / mult;
  const sessions = everyDay ? 365 : HV_YEAR;
  if (step === 'D') return sessions / mult;
  const counts = new Map<string, number>();
  for (const d of sessionDays(bars, tz)) counts.set(d, (counts.get(d) ?? 0) + 1);
  const all = [...counts.values()];
  const whole = (all.length > 2 ? all.slice(1, -1) : all).sort((a, b) => a - b);
  return sessions * (whole[whole.length >> 1] ?? 1);
}

// --- Indicador sobre indicador ----------------------------------------------------------------------

/**
 * Cifras de cada indicador. Los que van sobre otro (una media del RSI…) se calculan con la línea principal de aquel
 * como si fuera el cierre, y no dan cifra donde aquel no la tiene. Si el de base no está, van sobre el precio.
 * `tz`: zona de la bolsa, para los que empiezan de nuevo en cada sesión. `perYear`: velas del gráfico en un año, para la
 * volatilidad histórica que no lleva otra cifra puesta a mano.
 */
export function computeAll(bars: Candle[], inds: Indicator[], tz?: string, perYear?: number): Map<string, Record<string, Series>> {
  const out = new Map<string, Record<string, Series>>();
  const byId = new Map(inds.map((i) => [i.id, i]));
  const run = (ind: Indicator, depth: number): Record<string, Series> => {
    const done = out.get(ind.id);
    if (done) return done;
    const def = INDICATOR_DEFS[ind.kind];
    const base = ind.on && depth < 4 ? byId.get(ind.on) : undefined;
    let res: Record<string, Series>;
    const line = base && mainLine(INDICATOR_DEFS[base.kind])?.key;
    if (base && line && SOURCE_KINDS.includes(ind.kind)) {
      const src = run(base, depth + 1)[line] ?? [];
      let last: number | null = null;
      const first = src.find((v) => v != null) ?? null;
      const synth = bars.map((b, i) => {
        const v = src[i] ?? last ?? first ?? b.c;
        if (src[i] != null) last = src[i]!;
        return { ...b, o: v, h: v, l: v, c: v };
      });
      const raw = def.compute(synth, { ...ind.params, src: 0 });
      res = Object.fromEntries(Object.entries(raw).map(([k, v]) => [k, v.map((x, i) => (i < bars.length && src[i] == null ? null : x))]));
    } else {
      const auto = perYear && ind.kind === 'hv' && ind.params.y === HV_YEAR ? { ...ind.params, y: perYear } : ind.params;
      res = def.compute(bars, auto, tz);
    }
    // Una división por cero (un periodo o un rango que lo permite) no llega al gráfico: sin cifra, como en TradingView.
    for (const [k, line] of Object.entries(res)) {
      if (line.some((x) => x != null && !Number.isFinite(x))) res[k] = line.map((x) => (x != null && Number.isFinite(x) ? x : null));
    }
    out.set(ind.id, res);
    return res;
  };
  for (const ind of inds) run(ind, 0);
  return out;
}
