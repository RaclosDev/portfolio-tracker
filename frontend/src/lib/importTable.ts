/**
 * Lectura de tablas de Excel o CSV: reconoce las columnas por su título (el Excel de siempre,
 * el que exporta esta app u otros parecidos) y convierte cada fila en un valor para importar.
 * Funciones puras: no leen ficheros ni llaman a la API.
 */
import { buyOrderFields, isIsin, orderToSave, sellOrderFields, type ImportRow, type Item, type Order } from '@/shared';
import { decimals as decimalsOf, num as formatNumber, parseDecimal } from './format.ts';
import { fromGoogle, googleMarket } from './googleTicker.ts';

export type Cell = string | number | boolean | Date | null | undefined;

export type Field =
  | 'symbol'
  | 'isin'
  | 'name'
  | 'buy1'
  | 'buy2'
  | 'buy3'
  | 'brokerTarget'
  | 'brokerName'
  | 'investAmount'
  | 'investFixed'
  | 'sharesOverride'
  | 'orderActive'
  | 'orderPrice'
  | 'orderUntil'
  | 'sell1'
  | 'sell2'
  | 'sell3'
  | 'sellOrderActive'
  | 'sellOrderPrice'
  | 'sellOrderUntil'
  | 'notes';

export const FIELD_LABEL: Record<Field, string> = {
  symbol: 'Ticker',
  isin: 'ISIN',
  name: 'Nombre',
  buy1: 'Compra 1',
  buy2: 'Compra 2',
  buy3: 'Compra 3',
  brokerTarget: 'Objetivo bróker',
  brokerName: 'Bróker',
  investAmount: 'Importe a invertir',
  investFixed: 'Importe fijado',
  sharesOverride: 'Acciones fijadas',
  orderActive: 'Orden',
  orderPrice: 'Precio orden',
  orderUntil: 'Orden hasta',
  sell1: 'Venta 1',
  sell2: 'Venta 2',
  sell3: 'Venta 3',
  sellOrderActive: 'Orden venta',
  sellOrderPrice: 'Precio orden venta',
  sellOrderUntil: 'Venta hasta',
  notes: 'Notas',
};

/** Minúsculas, sin acentos ni signos: «P.O. R4» → «p o r4», «Invertir €» → «invertir». */
export const normalize = (h: unknown) =>
  String(h ?? '')
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();

/** Los títulos de cada campo, del que mejor encaja al que peor: con dos columnas posibles gana la mejor, no la primera. */
const RULES: [Field, ...RegExp[]][] = [
  ['symbol', /^(ticker|simbolo|symbol)$/, /^codigo( (del )?valor)?$/],
  ['isin', /^isin$/, /^(cod(igo)? )?isin( code| (del )?valor)?$/],
  ['name', /^(nombre|empresa|compania|name)$/, /^(accion|acciones nombre)$/, /^valor$/],
  ['buy1', /^(p|precio)? ?(de )?com(pra)? ?1$/],
  ['buy2', /^(p|precio)? ?(de )?com(pra)? ?2$/],
  ['buy3', /^(p|precio)? ?(de )?com(pra)? ?3$/],
  ['brokerName', /^broker$/],
  ['investAmount', /^(importe a invertir|a invertir|invertir|importe invertir)( por defecto [\d ]+)?$/],
  ['investFixed', /^importe fijado$/],
  ['sharesOverride', /^(acc compr|acciones fijadas|acc fijadas|acciones a comprar)$/],
  ['orderActive', /^(orden|orden activa)$/],
  ['orderPrice', /^(precio (de )?orden|orden precio)$/, /^precio limite$/],
  ['orderUntil', /^(hasta|valida hasta|orden hasta)$/, /^(vencimiento|caducidad)$/],
  ['sell1', /^(p|precio)? ?(de )?venta ?1$/],
  ['sell2', /^(p|precio)? ?(de )?venta ?2$/],
  ['sell3', /^(p|precio)? ?(de )?venta ?3$/],
  ['sellOrderActive', /^orden (de )?venta( activa)?$/],
  ['sellOrderPrice', /^(precio (de )?orden (de )?venta|precio limite venta)$/],
  ['sellOrderUntil', /^(venta hasta|orden (de )?venta hasta)$/],
  ['notes', /^notas?$/, /^(observaciones|comentarios)$/],
];

/** Tras «Objetivo», lo que no es el nombre de un bróker: sigue siendo un precio («Objetivo venta»)… */
const NOT_BROKER = /^(venta|medio|bajo|alto|minimo|maximo|final|consenso|analistas?|eur|euros?|usd|dolares|gbp|accion|\d+)$/;
/** …o es otra cosa («Objetivo peso», «Objetivo compra»). */
const NOT_TARGET = /^(peso|pesos|cartera|porcentaje|pct|ponderacion|asignacion|acciones|titulos|participaciones|cantidad|importe|inversion|capital|valor|total|compra|fecha|plazo|ano|anual|mensual|dividendos?|rentabilidad|potencial|beneficio|ganancia|cumplido|alcanzado)$/;

/** Un título de precio objetivo: lo bien que encaja (0, el mejor) y el bróker que nombra («P.O. R4» → Renta 4). */
function targetTitle(n: string): { fit: number; broker: string | null } | null {
  const m = n.match(/^(?:p o|po|precio objetivo|objetivo)(?: ([a-z0-9]+))?$/);
  const word = m?.[1];
  if (!m || (word && NOT_TARGET.test(word))) return null;
  if (!word || word === 'broker') return { fit: 0, broker: null };
  if (NOT_BROKER.test(word)) return { fit: 2, broker: null };
  return { fit: 1, broker: word === 'r4' ? 'Renta 4' : word.toUpperCase() };
}

/** Qué columna corresponde a cada campo: la que mejor encaje y, entre iguales, la primera. */
export function detectColumns(header: Cell[]): Partial<Record<Field, number>> {
  const out: Partial<Record<Field, number>> = {};
  const best: Partial<Record<Field, number>> = {};
  header.forEach((h, i) => {
    const n = normalize(h);
    // Un porcentaje no es ninguno de estos campos: «Compra 1 (%)» es la distancia, no el precio.
    if (!n || String(h).includes('%')) return;
    const take = (field: Field, fit: number) => {
      if (fit < 0 || fit >= (best[field] ?? Infinity)) return;
      best[field] = fit;
      out[field] = i;
    };
    take('brokerTarget', targetTitle(n)?.fit ?? -1);
    for (const [field, ...titles] of RULES) take(field, titles.findIndex((re) => re.test(n)));
  });
  return out;
}

/** Títulos que solo escribe la app: con dos de ellos, el archivo es suyo aunque le falten columnas. */
const APP_TITLES = [/^dist v?[123]$/, /^pot (broker|consenso)$/, /^estado venta$/, /^importe fijado$/, /^ahorro [a-z]{3}$/];

/** El Excel que exporta la app, entero o con columnas borradas: los tickers ya van como en Yahoo («SAN» es el de Nueva York). */
export const tickersWithMarket = (header: Cell[]) => {
  const titles = header.map(normalize);
  return (titles.includes('bolsa') && titles.includes('divisa'))
    || titles.some((t) => /^importe a invertir por defecto \d/.test(t))
    || APP_TITLES.filter((re) => titles.some((t) => re.test(t))).length > 1;
};

/** El importe por defecto que había al exportar, escrito en el título de la columna. */
const defaultFromHeader = (h: Cell) => parseDecimal(String(h ?? '').match(/por defecto ([\d.,]+)/i)?.[1] ?? '');

/** Qué divisa lleva escrita un importe («1.500,00 €», «USD 3000»); '' si ninguna, o si lo escrito no es una divisa. */
const UNITS: Record<string, string> = { '€': 'EUR', EURO: 'EUR', EUROS: 'EUR', $: 'USD', US$: 'USD', '£': 'GBP' };
const unitOf = (v: Cell) => {
  const unit = typeof v === 'string' && /\d/.test(v) && !isError(v) ? v.replace(/[\d.,+\-\s]/g, '').toUpperCase() : '';
  return UNITS[unit] ?? (/^[A-Z]{3}$/.test(unit) ? unit : '');
};

/** «#N/A», «#REF!»… y como los escribe Excel en español: «#N/D», «#¡REF!», «#¿NOMBRE?». */
const isError = (v: Cell) => typeof v === 'string' && /^#(N\/[AD]|[¡¿]?[A-ZÁÉÍÓÚ/0]+[!?])$/.test(v.trim());
/** Sin nada escrito, o con un guion. */
const isBlank = (v: Cell) => v == null || /^[\s–—-]*$/.test(String(v));

const text = (v: Cell): string | null => {
  if (v == null || isError(v)) return null;
  const s = String(v).replaceAll('\0', '').trim();
  return s || null;
};

/** Cómo se leen los textos que admiten dos lecturas («3.985», «03/04/2027»). */
export type DecimalSeparator = 'comma' | 'dot';
export type DateOrder = 'dmy' | 'mdy';

const digits = (v: Cell) => (typeof v === 'string' && !isError(v) ? v.replace(/[€$£\s]/g, '') : '');

/** Separador decimal que deja claro un texto; 'doubt' si admite los dos («3.985») y null si no dice nada («12»). */
function separatorOf(s: string): DecimalSeparator | 'doubt' | null {
  if (!/^[+-]?[\d.,]*\d[\d.,]*$/.test(s) || !/[.,]/.test(s)) return null;
  const comma = s.lastIndexOf(',');
  const dot = s.lastIndexOf('.');
  if (comma >= 0 && dot >= 0) return comma > dot ? 'comma' : 'dot';
  const [mine, other]: [DecimalSeparator, DecimalSeparator] = comma >= 0 ? ['comma', 'dot'] : ['dot', 'comma'];
  // Repetido solo puede agrupar miles («1.234.567»).
  if (s.split(comma >= 0 ? ',' : '.').length > 2) return other;
  return /^[+-]?[1-9]\d{0,2}[.,]\d{3}$/.test(s) ? 'doubt' : mine;
}

/** Orden de día y mes que deja claro un texto; 'doubt' si admite los dos («03/04/2027»). */
function dateOrderOf(v: Cell): DateOrder | 'doubt' | null {
  const m = typeof v === 'string' ? v.trim().match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2}|\d{4})$/) : null;
  if (!m || m[1] === m[2]) return null;
  return +m[1]! > 12 ? 'dmy' : +m[2]! > 12 ? 'mdy' : 'doubt';
}

/** Lo que dicen los valores claros de una columna, si no se contradicen entre sí. */
function agreed<T extends string>(found: (T | 'doubt' | null)[]): T | null {
  const clear = new Set(found.filter((x): x is T => x != null && x !== 'doubt'));
  return clear.size === 1 ? [...clear][0]! : null;
}

/** Lo que admite el servidor en cada campo (`ItemRequest.java`); `importTable.limites.json` lo prueba en los dos sitios. */
const MAX = { name: 120, brokerName: 40, notes: 2000, sharesOverride: 2 ** 31 - 1 };

/** Una celda en un aviso, como la enseña la app («0,31746», no «0.31746031746031744»): si es larga, su principio. */
const shown = (v: Cell) => {
  const s = v instanceof Date ? (toIsoDate(v) ?? v.toLocaleDateString('es-ES', { timeZone: 'UTC' }))
    : typeof v === 'number' ? formatNumber(v, decimalsOf(v))
    : typeof v === 'boolean' ? (v ? 'VERDADERO' : 'FALSO') : String(v).trim();
  return s.length > 40 ? `${s.slice(0, 40)}…` : s;
};

/** Número de una celda; `decimal` solo decide en los textos dudosos. */
const number = (v: Cell, decimal: DecimalSeparator): number | null => {
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  const s = digits(v);
  if (!s) return null;
  const separator = separatorOf(s);
  const clear = separator === 'doubt' || separator == null ? decimal : separator;
  // Los miles, en grupos de tres: «1.234.56» no es ningún número (quitando puntos sin mirar entraba como 123456).
  const [whole = '', ...rest] = s.split(clear === 'comma' ? ',' : '.');
  const groups = clear === 'comma' ? /^[+-]?\d{1,3}(\.\d{3})+$/ : /^[+-]?\d{1,3}(,\d{3})+$/;
  if (rest.length > 1 || /[.,]/.test(rest[0] ?? '') || (/[.,]/.test(whole) && !groups.test(whole))) return null;
  return parseDecimal(`${whole.replace(/[.,]/g, '')}${rest.length ? `.${rest[0]}` : ''}`);
};

const pad = (n: number) => String(n).padStart(2, '0');

/** La fecha en AAAA-MM-DD, o null si no existe (31/02/2027, mes 31). */
function validDate(y: number, m: number, d: number): string | null {
  if (y < 1000 || y > 9999) return null;
  const date = new Date(Date.UTC(y, m - 1, d));
  return date.getUTCFullYear() === y && date.getUTCMonth() === m - 1 && date.getUTCDate() === d ? `${y}-${pad(m)}-${pad(d)}` : null;
}

/**
 * Fecha AAAA-MM-DD desde una celda de fecha, un número de serie de Excel o un texto dd/mm/aaaa (o mm/dd/aaaa si así lo
 * dice la propia fecha, «12/31/2026», o `order`). null si no es una fecha o no existe.
 */
export function toIsoDate(v: Cell, order: DateOrder = 'dmy'): string | null {
  if (v instanceof Date && !Number.isNaN(v.getTime())) {
    // Las fechas de Excel llegan a medianoche UTC.
    return validDate(v.getUTCFullYear(), v.getUTCMonth() + 1, v.getUTCDate());
  }
  if (typeof v === 'number' && v > 20000 && v < 80000) return toIsoDate(new Date(Math.round((v - 25569) * 86_400_000)));
  const s = text(v);
  if (!s) return null;
  let m = s.match(/^(\d{4})-(\d{1,2})-(\d{1,2})/);
  if (m) return validDate(+m[1]!, +m[2]!, +m[3]!);
  m = s.match(/^(\d{1,2})[/.-](\d{1,2})[/.-](\d{2}|\d{4})$/);
  if (m) {
    const y = m[3]!.length === 2 ? 2000 + +m[3]! : +m[3]!;
    const own = dateOrderOf(s);
    return (own && own !== 'doubt' ? own : order) === 'mdy' ? validDate(y, +m[1]!, +m[2]!) : validDate(y, +m[2]!, +m[1]!);
  }
  return null;
}

const YES = new Set(['si', 's', 'x', 'yes', 'y', 'true', 'verdadero', '1', 'on', 'activa', 'activo', 'activada', 'puesta']);
const NO = new Set(['no', 'n', 'false', 'falso', '0', 'off', 'inactiva', 'inactivo', 'desactivada', 'cancelada', 'anulada', 'quitada', 'ninguna', 'sin orden']);
/** Lo que dice una celda de sí o no; null si no se entiende («Pendiente»). */
const answer = (v: Cell): boolean | null => {
  if (typeof v === 'boolean') return v;
  const n = normalize(v);
  if (YES.has(n) || /^[✓✔☑✅]\ufe0f?$/u.test(String(v).trim())) return true;
  return NO.has(n) || /^[✗✘❌☐]\ufe0f?$/u.test(String(v).trim()) ? false : null;
};
const yes = (v: Cell) => answer(v) === true;

/** Un nivel de precio en el archivo: su precio, null si la celda está vacía y 'keep' si no se sabe (sin esa columna, o ilegible). */
type Level = number | null | 'keep';
/** Lo que hay que saber de cada lado de una fila para dejarla sobre lo guardado. */
interface Side { levels: Level[]; untilKnown: boolean }

/** ¿Dice la fila que no es de Madrid? Por su divisa o por su bolsa; lo que no se reconoce no dice nada. */
const notMadrid = (currency: Cell, market: Cell) => {
  const money = String(currency ?? '').trim().toUpperCase();
  const unit = UNITS[money] ?? money;
  const place = String(market ?? '').trim().toUpperCase();
  const suffix = EXCHANGE_WORDS[place] ?? googleMarket(place);
  return (/^[A-Z]{3}$/.test(unit) && unit !== 'EUR') || /^(NASDAQ|NYSE|AMEX)/.test(place) || (suffix != null && suffix !== '.MC');
};

export interface ParsedTable {
  /** Columnas reconocidas (para enseñarlas antes de importar). */
  columns: Partial<Record<Field, number>>;
  headerRow: number;
  rows: ImportRow[];
  /** La fila del archivo de cada una de `rows`, contando desde 1. */
  lines: number[];
  /** Filas descartadas: sin ticker o duplicadas. */
  skipped: number;
  /** Ejemplos de números y fechas con dos lecturas que ni su columna ni el resto del fichero aclaran: hay que elegir. */
  doubts: { decimal: string | null; dates: string | null };
  /** Lo que se queda fuera: números y fechas que no lo son, el precio de una orden que dice que no y los importes en otra divisa. */
  warnings: string[];
  /** Importes de filas sin fijar cuando el archivo no dice cuál era el de por defecto: solo cuentan si no son lo guardado (`overStored`). */
  unsureInvest: Map<string, number>;
  /** Los que, por su divisa o su bolsa, no son de Madrid. */
  abroad: Set<string>;
  /** Compras y ventas de cada valor, celda a celda (`overStored`). */
  sides: Map<string, { buy: Side; sell: Side }>;
}

const NUMBER_FIELDS: readonly Field[] = ['buy1', 'buy2', 'buy3', 'brokerTarget', 'investAmount', 'sharesOverride', 'orderPrice', 'sell1', 'sell2', 'sell3', 'sellOrderPrice'];
const DATE_FIELDS: readonly Field[] = ['orderUntil', 'sellOrderUntil'];

/**
 * Lectura de cada columna: lo que dicen sus valores claros («4.12» → punto, y entonces «3.985» es 3,985); si no dicen
 * nada, lo que dice el resto del fichero; y si tampoco, lo elegido. `doubt` es el primer valor que queda sin aclarar.
 */
function readings<T extends string>(
  columns: Partial<Record<Field, number>>, fields: readonly Field[], rows: Cell[][], read: (v: Cell) => T | 'doubt' | null, chosen: T | undefined,
): { of: Partial<Record<Field, T>>; doubt: string | null } {
  const found = fields.filter((f) => columns[f] != null).map((f) => ({ f, values: rows.map((r) => read(r[columns[f]!])) }));
  const whole = agreed(found.flatMap((c) => c.values));
  const of: Partial<Record<Field, T>> = {};
  let doubt: string | null = null;
  for (const { f, values } of found) {
    const own = chosen ?? agreed(values) ?? whole;
    if (own) of[f] = own;
    else if (doubt == null && values.includes('doubt')) doubt = String(rows[values.indexOf('doubt')]![columns[f]!]).trim();
  }
  return { of, doubt };
}

/**
 * Busca la fila de títulos (la primera, entre las 15 primeras, que tenga columna de ticker o de ISIN) y
 * convierte las filas siguientes. Las celdas vacías no se envían: así no se borra nada al importar.
 * `choice` es lo que ha elegido el usuario para los números y las fechas dudosos (ver `doubts`); `base`, su divisa base.
 */
export function parseTable(data: Cell[][], choice: { decimal?: DecimalSeparator; dates?: DateOrder; base?: string } = {}): ParsedTable | null {
  const headerRow = data.slice(0, 15).findIndex((r) => {
    const found = detectColumns(r);
    return found.symbol != null || found.isin != null;
  });
  if (headerRow < 0) return null;
  const header = data[headerRow]!;
  const columns = detectColumns(header);
  const impliedBroker = columns.brokerTarget != null ? targetTitle(normalize(header[columns.brokerTarget]))?.broker : null;
  const usualInvest = columns.investAmount != null ? defaultFromHeader(header[columns.investAmount]) : null;
  const seen = new Set<string>();
  const rows: ImportRow[] = [];
  const lines: number[] = [];
  let skipped = 0;
  const base = choice.base ?? 'EUR';
  const amounts = [columns.investAmount, columns.investFixed].filter((c): c is number => c != null);
  const original = data.slice(headerRow + 1);
  const isCode = columns.symbol != null && /^codigo/.test(normalize(header[columns.symbol]));
  /** De qué valor es una fila; null si de ninguno (un total). El ISIN, solo si no trae ticker: el código numérico de un banco no lo es. */
  const symbolOf = (r: Cell[]): string | null => {
    const cell = columns.symbol == null ? null : r[columns.symbol];
    const ticker = isBlank(cell) ? null : text(cell);
    const isin = columns.isin == null ? null : text(r[columns.isin])?.toUpperCase().replace(/\s+/g, '');
    if (isin && isIsin(isin) && (!ticker || (isCode && /^\d+$/.test(ticker)))) return isin;
    return ticker?.toUpperCase().replace(/\s+/g, ' ') ?? null;
  };
  // «Orden» también es el número de la fila (1, 2, 3…): entonces no dice nada de las órdenes. Un recuento al final no cuenta.
  // Con varias, manda la que diga sí o no con palabras; si ninguna, la que lleve guiones, como la de la app sin órdenes.
  const valued = original.filter(symbolOf);
  for (const field of ['orderActive', 'sellOrderActive'] as const) {
    const says = header.flatMap((h, i) => {
      if (detectColumns([h])[field] == null) return [];
      const cells = valued.map((r) => r[i]);
      if (cells.some((v) => answer(v) != null && !/^\d$/.test(String(v)))) return { i, score: 2 };
      if (cells.some((v) => Number(v) > 1 && Number.isInteger(Number(v)))) return [];
      return { i, score: cells.some((v) => text(v) != null && isBlank(v)) ? 1 : 0 };
    });
    const best = says.sort((a, b) => b.score - a.score)[0];
    if (best) columns[field] = best.i;
    else delete columns[field];
  }
  const titles = header.map(normalize);
  const currencyAt = titles.findIndex((t) => /^(divisa|moneda)$/.test(t));
  const marketAt = titles.findIndex((t) => /^(bolsa|mercado)$/.test(t));
  const abroad = new Set<string>();
  // Los importes, sin la divisa que lleven escrita: al guardarlo como CSV sale «3.000,00 USD».
  const body = original.map((r) => (amounts.some((c) => unitOf(r[c])) ? r.map((v, i) => (amounts.includes(i) && unitOf(v) ? String(v).replace(/[^\d.,+-]/g, '') : v)) : r));
  const decimals = readings(columns, NUMBER_FIELDS, body, (v) => separatorOf(digits(v)), choice.decimal);
  const dates = readings(columns, DATE_FIELDS, body, dateOrderOf, choice.dates);
  const warnings: string[] = [];
  const unsureInvest = new Map<string, number>();
  const sides: ParsedTable['sides'] = new Map();
  /** Sin el importe por defecto en el título (otro título, o un Excel de antes), el que se repite en las filas sin fijar. */
  const repeated = () => {
    const times = new Map<number, number>();
    for (const r of body) {
      const n = columns.investFixed == null || yes(r[columns.investFixed]) ? null : number(r[columns.investAmount!], decimals.of.investAmount ?? 'comma');
      if (n != null) times.set(n, (times.get(n) ?? 0) + 1);
    }
    const [most] = [...times].sort((a, b) => b[1] - a[1]);
    return most && most[1] > 1 ? most[0] : null;
  };
  const likelyInvest = columns.investAmount != null && usualInvest == null ? repeated() : null;

  for (const [index, r] of body.entries()) {
    const get = (f: Field) => (columns[f] == null ? undefined : r[columns[f]!]);
    const line = headerRow + index + 2;
    const warn = (what: string) => { warnings.push(`Fila ${line}: ${what}`); };
    const invalid = (f: Field, v: Cell = get(f)) => warn(`«${shown(v)}» en «${FIELD_LABEL[f]}» no es válido y no se importa.`);
    const num = (f: Field) => {
      const cell = get(f);
      const n = number(cell, decimals.of[f] ?? 'comma');
      if (n != null && n >= 0) return n;
      if (!isBlank(cell)) invalid(f);
      return null;
    };
    const day = (f: Field) => {
      const iso = toIsoDate(get(f), dates.of[f]);
      if (!iso && !isBlank(get(f))) warn(`la fecha «${shown(get(f))}» no es válida y no se importa.`);
      return iso;
    };
    /** Los tres niveles: una celda vacía (o a 0) quita el suyo; la que falta o no se entiende no dice nada de él. */
    const levels = (fields: readonly Field[]) => fields.map((f): Level => num(f) || (columns[f] == null || !(isBlank(get(f)) || number(get(f), 'comma') === 0) ? 'keep' : null));
    /** ¿Orden puesta? Sin decirlo, o con «–» (así sale de la app sin orden), si al lado hay precio o fecha. Con «No», ninguno cuenta. Sin respuesta, o si no se entiende, la fila no dice nada de ella. */
    const placed = (active: Field, priceAt: Field, untilAt: Field, filled: boolean): boolean | null => {
      const says = get(active);
      if (isError(says)) invalid(active);
      if (text(says) == null) return filled || null;
      if (isBlank(says)) return filled || (isBlank(get(priceAt)) && isBlank(get(untilAt)) ? false : null);
      const put = answer(says);
      if (filled && !put) warn(`«${FIELD_LABEL[active]}» dice «${shown(says)}»: su precio y su fecha no se importan.`);
      else if (put == null) invalid(active);
      return put;
    };
    const symbol = symbolOf(r);
    if (!symbol) {
      if (r.some((c) => text(c))) skipped++;
      continue;
    }
    if (seen.has(symbol)) {
      skipped++;
      continue;
    }
    seen.add(symbol);
    if (notMadrid(r[currencyAt], r[marketAt])) abroad.add(symbol);

    const row: ImportRow = { symbol };
    const name = text(get('name'));
    // «Valor» también es lo que vale: una cifra no es un nombre.
    if (name && !(normalize(header[columns.name!]) === 'valor' && !/\p{L}/u.test(name))) {
      if (name.length > MAX.name) invalid('name');
      else row.name = name;
    }
    const buyLevels = levels(['buy1', 'buy2', 'buy3']);
    const buys = pricesOf(buyLevels);
    if (buys.length) row.buyPrices = buys;
    const target = num('brokerTarget');
    if (target && target > 0) {
      row.brokerTarget = target;
      const broker = text(get('brokerName')) ?? impliedBroker;
      if (broker && broker.length > MAX.brokerName) invalid('brokerName', broker);
      else if (broker) row.brokerName = broker;
    }
    let invest = num('investAmount');
    if (columns.investFixed != null) {
      // El Excel de la app enseña también el importe por defecto: ese no se fija, salvo que la persona lo haya cambiado.
      const written = number(get('investFixed'), decimals.of.investAmount ?? 'comma');
      const changed = invest != null && usualInvest != null && Math.abs(invest - usualInvest) >= 0.005;
      if (written != null) invest = written;
      else if (!changed && !yes(get('investFixed'))) {
        if (invest && invest > 0 && usualInvest == null && invest !== likelyInvest) unsureInvest.set(symbol, invest);
        invest = null;
      }
    } else if (invest === usualInvest) invest = null; // Sin esa columna no se sabe si estaba fijado.
    if (invest && invest > 0) row.investAmount = invest;
    if (row.investAmount != null || unsureInvest.has(symbol)) {
      const foreign = amounts.map((c) => original[index]![c]).find((v) => unitOf(v) && unitOf(v) !== base);
      if (foreign != null) {
        warn(`«${shown(foreign)}» no está en ${base} y no se importa.`);
        delete row.investAmount;
        unsureInvest.delete(symbol);
      }
    }
    const shares = num('sharesOverride');
    if (shares) {
      // Enteras, como las guarda la app: 0,3 no llega a ninguna.
      const whole = Math.round(shares);
      if (whole < 1 || whole > MAX.sharesOverride) invalid('sharesOverride');
      else row.sharesOverride = whole;
    }
    const until = day('orderUntil');
    const orderPrice = num('orderPrice');
    // Una fecha «hasta» o un precio de orden implican orden puesta (en el Excel eran las filas amarillas).
    // La columna con la celda vacía no dice nada: el valor que ya esté en la lista conserva su orden.
    const active = placed('orderActive', 'orderPrice', 'orderUntil', !!until || !!orderPrice);
    if (active != null) {
      row.orderActive = active;
      if (active && orderPrice && orderPrice > 0) row.orderPrice = orderPrice;
      if (active && until) row.orderUntil = until;
    }
    const sellLevels = levels(['sell1', 'sell2', 'sell3']);
    const sells = pricesOf(sellLevels);
    if (sells.length) row.sellPrices = sells;
    const sellUntil = day('sellOrderUntil');
    const sellOrderPrice = num('sellOrderPrice');
    // Igual que la de compra: una fecha o un precio de orden de venta implican orden puesta.
    const sellActive = placed('sellOrderActive', 'sellOrderPrice', 'sellOrderUntil', !!sellUntil || !!sellOrderPrice);
    if (sellActive != null) {
      row.sellOrderActive = sellActive;
      if (sellActive && sellOrderPrice && sellOrderPrice > 0) row.sellOrderPrice = sellOrderPrice;
      if (sellActive && sellUntil) row.sellOrderUntil = sellUntil;
    }
    const notes = text(get('notes'));
    // Sin dejar medio emoji al final.
    if (notes) row.notes = notes.slice(0, MAX.notes).replace(/[\ud800-\udbff]$/, '');
    if (notes && notes.length > MAX.notes) warn(`«${FIELD_LABEL.notes}» se corta en ${MAX.notes} caracteres.`);
    const untilKnown = (f: Field) => columns[f] != null && (!!toIsoDate(get(f), dates.of[f]) || isBlank(get(f)));
    sides.set(symbol, { buy: { levels: buyLevels, untilKnown: untilKnown('orderUntil') }, sell: { levels: sellLevels, untilKnown: untilKnown('sellOrderUntil') } });
    rows.push(row);
    lines.push(line);
  }
  return { columns, headerRow, rows, lines, skipped, doubts: { decimal: decimals.doubt, dates: dates.doubt }, warnings, unsureInvest, abroad, sides };
}

/** «Fila 2 · buyPrices[0]: debe…», que cuenta lo enviado, con la fila del archivo y el título de la columna. */
export const inFileTerms = (error: string, lines: readonly number[]) => error.replace(/Fila (\d+) · (?:(\w+)(?:\[(\d)\])?[^:·]*: )?/g, (_, n: string, field?: string, level?: string) => {
  const key = field === 'buyPrices' ? `buy${+(level ?? 0) + 1}` : field === 'sellPrices' ? `sell${+(level ?? 0) + 1}` : field;
  const label = FIELD_LABEL[key as Field] as string | undefined;
  return `Fila ${lines[+n - 1] ?? n}${label ? `, «${label}»` : ''}: `;
});

type StoredOrder = Order & { levels: readonly number[] };

const pricesOf = (levels: readonly (Level | undefined)[]) => levels.filter((v): v is number => typeof v === 'number');
/**
 * Los precios que quedan sobre los que había; undefined si el archivo no dice nada de ellos. Subirlo otra vez deja lo mismo:
 * una celda vacía quita su nivel, salvo que detrás haya otro guardado del que el archivo no dice nada (correría un sitio, y
 * la siguiente subida lo quitaría), y lo que ya se puso por delante de su columna, porque faltaba el anterior, no se repite.
 */
const levelsLeft = (levels: Level[], had: readonly number[] = []) => {
  if (levels.every((v) => v === 'keep')) return undefined;
  const lastKept = had.findLastIndex((_, i) => levels[i] === 'keep');
  const prices = pricesOf(levels);
  const lastPrice = levels.findLastIndex((v) => typeof v === 'number');
  const alreadyIn = had.length <= lastPrice && levels.slice(0, lastPrice).includes('keep')
    && prices.every((p, i) => p === had[had.length - prices.length + i]);
  const left = alreadyIn ? [...had] : pricesOf(levels.map((v, i) => (v === 'keep' || (v == null && i < lastKept) ? had[i] : v)));
  return !left.length && !had.length ? undefined : left;
};

/**
 * La orden que queda al importar una fila sobre lo guardado; null si la fila no dice nada de ella. Un precio nuevo es otra
 * orden, y no hereda la fecha de la anterior; repetir el que había la conserva, si no ha pasado ya o si el archivo no la dice.
 */
function importedOrder(says: boolean | undefined, price: number | null | undefined, until: string | null | undefined, stored: StoredOrder | null, levels: readonly number[] | undefined, today: string, untilKnown = true): Order | null {
  if (says == null) return null;
  const old = stored?.active ? stored : null;
  if (says && old && price == null && until == null) return old;
  const same = price == null || (price === old?.price && (!untilKnown || (old.until != null && old.until >= today)));
  return orderToSave(says, price ?? old?.price, until ?? (same ? old?.until : null), levels ?? stored?.levels);
}

/** La fila como quedará guardada sobre el valor que ya está en la lista (`stored`), si está: es lo que se enseña y lo que se manda. */
export function overStored(row: ImportRow, stored: Item | undefined, { today, defaultInvest, unsure, sides }: { today: string; defaultInvest: number; unsure?: number; sides?: { buy: Side; sell: Side } }): ImportRow {
  const buyPrices = sides ? levelsLeft(sides.buy.levels, stored?.buyPrices) : row.buyPrices;
  const sellPrices = sides ? levelsLeft(sides.sell.levels, stored?.sellPrices) : row.sellPrices;
  const buy = importedOrder(row.orderActive, row.orderPrice, row.orderUntil, stored
    ? { active: stored.orderActive, price: stored.orderPrice, until: stored.orderUntil, levels: stored.buyPrices } : null, buyPrices, today, sides?.buy.untilKnown);
  const sell = importedOrder(row.sellOrderActive, row.sellOrderPrice, row.sellOrderUntil, stored
    ? { active: stored.sellOrderActive, price: stored.sellOrderPrice, until: stored.sellOrderUntil, levels: stored.sellPrices } : null, sellPrices, today, sides?.sell.untilKnown);
  return {
    ...row,
    ...(buyPrices && { buyPrices }),
    ...(sellPrices && { sellPrices }),
    ...(buy && buyOrderFields(buy)),
    ...(sell && sellOrderFields(sell)),
    ...(unsure != null && unsure !== (stored?.investAmount ?? defaultInvest) ? { investAmount: unsure } : {}),
  };
}

/**
 * Texto de un CSV: UTF-8 y, si los bytes no lo son (Excel en Windows guarda en Windows-1252),
 * Windows-1252, para que «Cotización» no llegue como «Cotizaci?n».
 */
export function decodeCsv(bytes: ArrayBuffer | Uint8Array): string {
  // El «Texto Unicode» de Excel.
  const [a, b] = new Uint8Array(bytes instanceof Uint8Array ? bytes.slice(0, 2) : bytes.slice(0, 2));
  if ((a === 0xff && b === 0xfe) || (a === 0xfe && b === 0xff)) return new TextDecoder(a === 0xff ? 'utf-16le' : 'utf-16be').decode(bytes);
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(bytes);
  } catch {
    return new TextDecoder('windows-1252').decode(bytes);
  }
}

/** CSV con «;» (Excel en español), «,» o tabuladores, con comillas. */
export function parseCsv(input: string): string[][] {
  let textIn = input.replace(/^\uFEFF/, '');
  const declared = textIn.match(/^sep=([;,\t])\r?\n/i);
  if (declared) textIn = textIn.slice(declared[0].length);
  const delimiters = [';', '\t', ','];
  let delim = declared?.[1] ?? ';';
  if (!declared) {
    // El que parte más líneas en las mismas columnas: una primera línea suelta («Titular: ANA, Cuenta 1234») o los
    // decimales con coma no deciden. Los separadores dentro de comillas no cuentan.
    let quoted = false;
    let counts = [0, 0, 0];
    const lines: number[][] = [];
    for (const c of textIn) {
      if (c === '"') quoted = !quoted;
      else if (!quoted && (c === '\n' || c === '\r')) {
        if (counts.some((n) => n > 0)) lines.push(counts);
        if (lines.length === 50) break;
        counts = [0, 0, 0];
      } else if (!quoted) {
        const index = delimiters.indexOf(c);
        if (index >= 0) counts[index] = counts[index]! + 1;
      }
    }
    if (lines.length < 50) lines.push(counts);
    const score = delimiters.map((_, d) => {
      const same = new Map<number, number>();
      for (const line of lines) same.set(line[d]!, (same.get(line[d]!) ?? 0) + 1);
      return Math.max(...[...same].map(([separators, times]) => separators * times));
    });
    delim = delimiters[score.indexOf(Math.max(...score))]!;
  }
  const out: string[][] = [];
  let row: string[] = [];
  let field = '';
  let quoted = false;
  for (let i = 0; i < textIn.length; i++) {
    const c = textIn[i]!;
    if (quoted) {
      if (c === '"' && textIn[i + 1] === '"') {
        field += '"';
        i++;
      } else if (c === '"') quoted = false;
      else field += c;
    } else if (c === '"' && field === '') quoted = true;
    else if (c === delim) {
      row.push(field);
      field = '';
    } else if (c === '\n' || c === '\r') {
      if (c === '\r' && textIn[i + 1] === '\n') i++;
      row.push(field);
      out.push(row);
      row = [];
      field = '';
    } else field += c;
  }
  if (quoted) throw new Error('El CSV contiene un campo entre comillas sin cerrar. Revisa el archivo o vuelve a exportarlo.');
  if (field || row.length) {
    row.push(field);
    out.push(row);
  }
  return out;
}

/** Bolsa escrita junto al ticker («4COP XETRA») → sufijo de Yahoo; valen también las de Google Finance («SAN BME»). */
const EXCHANGE_WORDS: Record<string, string> = {
  XETRA: '.DE', FRANKFURT: '.F', MADRID: '.MC', MCE: '.MC', PARIS: '.PA',
  LONDON: '.L', LONDRES: '.L', LSE: '.L', AMSTERDAM: '.AS', MILAN: '.MI', MILANO: '.MI',
};
/** Sufijos de Yahoo de una letra: no se confunden con la clase de acción («GRF.P»). */
const ONE_LETTER_MARKETS = new Set(['L', 'F', 'V', 'T', 'K', 'S']);

/**
 * Símbolos de Yahoo a probar para un ticker del fichero, en orden de preferencia:
 * «4COP XETRA» → 4COP.DE · «BME:SAN» → SAN.MC · «GRF.P» → GRF-P.MC, GRF-P · «ALM» con Madrid → ALM.MC, ALM.
 */
export function symbolCandidates(raw: string, defaultSuffix: string): string[] {
  const google = fromGoogle(raw);
  if (google !== raw) return [google];
  const sym = raw.trim().toUpperCase();
  const words = sym.split(/[\s.]+/);
  const exch = words.length === 2 ? EXCHANGE_WORDS[words[1]!] ?? googleMarket(words[1]!) : undefined;
  if (exch !== undefined) return [words[0]! + exch];
  const compact = sym.replace(/\s+/g, '');
  if (/^[A-Z]{2}[A-Z0-9]{9}\d$/.test(compact) || /^0P[A-Z0-9]{8}$/.test(compact)) return [compact];
  const cls = compact.match(/^([A-Z0-9]+)\.([A-Z])$/);
  if (cls && !ONE_LETTER_MARKETS.has(cls[2]!)) {
    const base = `${cls[1]}-${cls[2]}`;
    return [...new Set([defaultSuffix ? base + defaultSuffix : base, base, compact])];
  }
  if (!compact.includes('.') && defaultSuffix) return [compact + defaultSuffix, compact];
  return [compact];
}
