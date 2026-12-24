import { z } from '../zod.ts';
import { cents } from './money.ts';
import { MINOR_CURRENCIES, MINOR_RATE_FROM } from './ledger.ts';
import { INSTRUMENT_KINDS, INSTRUMENT_KIND_LABELS } from './kind.ts';
import { OPERATION_LABELS, OPERATION_TYPES, isIncome, type OperationType } from './operations.ts';
import { instrumentInputSchema, operationInputSchema, type Instrument, type OperationData } from './schemas.ts';

/** Una celda de la hoja de cálculo o del CSV, tal como la entrega el lector del archivo. */
export type Cell = string | number | boolean | Date | null | undefined;

export const IMPORT_FIELDS = {
  date: 'Fecha', ticker: 'Ticker / símbolo', isin: 'ISIN', name: 'Nombre del valor', type: 'Tipo de operación',
  shares: 'Cantidad / participaciones', price: 'Precio por unidad', amount: 'Importe', fees: 'Comisiones',
  currency: 'Divisa del valor', fxRate: 'Cambio: divisa por 1 €', broker: 'Bróker',
  withholdingEs: 'Retención España (€)', withholdingForeign: 'Retención origen (€)', splitRatio: 'Ratio del split', notes: 'Notas',
  transferRef: 'Referencia del traspaso',
  dayOrder: 'Orden del día', sourceRef: 'Nº de la fila de origen', lotRef: 'Scrip: Nº de su compra', needsReview: 'Por revisar', source: 'Origen', symbol: 'Cotización (Yahoo)', kind: 'Tipo de valor',
} as const;
export type ImportField = keyof typeof IMPORT_FIELDS;
/** Campos que solo trae el Excel del Registro de esta app: con ellos, lo exportado vuelve igual. Ningún bróker los da. */
export const OWN_EXPORT_FIELDS: readonly ImportField[] = ['dayOrder', 'sourceRef', 'lotRef', 'needsReview', 'source', 'symbol', 'kind'];
export type ColumnMap = Partial<Record<ImportField, number>>;
export const normalizeImportText = (v: Cell) => String(v ?? '').trim().normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[_\s.-]+/g, ' ');
const text = (v: Cell) => String(v ?? '').trim();
const aliases: Record<ImportField, string[]> = {
  date: ['fecha', 'date', 'trade date', 'transaction date', 'fecha operacion', 'fecha de operacion'],
  ticker: ['ticker', 'symbol', 'simbolo', 'codigo valor', 'simbolo yahoo'], isin: ['isin', 'codigo isin'],
  name: ['nombre', 'name', 'instrument', 'instrumento', 'producto', 'product', 'security', 'valor', 'denominacion', 'fondo', 'nombre del fondo'],
  type: ['tipo', 'type', 'operation', 'operacion', 'transaction type', 'tipo de operacion', 'tipo operacion', 'tipo de movimiento', 'tipo movimiento', 'movimiento', 'side', 'buy/sell', 'accion'],
  shares: ['cantidad', 'quantity', 'qty', 'shares', 'units', 'unidades', 'titulos', 'participaciones', 'numero de titulos', 'acciones'],
  price: ['precio', 'price', 'precio unitario', 'unit price', 'execution price'],
  amount: ['importe', 'amount', 'total', 'importe total', 'total eur', 'importe eur', 'importe total eur', 'net amount', 'neto', 'bruto', 'gross amount'],
  fees: ['comisiones', 'comision', 'fees', 'fee', 'commission', 'gastos'],
  currency: ['divisa', 'currency', 'moneda'], fxRate: ['cambio', 'fx', 'fx rate', 'exchange rate', 'tipo de cambio', 't/c'],
  broker: ['broker', 'intermediario', 'entidad'], withholdingEs: ['ret espana', 'retencion espana', 'retencion espana eur', 'retencion es'],
  withholdingForeign: ['ret origen', 'retencion origen', 'retencion origen eur', 'foreign tax'], splitRatio: ['split', 'ratio', 'split ratio', 'relacion'], notes: ['notas', 'nota', 'notes', 'observaciones', 'comentario', 'comentarios', 'comment', 'comments'],
  transferRef: ['referencia del traspaso', 'referencia traspaso', 'transfer ref', 'transferref'],
  dayOrder: ['orden del dia'], sourceRef: ['nº de la fila de origen'], lotRef: ['scrip: nº de su compra'], needsReview: ['por revisar'], source: ['origen'],
  // «Cotización» a secas es un precio en los extractos de los brókeres.
  symbol: ['cotizacion yahoo'],
  // El del valor (acción, ETF, fondo), no el de la operación.
  kind: ['tipo de valor'],
};
const headerText = (v: Cell) => normalizeImportText(v).replace(/[()€]/g, '').trim();

export function detectImportColumns(header: Cell[]): ColumnMap {
  const result: ColumnMap = {};
  for (const field of Object.keys(IMPORT_FIELDS) as ImportField[]) {
    const matches = header.flatMap((v, i) => aliases[field].includes(headerText(v)) ? [i] : []);
    // Dos fechas o dos importes no se resuelven por el orden de las columnas.
    if (matches.length === 1) result[field] = matches[0]!;
  }
  return result;
}

export function detectImportHeader(rows: Cell[][]): number {
  let best = 0, score = 0;
  rows.slice(0, 50).forEach((row, i) => {
    const count = Object.keys(detectImportColumns(row)).length;
    if (count > score) { best = i; score = count; }
  });
  return best;
}

const fieldNames = Object.keys(IMPORT_FIELDS) as [ImportField, ...ImportField[]];
export const importOptionsSchema = z.object({
  columns: z.partialRecord(z.enum(fieldNames), z.number().int().nonnegative()),
  dateFormat: z.enum(['auto', 'dmy', 'mdy']).default('auto'),
  numberFormat: z.enum(['auto', 'comma', 'dot']).default('auto'),
  defaultCurrency: z.string().regex(/^[A-Z]{3}$/).default('EUR'),
  defaultBroker: z.string().max(40).default(''),
  defaultType: z.enum(OPERATION_TYPES).optional(),
  typeMap: z.record(z.string(), z.enum([...OPERATION_TYPES, 'skip'])).default({}),
  amountCurrency: z.enum(['EUR', 'instrument']).optional(),
  amountIncludesFees: z.boolean().default(true),
  incomeIsNet: z.boolean().default(false),
});
export type ImportOptions = z.output<typeof importOptionsSchema>;

const typeAliases: Record<string, OperationType> = {
  compra: 'buy', buy: 'buy', purchase: 'buy', suscripcion: 'buy', subscription: 'buy',
  venta: 'sell', sell: 'sell', sale: 'sell', reembolso: 'sell', redemption: 'sell',
  'traspaso de salida': 'transfer_out', 'traspaso salida': 'transfer_out', 'transfer out': 'transfer_out',
  'traspaso de entrada': 'transfer_in', 'traspaso entrada': 'transfer_in', 'transfer in': 'transfer_in',
  dividendo: 'dividend', dividend: 'dividend', dividends: 'dividend', dividendos: 'dividend',
  scrip: 'scrip', 'scrip dividend': 'scrip', 'venta de derechos': 'rights_sale', 'venta derechos': 'rights_sale',
  'prima de emision': 'issue_premium', 'prima de asistencia': 'attendance_premium', split: 'split',
  'rights sale': 'rights_sale', 'issue premium': 'issue_premium', 'attendance premium': 'attendance_premium',
  // Los nombres de pantalla, que son los que lleva el Excel del Registro («Scrip (acciones liberadas)»).
  ...Object.fromEntries(OPERATION_TYPES.map((t) => [normalizeImportText(OPERATION_LABELS[t]), t])),
};
/**
 * Divisa de una celda. Las que son centésimas de otra («GBp», «GBX») se leen como la divisa entera y `per` = 100: el
 * registro va en libras, y 520 peniques leídos como 520 £ multiplicaban la compra por cien.
 */
export function importCurrency(value: Cell): { currency: string; per: number } {
  const raw = text(value);
  const major = Object.hasOwn(MINOR_CURRENCIES, raw) ? MINOR_CURRENCIES[raw]! : null;
  return major ? { currency: major, per: 100 } : { currency: raw.toUpperCase(), per: 1 };
}
export function importOperationType(value: Cell, options: ImportOptions): OperationType | 'skip' | undefined {
  const key = normalizeImportText(value);
  return options.typeMap[key] ?? typeAliases[key] ?? (options.columns.type == null ? options.defaultType : undefined);
}

/** «5,00 EUR» o «USD 12.50». Los peniques («GBp», «GBX») no están: quitarlos multiplicaría el precio por cien. */
const CURRENCY_CODE = 'EUR|USD|GBP|CHF|JPY|CAD|AUD|SEK|NOK|DKK|PLN|HKD';
const CURRENCY_AROUND = new RegExp(`^(?:${CURRENCY_CODE})(?=[-+(\\d])|(?<=[\\d)])(?:${CURRENCY_CODE})$`, 'g');

export function importNumber(value: Cell, format: ImportOptions['numberFormat']): number | null {
  if (value == null || value === '') return null;
  if (typeof value === 'number') {
    if (Number.isFinite(value)) return value;
    throw new Error('Número no válido.');
  }
  let s = text(value).replace(/[€$£\s\u00a0]/g, '').replace(CURRENCY_AROUND, '').replace(/^\+(?=\d)/, '');
  if (/^\(.*\)$/.test(s)) s = `-${s.slice(1, -1)}`;
  let decimal = format;
  if (decimal === 'auto') {
    if (s.includes(',') && s.includes('.')) decimal = s.lastIndexOf(',') > s.lastIndexOf('.') ? 'comma' : 'dot';
    // Con el mismo signo varias veces son miles seguro: 1.234.567.
    else if (/^-?\d{1,3}([.,]\d{3}){2,}$/.test(s)) decimal = s.includes('.') ? 'comma' : 'dot';
    else if (/^-?\d{1,3}[.,]\d{3}$/.test(s)) throw new Error(`«${text(value)}» es ambiguo: elige el separador decimal.`);
    else decimal = s.includes(',') ? 'comma' : 'dot';
  }
  const pattern = decimal === 'comma' ? /^-?(?:\d+|\d{1,3}(?:\.\d{3})+)(?:,\d+)?$/ : /^-?(?:\d+|\d{1,3}(?:,\d{3})+)(?:\.\d+)?$/;
  if (!pattern.test(s)) throw new Error(`«${text(value)}» no es un número.`);
  s = decimal === 'comma' ? s.replace(/\./g, '').replace(',', '.') : s.replace(/,/g, '');
  const n = Number(s);
  if (!Number.isFinite(n)) throw new Error('Número fuera de rango.');
  return n;
}

/**
 * Ratio de un split: acciones nuevas por cada antigua. Además de un número admite la proporción «nuevas:antiguas»
 * («1:3» o «1/3» en un contrasplit de 3 a 1). Escrito con decimales (0,3333), 300 acciones se quedan en 99,99 y
 * la venta de las 100 que hay de verdad ya no cuadra.
 */
export function importRatio(value: Cell, format: ImportOptions['numberFormat']): number | null {
  const parts = typeof value === 'string' ? value.trim().match(/^([^:/]+)[:/]([^:/]+)$/) : null;
  if (!parts) return importNumber(value, format);
  const fresh = importNumber(parts[1]!.trim(), format), old = importNumber(parts[2]!.trim(), format);
  if (!fresh || !old || fresh <= 0 || old <= 0) throw new Error(`Ratio «${text(value)}» no válido: escribe nuevas:antiguas, como 1:3.`);
  return fresh / old;
}

// Uno para todas las filas del archivo: crear el formateador cuesta mucho más que usarlo.
const MADRID_DAY = new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Madrid', year: 'numeric', month: '2-digit', day: '2-digit' });

/** El orden de las fechas de una columna: lo dice cualquiera que pase de 12; si ninguna lo dice, día/mes, como en España. */
export function dateOrder(values: readonly unknown[]): 'auto' | 'dmy' | 'mdy' {
  let local = false, dmy = false, mdy = false;
  for (const v of values) {
    const m = typeof v === 'string' && v.trim().match(/^(\d{1,2})[/.-](\d{1,2})[/.-](?:\d{4}|\d{2})(?!\d)/);
    if (!m) continue;
    local = true;
    if (+m[1]! > 12) dmy = true;
    if (+m[2]! > 12) mdy = true;
  }
  return !local || (dmy && mdy) ? 'auto' : mdy ? 'mdy' : 'dmy';
}

/** Hora detrás de la fecha: «9:05», «09:05:30.120» y, solo en las fechas AAAA-MM-DD, con zona. */
const TIME = '\\d{1,2}:\\d{2}(?::\\d{2}(?:\\.\\d+)?)?';
const ISO_DATE = new RegExp(`^(\\d{4})([-/.])(\\d{1,2})\\2(\\d{1,2})(?:(?:,? +|T)(${TIME})(Z|[+-]\\d{2}:?\\d{2})?)?$`);
const LOCAL_DATE = new RegExp(`^(\\d{1,2})[/.-](\\d{1,2})[/.-](\\d{4}|\\d{2})(?:,? +${TIME})?$`);

export function importDate(value: Cell, format: ImportOptions['dateFormat']): string {
  let y: number, m: number, d: number;
  if (typeof value === 'number' && value > 0 && value < 100000) value = new Date(Date.UTC(1899, 11, 30) + Math.floor(value) * 86400000);
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    y = value.getUTCFullYear(); m = value.getUTCMonth() + 1; d = value.getUTCDate();
  } else {
    const s = text(value).replace(/^(\d{4})(\d{2})(\d{2})$/, '$1-$2-$3');
    const iso = s.match(ISO_DATE);
    const local = s.match(LOCAL_DATE);
    if (iso?.[6]) {
      // Con zona horaria (23:30 UTC del 31/12 ya es el 1/1 en Madrid): el día fiscal es el de Madrid.
      const instant = new Date(`${iso[1]}-${iso[3]!.padStart(2, '0')}-${iso[4]!.padStart(2, '0')}T${iso[5]!.replace(/^\d:/, '0$&')}${iso[6].replace(/^([+-]\d{2})(\d{2})$/, '$1:$2')}`);
      if (Number.isNaN(instant.getTime())) throw new Error('Fecha no reconocida. Usa AAAA-MM-DD o indica el orden de día y mes.');
      const parts = MADRID_DAY.formatToParts(instant);
      const part = (type: string) => +parts.find((p) => p.type === type)!.value;
      y = part('year'); m = part('month'); d = part('day');
    } else if (iso) { y = +iso[1]!; m = +iso[3]!; d = +iso[4]!; }
    else if (local) {
      const a = +local[1]!, b = +local[2]!;
      if (format === 'auto' && a <= 12 && b <= 12 && a !== b) throw new Error(`Fecha «${s}» ambigua: elige día/mes o mes/día.`);
      const monthFirst = format === 'mdy' || (format === 'auto' && b > 12);
      // Con dos cifras, el año más cercano: «25» es 2025 y «98», 1998.
      y = +local[3]! + (local[3]!.length === 4 ? 0 : +local[3]! < 70 ? 2000 : 1900); m = monthFirst ? a : b; d = monthFirst ? b : a;
    } else throw new Error('Fecha no reconocida. Usa AAAA-MM-DD o indica el orden de día y mes.');
  }
  const date = new Date(Date.UTC(y, m - 1, d));
  if (y < 1900 || date.getUTCFullYear() !== y || date.getUTCMonth() !== m - 1 || date.getUTCDate() !== d) throw new Error('La fecha no existe.');
  return date.toISOString().slice(0, 10);
}

export interface ImportInstrument extends Instrument {
  key: string;
  problem?: string;
  /** Lo que dice el archivo, cuando su ticker ya es de otro valor de la cartera. */
  file?: { ticker: string; isin: string; name: string | null; kind: Instrument['kind'] };
}
const getCell = (row: Cell[], columns: ColumnMap, field: ImportField) => columns[field] == null ? null : row[columns[field]!];
export const importInstrumentKey = (row: Cell[], columns: ColumnMap) => text(getCell(row, columns, 'ticker') || getCell(row, columns, 'isin') || getCell(row, columns, 'name')).toUpperCase();

/** El tipo del valor como lo escribe el Excel del Registro; con otras palabras (o sin la columna), sin saber. */
const importKind = (value: Cell): Instrument['kind'] =>
  INSTRUMENT_KINDS.find((k) => normalizeImportText(INSTRUMENT_KIND_LABELS[k]) === normalizeImportText(value)) ?? null;

export function discoverImportInstruments(rows: Cell[][], options: ImportOptions, existing: Instrument[]): ImportInstrument[] {
  const found = new Map<string, ImportInstrument>();
  for (const row of rows) {
    if (importOperationType(getCell(row, options.columns, 'type'), options) === 'skip') continue;
    const key = importInstrumentKey(row, options.columns);
    if (!key) continue;
    const isin = text(getCell(row, options.columns, 'isin')).toUpperCase();
    const ticker = text(getCell(row, options.columns, 'ticker')).toUpperCase();
    // Primero por ticker: dos tickers de la cartera pueden compartir ISIN (un ETF en dos bolsas) y cada uno es el suyo.
    const known = existing.find((i) => i.ticker === key) ?? existing.find((i) => isin && i.isin?.toUpperCase() === isin);
    const rawCurrency = text(getCell(row, options.columns, 'currency'));
    const currency = (known?.currency === rawCurrency ? rawCurrency : importCurrency(rawCurrency).currency) || known?.currency || options.defaultCurrency;
    const kind = importKind(getCell(row, options.columns, 'kind'));
    const previous = found.get(key);
    if (previous) {
      if (previous.currency !== currency) previous.problem = 'Este valor tiene varias divisas en el archivo. Revisa qué columna identifica la divisa del valor.';
      // Con el ticker en conflicto cuenta el ISIN del archivo: dos filas de empresas distintas no se resuelven cambiando el identificador.
      const seen = previous.file?.isin ?? previous.isin;
      if (isin && seen && seen !== isin) previous.problem = 'El mismo identificador tiene varios ISIN en el archivo. Revisa la columna que identifica cada valor.';
      if (!previous.isin && isin) previous.isin = isin;
      continue;
    }
    const identityConflict = known && ticker && isin && known.isin && known.isin.toUpperCase() !== isin;
    found.set(key, {
      key, ticker: known?.ticker ?? (ticker || isin || key),
      symbol: known ? known.symbol : text(getCell(row, options.columns, 'symbol')).toUpperCase() || (/^0P[A-Z0-9]{8}(?:\.[A-Z]{1,3})?$/.test(ticker) ? ticker : null),
      name: known?.name ?? (text(getCell(row, options.columns, 'name')) || null),
      sector: known?.sector ?? null, isin: known?.isin ?? (isin || null), notes: known?.notes ?? null, currency,
      kind: known ? known.kind : kind,
      ...(identityConflict ? { problem: IDENTITY_CONFLICT, file: { ticker, isin, name: text(getCell(row, options.columns, 'name')) || null, kind } } : {}),
    });
  }
  return [...found.values()];
}

const IDENTITY_CONFLICT = 'Este ticker ya es de otro valor de tu cartera (el ISIN no coincide). Cámbiale el identificador; si es el mismo valor tras un split, deja la columna ISIN sin asignar.';

/** Los cambios hechos a mano sobre un valor del archivo. Con otro identificador, el choque de ticker e ISIN queda resuelto y manda lo del archivo. */
export function applyInstrumentChange(i: ImportInstrument, change: Partial<ImportInstrument> | undefined): ImportInstrument {
  const next = { ...i, ...change };
  if (!i.file || next.ticker === i.file.ticker || !next.ticker) return next;
  const own = { ...next, isin: i.file.isin, ...(next.problem === IDENTITY_CONFLICT ? { problem: undefined } : {}) };
  // Vinculado a otro de la cartera, sus datos; si es nuevo, los del archivo y no los del valor con el que chocaba.
  return change?.isin !== undefined ? own : { ...own, name: change?.name ?? i.file.name, symbol: change?.symbol ?? null, sector: null, notes: null, kind: i.file.kind };
}

/** ¿La celda es, entera, el nombre de un tipo de operación? Los textos se repiten en miles de filas: se recuerdan. */
const typeNames = new Map<string, boolean>();
const isTypeName = (v: Cell): boolean => {
  if (typeof v !== 'string' || v.length > 40 || !/^\s*[a-z]/i.test(v)) return false;
  let known = typeNames.get(v);
  if (known === undefined) {
    if (typeNames.size > 20_000) typeNames.clear();
    typeNames.set(v, (known = Object.hasOwn(typeAliases, normalizeImportText(v))));
  }
  return known;
};

/**
 * Columnas sin asignar (o tomadas por notas) que son la del tipo de operación, se titulen como se titulen: casi todas las
 * filas dicen uno; en Notas, todas. Si llama «compra» a una cantidad negativa habiendo positivas, no es la del tipo.
 */
export function typeColumns(rows: Cell[][], columns: ColumnMap): number[] {
  const assigned = new Set(Object.entries(columns).flatMap(([field, i]) => field === 'notes' ? [] : [i]));
  const names = new Map<number, number>(), like = new Map<number, number>(), against = new Set<number>();
  const count = (m: Map<number, number>, i: number) => m.set(i, (m.get(i) ?? 0) + 1);
  const negative = (row: Cell[]) => /^\(?-|^\(/.test(text(getCell(row, columns, 'shares')));
  const positive = rows.some((row) => /^\+?[\d.,]*[1-9]/.test(text(getCell(row, columns, 'shares'))));
  let total = 0;
  for (const row of rows) {
    if (row.every((v) => v == null || v === '')) continue;
    total++;
    row.forEach((v, i) => {
      if (assigned.has(i) || typeof v !== 'string') return;
      if (isTypeName(v)) {
        count(names, i); count(like, i);
        if (positive && typeAliases[normalizeImportText(v)] === 'buy' && negative(row)) against.add(i);
      } else if (v.length <= 40 && NOT_TRADE.test(normalizeImportText(v))) count(like, i);
    });
  }
  return [...names].filter(([i, n]) => !against.has(i) && (i === columns.notes ? n === total : n >= Math.min(2, total) && like.get(i)! > total * 2 / 3))
    .map(([i]) => i).sort((a, b) => a - b);
}

/** La columna de tipo la decide lo que contiene, no solo su título: la reconocida se cambia si no trae ninguno y otra sí. */
export function withTypeColumn(rows: Cell[][], columns: ColumnMap): ColumnMap {
  const { type, ...rest } = columns;
  if (type != null && rows.some((row) => isTypeName(row[type]))) return columns;
  const found = typeColumns(rows, rest);
  if (found.length === 1) {
    if (rest.notes === found[0]) delete rest.notes;
    return { ...rest, type: found[0]! };
  }
  // «Movimiento» u «Operación» con un número de orden no es el tipo.
  return type != null && !rows.some((row) => /\p{L}/u.test(text(row[type]))) ? rest : columns;
}

/** Textos que empiezan diciendo que la fila no es ni compra ni venta («Dividendo SAN», «Abono de dividendo»). Una palabra suelta más adelante no cuenta. */
const NOT_TRADE = new RegExp('^(?:(?:(?:cobro|abono|pago|cargo|ingreso|liquidacion|devolucion)s? (?:en (?:cuenta|efectivo) )?(?:(?:de|del|por) )?(?:(?:el|la|los|las) )?)?'
  + '(?:dividendos?|retencion(?:es)?|comision(?:es)?|traspasos?|custodia|cupon(?:es)?|intereses|derechos|contrasplit|desdoblamiento|prima de (?:emision|asistencia))'
  + '|venta (?:de )?derechos|(?:cash|ordinary) dividends?|(?:stock|reverse) split|custody fee|div|dividende?s?|withholding|tax|fees?|commissions?|interest|coupon|transfer|split|spin off|rights|scrip)\\b');
/** Los que solo escribe un bróker, y no siempre al principio («SCHD CASH DIVIDEND USD 0.25»). */
const BROKER_TEXT = /\b(?:(?:cash|ordinary) dividend|withholding tax|(?:stock|reverse) split|custody fee)\b/;
/** Empiezan igual, pero hablan de una compra o una venta: «Comisión 2 €», «Comisiones incluidas», «Dividendos reinvertidos», «Tax free». */
const ABOUT_TRADE = /\b(?:reinver|reinvest|incluid|included|gratis|free|exempt)|^(?:comision(?:es)?|fees?|commissions?)[: ]+(?:de |por )?(?:\d|cero|compra|venta)/;
const BUY_TEXT = /^(?:compra|recompra|suscripcion|reinversion|buy|bought|purchase|reinvest(?:ment|ed)?)\b/;
const SELL_TEXT = /^(?:venta|reembolso|sell|sold|sale)\b/;
/** Palabras de nombre de fondo o ETF: «Dividend Select Fund» es un valor y no un cobro. */
const FUND_NAME = /\b(?:fi|fil|fim|sicav|fcp|funds?|etf|ucits|aristocrats|select|split corp)\b/;

/**
 * Sin columna de tipo, la celda que dice al empezar que la fila no es del tipo que se le va a poner: un cobro, una comisión
 * o un traspaso, o una venta donde se leería una compra. El nombre de un fondo no cuenta, esté en la columna que esté.
 */
function contraryText(rows: Cell[][], columns: ColumnMap) {
  const fields = new Map((Object.entries(columns) as [ImportField, number][]).map(([field, i]) => [i, field]));
  const idOf = (row: Cell[]) => text(getCell(row, columns, 'isin') || getCell(row, columns, 'ticker'));
  /** Textos de cada columna y de cada valor en ella, y si puede ser la del nombre: siempre rellena y sin compras ni ventas escritas. */
  const read = (i: number) => {
    const all = new Set<string>(), byId = new Map<string, Set<string>>();
    let names = true;
    for (const row of rows) {
      if (row.every((v) => v == null || v === '')) continue;
      const s = normalizeImportText(row[i]), id = idOf(row);
      if (!s || BUY_TEXT.test(s) || SELL_TEXT.test(s)) names = false;
      all.add(s);
      byId.set(id, (byId.get(id) ?? new Set()).add(s));
    }
    return { all, byId, names };
  };
  const cache = new Map<number, ReturnType<typeof read>>();
  const column = (i: number) => { let c = cache.get(i); if (!c) cache.set(i, (c = read(i))); return c; };
  const isName = (s: string, i: number, id: string) => {
    if (!FUND_NAME.test(s)) return false;
    const c = column(i);
    // «Dividendo X» junto a «X» es un cobro de X.
    return c.names && (!id || c.byId.get(id)!.size === 1) && ![...c.all].some((t) => t && t !== s && s.endsWith(` ${t}`));
  };
  return (row: Cell[], type: OperationType | undefined): { value: string; index: number; trade: boolean } | undefined => {
    for (let i = 0; i < row.length; i++) {
      const v = row[i], field = fields.get(i);
      if (typeof v !== 'string' || (field && field !== 'notes' && field !== 'name')) continue;
      const s = normalizeImportText(v), found = (trade: boolean) => ({ value: v.trim(), index: i, trade });
      const written = isTypeName(v) ? typeAliases[s] : field ? undefined : BUY_TEXT.test(s) ? 'buy' : SELL_TEXT.test(s) && !NOT_TRADE.test(s) ? 'sell' : undefined;
      if (written === 'buy' || written === 'sell') {
        if (type && written !== type) return found(true);
        continue;
      }
      if ((type && type !== 'buy' && type !== 'sell') || ABOUT_TRADE.test(s)) continue;
      const id = idOf(row);
      // «SAN dividendo 0,25»: lo que sigue al valor, por su ticker o por el nombre que lleva en otra fila.
      const after = [normalizeImportText(getCell(row, columns, 'ticker')), ...(/ (?:div|retenc|comisi|split)/.test(s) ? column(i).byId.get(id) ?? [] : [])]
        .some((own) => own && s.startsWith(`${own} `) && NOT_TRADE.test(s.slice(own.length + 1)));
      if ((NOT_TRADE.test(s) || after || (field !== 'notes' && BROKER_TEXT.test(s))) && !isName(s, i, id)) return found(false);
    }
    return undefined;
  };
}

/** Compra o venta de cada fila según su signo; null si el archivo no lo dice con el signo. */
export type SignedType = (row: Cell[]) => 'buy' | 'sell' | undefined;

/**
 * Sin columna de tipo, los extractos (DEGIRO, IBKR) distinguen la venta por el signo: cantidad negativa o, si la cantidad
 * va sin signo, importe positivo (dinero que entra). Con todas las filas del mismo signo no dice nada: manda el tipo elegido.
 */
export function signedTypes(rows: Cell[][], options: ImportOptions): SignedType | null {
  if (options.columns.type != null || (options.defaultType && options.defaultType !== 'buy' && options.defaultType !== 'sell')) return null;
  // Si el tipo está escrito en alguna columna, manda lo escrito: por el signo, un dividendo sería una venta.
  if (typeColumns(rows, options.columns).length) return null;
  return bySigns(rows, options);
}

/** El signo, sin mirar si hay columna de tipo. */
function bySigns(rows: Cell[][], options: ImportOptions): SignedType | null {
  const sign = (row: Cell[], field: ImportField) => {
    try { return Math.sign(importNumber(getCell(row, options.columns, field), options.numberFormat) ?? 0); }
    catch { return 0; /* El número ilegible se avisa al leer su fila. */ }
  };
  const mixed = (signs: number[]) => signs.includes(1) && signs.includes(-1);
  const shares = rows.map((row) => sign(row, 'shares'));
  const bySign = (field: ImportField, sell: number): SignedType => (row) => { const s = sign(row, field); return s === 0 ? undefined : s === sell ? 'sell' : 'buy'; };
  if (mixed(shares)) return bySign('shares', -1);
  if (!shares.includes(-1) && mixed(rows.filter((_, i) => shares[i]).map((row) => sign(row, 'amount')))) return bySign('amount', 1);
  return null;
}

export function importMappingProblems(options: ImportOptions, bySign = false, typeHeaders: string[] = []): string[] {
  const errors: string[] = [];
  const c = options.columns;
  if (!/^[A-Z]{3}$/.test(options.defaultCurrency)) errors.push('Indica una divisa de tres letras, como EUR o USD.');
  if (c.date == null) errors.push('Indica la columna de fecha.');
  if (c.ticker == null && c.isin == null && c.name == null) errors.push('Indica una columna de ticker, ISIN o nombre del valor.');
  if (c.type == null && typeHeaders.length) errors.push(`Indica la columna de tipo de operación: puede ser ${typeHeaders.map((h) => `«${h}»`).join(' o ')}.`);
  else if (c.type == null && !options.defaultType && !bySign) errors.push('Indica la columna de tipo de operación o un tipo para todo el archivo.');
  if (c.amount != null && !options.amountCurrency) errors.push('Indica si los importes están en euros o en la divisa del valor.');
  const selected = Object.values(c);
  if (new Set(selected).size !== selected.length) errors.push('Una columna está asignada a varios campos. Revisa la correspondencia.');
  return errors;
}

export interface ImportPreviewRow { line: number; label: string; operation?: OperationData; errors: string[]; skipped?: boolean; /** Su texto dice que no es del tipo que le toca: se aparta y la persona decide. */ doubt?: boolean }

/** `accepted`: filas apartadas por su texto que la persona ha marcado. */
export function previewImport(rows: Cell[][], headerIndex: number, options: ImportOptions, instruments: ImportInstrument[], accepted?: ReadonlySet<number>): ImportPreviewRow[] {
  const byKey = new Map(instruments.map((i) => [i.key, i]));
  // Signo con el que el archivo apunta los cobros. Unos extractos los traen en positivo y otros en negativo (la caja
  // vista desde la inversión, como el Excel propio), y por eso el importe se toma sin signo. Pero un cobro con el
  // signo contrario al de la mayoría es su anulación, no otro cobro.
  let incomeSign = 0;
  for (const row of rows.slice(headerIndex + 1)) {
    const type = importOperationType(getCell(row, options.columns, 'type'), options);
    if (!type || type === 'skip' || !isIncome(type)) continue;
    try { incomeSign += Math.sign(importNumber(getCell(row, options.columns, 'amount'), options.numberFormat) ?? 0); }
    catch { /* El número ilegible se avisa al leer su fila. */ }
  }
  const signed = signedTypes(rows.slice(headerIndex + 1), options);
  // Una respuesta para todas las filas con el tipo vacío no puede hacer compras de las ventas: si el archivo lleva signo, manda.
  const unwritten = options.columns.type != null ? bySigns(rows.slice(headerIndex + 1), options) : null;
  const contrary = options.columns.type == null ? contraryText(rows.slice(headerIndex + 1), options.columns) : null;
  return rows.slice(headerIndex + 1).flatMap((row, index) => {
    if (row.every((v) => v == null || text(v) === '')) return [];
    const get = (f: ImportField) => getCell(row, options.columns, f);
    const result: ImportPreviewRow = { line: headerIndex + index + 2, label: importInstrumentKey(row, options.columns), errors: [] };
    let type = signed ? signed(row) : importOperationType(get('type'), options);
    if ((type === 'buy' || type === 'sell') && unwritten && !text(get('type'))) type = unwritten(row) ?? type;
    if (type === 'skip') return [{ ...result, skipped: true }];
    const other = contrary?.(row, type);
    if (other) {
      result.doubt = true;
      if (!accepted?.has(result.line)) {
        const title = text(rows[headerIndex]?.[other.index]) || `columna ${other.index + 1}`;
        result.errors.push(`«${other.value}» ${other.trade && type ? `no cuadra con «${OPERATION_LABELS[type]}»` : 'no parece una compra ni una venta'}. Márcala si lo es${other.index === options.columns.name ? '' : `, o elige «${title}» como tipo de operación`}.`);
      }
    }
    if (!type && signed) result.errors.push('Falta el signo que dice si es compra o venta.');
    else if (!type) result.errors.push(`Indica qué significa el tipo «${text(get('type')) || '(vacío)'}».`);
    const instrument = byKey.get(result.label);
    if (!instrument) result.errors.push('Falta identificar el valor.');
    else {
      const valid = instrumentInputSchema.safeParse(instrument);
      if (!valid.success) result.errors.push('Revisa el identificador (máximo 32 caracteres), el ISIN y la divisa del valor.');
      if (!/^[A-Z]{3}$/.test(instrument.currency)) result.errors.push('La divisa debe tener tres letras, como EUR o USD.');
      if (instrument.problem) result.errors.push(instrument.problem);
    }
    let date = '';
    try { date = importDate(get('date'), options.dateFormat); } catch (e) { result.errors.push((e as Error).message); }
    /** Los que ya tienen su error: decir además que faltan sería repetirlo. */
    const unread = new Set<ImportField>();
    const number = (field: ImportField) => {
      try { return importNumber(get(field), options.numberFormat); }
      catch (e) { unread.add(field); result.errors.push(`${IMPORT_FIELDS[field]}: ${(e as Error).message}`); return null; }
    };
    // Precio, comisiones e importe en peniques pasan a libras; el cambio, solo si también viene en peniques por euro.
    const rawCurrency = text(get('currency'));
    const per = instrument?.currency === rawCurrency ? 1 : importCurrency(rawCurrency).per;
    const major = (v: number | null) => (v == null ? null : v / per);
    const shares = number('shares'), price = major(number('price')), fees = Math.abs(major(number('fees')) ?? 0);
    const amount = options.amountCurrency === 'EUR' ? number('amount') : major(number('amount')), rawFx = number('fxRate');
    const fx = per > 1 && rawFx != null && rawFx >= MINOR_RATE_FROM ? rawFx / per : rawFx;
    const withholdingEs = number('withholdingEs'), withholdingForeign = number('withholdingForeign');
    let splitRatio: number | null = null;
    try { splitRatio = importRatio(get('splitRatio'), options.numberFormat); }
    catch (e) { result.errors.push(`${IMPORT_FIELDS.splitRatio}: ${(e as Error).message}`); }
    // Un scrip y un split no llevan importes, y un cobro apuntado en euros sin comisiones no usa el cambio.
    const noFx = type === 'scrip' || type === 'split' || (!!type && isIncome(type) && options.amountCurrency === 'EUR' && !fees);
    // Un valor en euros con el importe ya en euros no usa el cambio que traiga la fila (el del cobro en su divisa).
    const inEuros = instrument?.currency === 'EUR' && options.amountCurrency === 'EUR' && amount != null;
    const fxRate = inEuros ? 1 : fx ?? (instrument?.currency === 'EUR' || noFx ? 1 : null);
    if (!fxRate || fxRate <= 0) result.errors.push('Falta el cambio a euros de ese día.');
    if (instrument?.currency === 'EUR' && fxRate !== 1) result.errors.push('Para un valor en EUR, el tipo de cambio debe ser 1. Elige los importes en euros, corrige la divisa del valor o deja el cambio sin asignar.');
    const transfer = type === 'transfer_out' || type === 'transfer_in';
    if (type === 'buy' || type === 'sell' || transfer) {
      if (!shares && !unread.has('shares')) result.errors.push('Falta la cantidad de títulos o participaciones.');
      if (amount == null && price == null && !unread.has('amount') && !unread.has('price')) result.errors.push('Falta el importe o el precio de la operación.');
    } else if (type && type !== 'scrip' && type !== 'split' && amount == null && !unread.has('amount')) result.errors.push('Falta el importe del cobro.');
    if (type && isIncome(type) && amount != null && amount * (incomeSign < 0 ? -1 : 1) < 0)
      result.errors.push('El importe lleva el signo contrario al de los demás cobros del archivo: parece la anulación de un cobro. Excluye esta fila y la del cobro anulado, o corrige ese cobro a mano.');
    let amountEur = amount == null ? 0 : Math.abs(amount) / (options.amountCurrency === 'EUR' ? 1 : (fxRate ?? 1));
    if (type === 'buy' || type === 'sell') {
      const signedFee = type === 'buy' ? fees : -fees;
      if (amount == null) amountEur = (Math.abs(shares ?? 0) * (price ?? 0) + signedFee) / (fxRate ?? 1);
      else if (!options.amountIncludesFees) amountEur += signedFee / (fxRate ?? 1);
    } else if (transfer) {
      if (amount == null) amountEur = Math.abs(shares ?? 0) * (price ?? 0) / (fxRate ?? 1);
    } else if (type === 'scrip' || type === 'split') amountEur = 0;
    else if (options.incomeIsNet) amountEur += Math.abs(withholdingEs ?? 0) + Math.abs(withholdingForeign ?? 0) + fees / (fxRate ?? 1);
    // Un importe en euros lleva céntimos: 100 $ a 1,0853 no son 92,140422… €.
    amountEur = cents(amountEur);
    if (type && instrument && result.errors.length === 0) {
      const parsed = operationInputSchema.safeParse({
        date, ticker: instrument.ticker, type, shares: shares == null ? null : Math.abs(shares), price, fees, fxRate, amountEur,
        withholdingEs: withholdingEs == null ? null : Math.abs(withholdingEs), withholdingForeign: withholdingForeign == null ? null : Math.abs(withholdingForeign),
        splitRatio, broker: text(get('broker')) || options.defaultBroker || null, notes: text(get('notes')) || null,
        transferRef: text(get('transferRef')) || null, dayOrder: number('dayOrder'), sourceRef: number('sourceRef'), lotRef: number('lotRef'),
        needsReview: normalizeImportText(get('needsReview')) === 'si', source: normalizeImportText(get('source')) === 'manual' ? 'manual' : 'excel',
      });
      if (parsed.success) result.operation = parsed.data;
      else result.errors.push(...parsed.error.issues.map((e) => e.message));
    }
    return [result];
  });
}

/**
 * Ignora metadatos de importación: el mismo movimiento puede llegar en archivos distintos. El importe se compara
 * en céntimos: lo importado antes de redondearlo (92,140422… €) es la misma operación que llega ahora como 92,14 €.
 */
export function operationFingerprint(o: OperationData): string {
  const n = (value: number | null) => value == null ? null : Number(value.toPrecision(12));
  return JSON.stringify([o.date, o.ticker.toUpperCase(), o.type, n(o.shares), n(o.price), cents(o.amountEur), n(o.fees), n(o.fxRate),
    n(o.withholdingEs ?? 0), n(o.withholdingForeign ?? 0), n(o.splitRatio), normalizeImportText(o.broker), o.transferRef ?? null]);
}

/** Operaciones ya vistas, para avisar de «Posible duplicada». Sin bróker en una de las dos, coincide con cualquiera: se pudo asignar después. */
export function seenOperations(operations: readonly OperationData[] = []) {
  const brokers = new Map<string, Set<string>>();
  const movement = (o: OperationData) => operationFingerprint({ ...o, broker: null });
  const seen = {
    has(o: OperationData): boolean {
      const known = brokers.get(movement(o)), broker = normalizeImportText(o.broker);
      return !!known && (!broker || known.has('') || known.has(broker));
    },
    add(o: OperationData) {
      const key = movement(o), known = brokers.get(key);
      if (known) known.add(normalizeImportText(o.broker)); else brokers.set(key, new Set([normalizeImportText(o.broker)]));
    },
  };
  operations.forEach(seen.add);
  return seen;
}

/** Lo que puede separar un cobro apuntado a mano del que trae después el archivo: días y parte del importe. */
const SAME_INCOME_DAYS = 10;
const SAME_INCOME_RATIO = 0.05;

/**
 * Cobros del archivo que parecen uno ya registrado aunque no sean idénticos (otra fecha de valor, otro cambio): mismo
 * valor, mismo bróker o sin él en una parte, y fecha e importe parecidos. Cada registrado vale para uno solo, y el que
 * ya tiene su copia exacta en el archivo no cuenta. `valueOf`: el ticker de la posición, para casar dos bolsas.
 */
export function similarIncome(registered: readonly OperationData[], incoming: readonly OperationData[], valueOf: (ticker: string) => string = (t) => t): Set<OperationData> {
  const exact = seenOperations(registered), inFile = seenOperations(incoming);
  const free = new Map<string, Set<OperationData>>();
  for (const o of registered) {
    if (!isIncome(o.type) || inFile.has(o)) continue;
    const value = valueOf(o.ticker.toUpperCase());
    free.set(value, (free.get(value) ?? new Set()).add(o));
  }
  const days = (a: OperationData, b: OperationData) => Math.abs(Date.parse(a.date) - Date.parse(b.date)) / 86_400_000;
  const found = new Set<OperationData>();
  for (const o of incoming) {
    const candidates = isIncome(o.type) ? free.get(valueOf(o.ticker.toUpperCase())) : undefined;
    if (!candidates || exact.has(o)) continue;
    const broker = normalizeImportText(o.broker);
    let best: OperationData | undefined;
    for (const r of candidates) {
      const other = normalizeImportText(r.broker);
      if (broker && other && broker !== other) continue;
      if (days(o, r) > SAME_INCOME_DAYS || Math.abs(cents(o.amountEur - r.amountEur)) > r.amountEur * SAME_INCOME_RATIO + 1e-9) continue;
      if (!best || days(o, r) < days(o, best)) best = r;
    }
    if (!best) continue;
    candidates.delete(best);
    found.add(o);
  }
  return found;
}
