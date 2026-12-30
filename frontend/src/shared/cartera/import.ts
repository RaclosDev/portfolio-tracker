import { z } from '../zod.ts';
import { cents } from './money.ts';
import { identityByTicker, MINOR_CURRENCIES, MINOR_RATE_FROM, paidFor } from './ledger.ts';
import { companyKey } from './exposure.ts';
import { ES_WITHHOLDING_RATE } from './tax.ts';
import { fundByTransfer, INSTRUMENT_KINDS, INSTRUMENT_KIND_LABELS } from './kind.ts';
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
  sector: 'Sector del valor', instrumentNotes: 'Notas del valor',
} as const;
export type ImportField = keyof typeof IMPORT_FIELDS;
/** Campos que solo trae el Excel del Registro de esta app: con ellos, lo exportado vuelve igual. Ningún bróker los da. */
export const OWN_EXPORT_FIELDS: readonly ImportField[] = ['dayOrder', 'sourceRef', 'lotRef', 'needsReview', 'source', 'symbol', 'kind', 'sector', 'instrumentNotes'];
export type ColumnMap = Partial<Record<ImportField, number>>;
export const normalizeImportText = (v: Cell) => String(v ?? '').trim().normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[_\s.-]+/g, ' ');
/** «-», «--» y «n/a» son la celda vacía de muchos extractos. */
const BLANK = /^(?:[-\u2013\u2014]+|n\/a|not available)$/i;
const text = (v: Cell) => { const s = String(v ?? '').trim(); return BLANK.test(s) ? '' : s; };
export const cellTextOf = text;
const aliases: Record<ImportField, string[]> = {
  date: ['fecha', 'date', 'trade date', 'transaction date', 'fecha operacion', 'fecha de operacion'],
  ticker: ['ticker', 'symbol', 'simbolo', 'codigo valor', 'simbolo yahoo'], isin: ['isin', 'codigo isin'],
  name: ['nombre', 'name', 'instrument', 'instrumento', 'producto', 'product', 'security', 'valor', 'denominacion', 'fondo', 'nombre del fondo'],
  type: ['tipo', 'type', 'operation', 'operacion', 'transaction type', 'tipo de operacion', 'tipo operacion', 'tipo de movimiento', 'tipo movimiento', 'movimiento', 'side', 'buy/sell', 'c/v', 'compra/venta', 'accion'],
  shares: ['cantidad', 'quantity', 'qty', 'shares', 'units', 'unidades', 'titulos', 'participaciones', 'numero de titulos', 'nº titulos', 'nº de titulos', 'nº de participaciones', 'acciones'],
  price: ['precio', 'price', 'precio unitario', 'unit price', 'execution price'],
  amount: ['importe', 'amount', 'total', 'importe total', 'total eur', 'importe eur', 'importe total eur', 'net amount', 'neto', 'bruto', 'gross amount', 'proceeds'],
  fees: ['comisiones', 'comision', 'fees', 'fee', 'commission', 'gastos', 'fees & comm', 'comm/fee'],
  currency: ['divisa', 'currency', 'moneda'], fxRate: ['cambio', 'fx', 'fx rate', 'exchange rate', 'tipo de cambio', 't/c'],
  broker: ['broker', 'intermediario', 'entidad'], withholdingEs: ['ret espana', 'retencion espana', 'retencion espana eur', 'retencion es'],
  withholdingForeign: ['ret origen', 'retencion origen', 'retencion origen eur', 'foreign tax', 'withholding tax'], splitRatio: ['split', 'ratio', 'split ratio', 'relacion'], notes: ['notas', 'nota', 'notes', 'observaciones', 'comentario', 'comentarios', 'comment', 'comments'],
  transferRef: ['referencia del traspaso', 'referencia traspaso', 'transfer ref', 'transferref'],
  dayOrder: ['orden del dia'], sourceRef: ['nº de la fila de origen'], lotRef: ['scrip: nº de su compra'], needsReview: ['por revisar'], source: ['origen'],
  // «Cotización» a secas es un precio en los extractos de los brókeres.
  symbol: ['cotizacion yahoo'],
  // El del valor (acción, ETF, fondo), no el de la operación.
  kind: ['tipo de valor'], sector: ['sector del valor'], instrumentNotes: ['notas del valor'],
};
const headerText = (v: Cell) => normalizeImportText(v).replace(/[()€]/g, '').trim();

const TITLE_CODE = /[£$]|\b(?:eur|usd|gbp|chf|jpy|cad|aud|sek|nok|dkk|pln|hkd)\b/g;
export function detectImportColumns(header: Cell[]): ColumnMap {
  const result: ColumnMap = {};
  for (const field of Object.keys(IMPORT_FIELDS) as ImportField[]) {
    const find = (title: (v: Cell) => string) => header.flatMap((v, i) => aliases[field].includes(title(v)) ? [i] : []);
    const exact = find(headerText);
    // «Precio USD» o «Fee (EUR)»: la divisa del título no cambia de qué es la columna.
    const matches = exact.length || !(field === 'price' || field === 'amount' || field === 'fees') ? exact : find((v) => headerText(v).replace(TITLE_CODE, ' ').trim());
    // Dos fechas o dos importes no se resuelven por el orden de las columnas.
    if (matches.length === 1) result[field] = matches[0]!;
  }
  // El «Número» de DEGIRO son los títulos: solo junto a un ISIN y un precio, que en otros archivos es el de la orden.
  if (result.shares == null && result.isin != null && result.price != null) {
    const numbers = header.flatMap((v, i) => headerText(v) === 'numero' ? [i] : []);
    if (numbers.length === 1) result.shares = numbers[0]!;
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

/**
 * Los extractos de IBKR repiten cada orden en sus ejecuciones, en los lotes que cierra y en los subtotales, y lo dicen en
 * una columna: solo cuentan las órdenes. Las demás filas quedan vacías, para no mover los números de fila.
 */
export function orderRows(rows: Cell[][], headerIndex: number): Cell[][] {
  const column = (rows[headerIndex] ?? []).findIndex((v) => /^(?:data ?discriminator|level ?of ?detail)$/.test(normalizeImportText(v)));
  if (column < 0) return rows;
  const level = (row: Cell[]) => normalizeImportText(row[column]);
  const kept = ['order', 'trade', 'execution'].find((name) => rows.some((row, i) => i > headerIndex && level(row) === name));
  return rows.map((row, i) => i <= headerIndex || level(row) === kept ? row : []);
}

const fieldNames = Object.keys(IMPORT_FIELDS) as [ImportField, ...ImportField[]];
export const importOptionsSchema = z.object({
  columns: z.partialRecord(z.enum(fieldNames), z.number().int().nonnegative()),
  dateFormat: z.enum(['auto', 'dmy', 'mdy']).default('auto'),
  numberFormat: z.enum(['auto', 'comma', 'dot']).default('auto'),
  /** La de los valores cuya divisa no dice el archivo; `currencyChosen`, si la ha elegido la persona. */
  currencyChosen: z.boolean().default(false),
  defaultCurrency: z.string().regex(/^[A-Z]{3}$/).default('EUR'),
  defaultBroker: z.string().max(40).default(''),
  defaultType: z.enum(OPERATION_TYPES).optional(),
  typeMap: z.record(z.string(), z.enum([...OPERATION_TYPES, 'skip'])).default({}),
  amountCurrency: z.enum(['EUR', 'instrument']).optional(),
  /** Sin tipo, sin texto y con las cantidades sin signo: qué es un importe negativo. */
  negativeAmount: z.enum(['buy', 'sell']).optional(),
  amountIncludesFees: z.boolean().default(true),
  incomeIsNet: z.boolean().default(false),
  /** Las columnas se cambiaron a mano: el formato conocido del archivo no se usa. */
  manual: z.boolean().default(false),
});
export type ImportOptions = z.output<typeof importOptionsSchema>;

const typeAliases: Record<string, OperationType> = {
  compra: 'buy', cpa: 'buy', buy: 'buy', purchase: 'buy', suscripcion: 'buy', subscription: 'buy',
  venta: 'sell', vta: 'sell', sell: 'sell', sale: 'sell', reembolso: 'sell', redemption: 'sell',
  'traspaso de salida': 'transfer_out', 'traspaso salida': 'transfer_out', 'transfer out': 'transfer_out',
  'traspaso de entrada': 'transfer_in', 'traspaso entrada': 'transfer_in', 'transfer in': 'transfer_in',
  dividendo: 'dividend', dividend: 'dividend', dividends: 'dividend', dividendos: 'dividend',
  scrip: 'scrip', 'scrip dividend': 'scrip', 'venta de derechos': 'rights_sale', 'venta derechos': 'rights_sale',
  'prima de emision': 'issue_premium', 'prima de asistencia': 'attendance_premium', split: 'split',
  'rights sale': 'rights_sale', 'issue premium': 'issue_premium', 'attendance premium': 'attendance_premium',
  // Los nombres de pantalla, que son los que lleva el Excel del Registro («Scrip (acciones liberadas)»).
  ...Object.fromEntries(OPERATION_TYPES.map((t) => [normalizeImportText(OPERATION_LABELS[t]), t])),
};
/** «VTA.» normalizado deja un espacio detrás. */
const typeOfText = (v: Cell): OperationType | undefined => {
  const key = normalizeImportText(v).trim();
  return Object.hasOwn(typeAliases, key) ? typeAliases[key] : undefined;
};
/**
 * Divisa de una celda. Las que son centésimas de otra («GBp», «GBX») se leen como la divisa entera y `per` = 100: el
 * registro va en libras, y 520 peniques leídos como 520 £ multiplicaban la compra por cien.
 */
export function importCurrency(value: Cell): { currency: string; per: number } {
  const raw = text(value), upper = raw.toUpperCase();
  const minor = [raw, upper].find((v) => Object.hasOwn(MINOR_CURRENCIES, v));
  return minor ? { currency: MINOR_CURRENCIES[minor]!, per: 100 } : { currency: SIGNS[raw] ?? (/^EUROS?$/.test(upper) ? 'EUR' : upper), per: 1 };
}
const SIGNS: Record<string, string> = { '€': 'EUR', '£': 'GBP', $: 'USD' };
export function importOperationType(value: Cell, options: ImportOptions): OperationType | 'skip' | undefined {
  const key = normalizeImportText(value);
  return options.typeMap[key] ?? typeOfText(value) ?? (options.columns.type == null ? options.defaultType : undefined);
}

/** «5,00 EUR» o «USD 12.50». Los peniques («GBp», «GBX») no están: quitarlos multiplicaría el precio por cien. */
const CURRENCY_CODE = 'EUR|USD|GBP|CHF|JPY|CAD|AUD|SEK|NOK|DKK|PLN|HKD';
const CODE = new RegExp(`^(?:${CURRENCY_CODE})$`);
const CURRENCY_AROUND = new RegExp(`^(?:${CURRENCY_CODE})(?=[-+(\\d])|(?<=[\\d)])(?:${CURRENCY_CODE})$`, 'g');

const WRITTEN_CODE = new RegExp(`(?<![A-Z])(?:${CURRENCY_CODE})(?![A-Z])`, 'g');
/** Las divisas escritas en un texto, por su código o su símbolo; «$» a secas, el de cualquier dólar. */
function writtenCurrencies(value: Cell): string[] {
  if (typeof value !== 'string') return [];
  const codes = value.toUpperCase().match(WRITTEN_CODE) ?? [];
  const signs = [...value].flatMap((c) => c === '$' && !codes.length ? ['$'] : c === '€' || c === '£' ? [SIGNS[c]!] : []);
  return [...new Set([...codes, ...signs])];
}
const DOLLARS = new Set(['USD', 'CAD', 'AUD', 'HKD', 'NZD', 'SGD', 'MXN']);
const sameCurrency = (written: string, currency: string) =>
  written === '$' ? DOLLARS.has(currency) : written === importCurrency(currency).currency;

export function importNumber(value: Cell, format: ImportOptions['numberFormat']): number | null {
  if (value == null || value === '' || (typeof value === 'string' && !text(value))) return null;
  if (typeof value === 'number') {
    if (Number.isFinite(value)) return value;
    throw new Error('Número no válido.');
  }
  let s = text(value).replace(/[€$£\s\u00a0]/g, '').replace(CURRENCY_AROUND, '').replace(/^\+(?=\d)/, '');
  if (/^\(.*\)$/.test(s)) s = `-${s.slice(1, -1)}`;
  let decimal = format;
  if (decimal === 'auto') {
    if (s.includes(',') && s.includes('.')) decimal = s.lastIndexOf(',') > s.lastIndexOf('.') ? 'comma' : 'dot';
    // «0,125» no son miles.
    else if (/^-?0[.,]\d+$/.test(s)) decimal = s.includes(',') ? 'comma' : 'dot';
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

/**
 * El orden de las fechas de una columna: lo dice cualquiera que pase de 12. Si ninguna lo dice, día/mes, como en España,
 * salvo que la columna se titule en inglés: ahí 03/04 puede ser de marzo o de abril, y se pregunta.
 */
export function dateOrder(values: readonly unknown[], title?: Cell): 'auto' | 'dmy' | 'mdy' {
  let local = false, dmy = false, mdy = false;
  for (const v of values) {
    const m = typeof v === 'string' && v.trim().match(/^(\d{1,2})[/.-](\d{1,2})[/.-](?:\d{4}|\d{2})(?!\d)/);
    if (!m) continue;
    local = true;
    if (+m[1]! > 12) dmy = true;
    if (+m[2]! > 12) mdy = true;
  }
  if (!local || (dmy && mdy)) return 'auto';
  return mdy ? 'mdy' : dmy || !/\b(?:date|time|timestamp)\b/.test(normalizeImportText(title as Cell)) ? 'dmy' : 'auto';
}

/** Hora detrás de la fecha: «9:05», «09:05:30.120» y, solo en las fechas AAAA-MM-DD, con zona. */
const TIME = '\\d{1,2}:\\d{2}(?::\\d{2}(?:\\.\\d+)?)?';
const ISO_DATE = new RegExp(`^(\\d{4})([-/.])(\\d{1,2})\\2(\\d{1,2})(?:(?:,? +|T)(${TIME}) ?(Z|UTC|GMT|[+-]\\d{2}:?\\d{2})?)?$`);
const LOCAL_DATE = new RegExp(`^(\\d{1,2})[/.-](\\d{1,2})[/.-](\\d{4}|\\d{2})(?:,? +${TIME}(?: ?[AP]M)?)?$`, 'i');
/** «May 5, 2020, 10:10:57 PM» y «02-Apr-2025». */
const MONTHS = ['jan|ene', 'feb', 'mar', 'apr|abr', 'may', 'jun', 'jul', 'aug|ago', 'sep', 'oct', 'nov', 'dec|dic'].map((m) => new RegExp(`^(?:${m})[a-z]*$`, 'i'));
const NAMED_DATE = new RegExp(`^(?:([a-z]{3,10})\\.? (\\d{1,2}),? (\\d{4})|(\\d{1,2})[- /]([a-z]{3,10})\\.?[- /](\\d{4}|\\d{2}))(?:,? +${TIME}(?: ?[AP]M)?)?$`, 'i');
const namedDate = (s: string) => {
  const m = s.match(NAMED_DATE), month = m ? MONTHS.findIndex((name) => name.test(m[1] ?? m[5]!)) + 1 : 0;
  if (!m || !month) return s;
  const year = m[3] ?? (m[6]!.length === 4 ? m[6]! : `${+m[6]! < 70 ? 20 : 19}${m[6]}`);
  return `${year}-${month}-${m[2] ?? m[4]}`;
};

export function importDate(value: Cell, format: ImportOptions['dateFormat']): string {
  let y: number, m: number, d: number;
  if (typeof value === 'number' && value > 0 && value < 100000) value = new Date(Date.UTC(1899, 11, 30) + Math.floor(value) * 86400000);
  if (value instanceof Date && !Number.isNaN(value.getTime())) {
    y = value.getUTCFullYear(); m = value.getUTCMonth() + 1; d = value.getUTCDate();
  } else {
    const s = namedDate(text(value).replace(/^(\d{4})(\d{2})(\d{2})(?:[;, ]\d{6})?$/, '$1-$2-$3'));
    const iso = s.match(ISO_DATE);
    const local = s.match(LOCAL_DATE);
    if (iso?.[6]) {
      // Con zona horaria (23:30 UTC del 31/12 ya es el 1/1 en Madrid): el día fiscal es el de Madrid.
      const instant = new Date(`${iso[1]}-${iso[3]!.padStart(2, '0')}-${iso[4]!.padStart(2, '0')}T${iso[5]!.replace(/^\d:/, '0$&')}${/^[+-]/.test(iso[6]) ? iso[6].replace(/^([+-]\d{2})(\d{2})$/, '$1:$2') : 'Z'}`);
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
  /** Lo que dice el archivo de un valor que se ha tomado por uno de la cartera; la divisa, vacía si no la dice. */
  file?: { ticker: string; isin: string; name: string | null; symbol: string | null; kind: Instrument['kind']; currency: string };
  /** Su ISIN más reciente en el archivo, si no es el único o no es el guardado, y el último día que sale. */
  newIsin?: { isin: string; date: string };
  /** Con `newIsin` o un cambio de ISIN demostrado: es el mismo valor y estrena ISIN. */
  renewed?: boolean;
  /** Elegido a mano: es este otro valor del archivo; nulo, ninguno. Sin elegir, lo que demuestre el archivo. */
  joins?: string | null;
  /** El valor del archivo del que toma los datos. */
  joined?: string;
}
const getCell = (row: Cell[], columns: ColumnMap, field: ImportField) => columns[field] == null ? null : row[columns[field]!];
export const importInstrumentKey = (row: Cell[], columns: ColumnMap) => text(getCell(row, columns, 'ticker') || getCell(row, columns, 'isin') || getCell(row, columns, 'name')).toUpperCase();

/** El tipo del valor como lo escribe el Excel del Registro; con otras palabras (o sin la columna), sin saber. */
const importKind = (value: Cell): Instrument['kind'] =>
  INSTRUMENT_KINDS.find((k) => normalizeImportText(INSTRUMENT_KIND_LABELS[k]) === normalizeImportText(value)) ?? null;

const isCurrency = (v: Cell) => { const { currency, per } = importCurrency(v); return per > 1 || CODE.test(currency); };
/** Columnas que solo traen divisas. */
function currencyColumns(header: Cell[], rows: Cell[][]): number[] {
  const width = Math.max(header.length, ...rows.slice(0, 50).map((row) => row.length));
  return Array.from({ length: width }, (_, i) => i).filter((i) => {
    const values = [...new Set(rows.map((row) => text(row[i])).filter(Boolean))];
    return values.length > 0 && values.every((v) => /^[A-Z]{3}$/i.test(v) || isCurrency(v)) && values.some(isCurrency);
  });
}
const CURRENCY_WORD = /\b(?:divisas?|monedas?|currency|ccy)\b/;
/** De qué es la divisa de esa columna: «Currency (Price / share)» o «Divisa del precio». Vacío si no lo dice; null si no es de divisa. */
const currencyOf = (title: Cell) => {
  const s = headerText(title);
  return CURRENCY_WORD.test(s) ? s.replace(CURRENCY_WORD, ' ').replace(/\b(?:de|del|la|el|los|las|of|the)\b/g, ' ').replace(/\s+/g, ' ').trim() : null;
};

/**
 * Las divisas que el archivo dice para una cifra: en la celda, en la columna de divisa que la acompaña (la de al lado sin
 * título, o la que la nombra) o en el título. Vacío si no dice ninguna.
 */
type Evidence = ((row: Cell[], field: ImportField) => string[]) & { /** La columna que acompaña a la cifra. */ companion: (field: ImportField) => number | undefined };
function currencyEvidence(header: Cell[], rows: Cell[][], columns: ColumnMap): Evidence {
  const codes = currencyColumns(header, rows);
  const beside = new Map<ImportField, number | undefined>();
  const companion = (field: ImportField) => {
    if (columns[field] == null) return undefined;
    if (!beside.has(field)) {
      const i = columns[field]!, title = headerText(header[i]);
      const named = codes.filter((c) => { const of = currencyOf(header[c]); return !!of && !!title && (title === of || title.startsWith(`${of} `) || of.startsWith(`${title} `)); });
      beside.set(field, codes.includes(i + 1) && !text(header[i + 1]) ? i + 1 : named.length === 1 ? named[0]
        // El estado de cuenta de DEGIRO: «Variación» lleva la divisa y la cifra va detrás, sin título.
        : !title && codes.includes(i - 1) ? i - 1 : undefined);
    }
    return beside.get(field);
  };
  return Object.assign((row: Cell[], field: ImportField) => {
    const i = columns[field];
    if (i == null || row[i] == null || row[i] === '') return [];
    const own = writtenCurrencies(row[i]);
    if (own.length) return own;
    const next = companion(field), code = next == null ? '' : text(row[next]);
    if (code) return [importCurrency(code).currency];
    const title = writtenCurrencies(header[i]);
    return title.length === 1 ? title : [];
  }, { companion });
}

/** Las columnas de divisa que nadie ha usado: también pueden ser la respuesta a en qué divisa está cada valor. */
export const freeCurrencyColumns = (header: Cell[], rows: Cell[][], columns: ColumnMap): number[] => {
  const taken = new Set(Object.values(columns));
  return currencyColumns(header, rows).filter((i) => !taken.has(i));
};

/** La divisa del valor según su fila: la de su columna, la del precio o, si los importes no van en euros, la del importe. */
function rowCurrency(row: Cell[], options: ImportOptions, evidence: Evidence, known?: Instrument): string | undefined {
  const raw = text(getCell(row, options.columns, 'currency'));
  if (raw) return known?.currency === raw ? raw : importCurrency(raw).currency;
  const price = evidence(row, 'price')[0], amount = options.amountCurrency === 'EUR' ? undefined : evidence(row, 'amount')[0];
  const written = price ?? amount;
  if (!written) return undefined;
  if (known && sameCurrency(written, known.currency)) return known.currency;
  return written === '$' ? (DOLLARS.has(options.defaultCurrency) ? options.defaultCurrency : 'USD') : written;
}

/** En qué están los importes, si el archivo lo dice de todos. */
export function writtenAmountCurrency(header: Cell[], rows: Cell[][], options: ImportOptions): ImportOptions['amountCurrency'] {
  if (options.columns.amount == null) return undefined;
  const evidence = currencyEvidence(header, rows, options.columns);
  let euros = true, own = true, any = false;
  for (const row of rows) {
    if (!text(getCell(row, options.columns, 'amount'))) continue;
    const written = evidence(row, 'amount')[0];
    if (!written) return undefined;
    any = true;
    if (written !== 'EUR') euros = false;
    const currency = rowCurrency(row, { ...options, amountCurrency: 'instrument' }, evidence);
    if (!currency || !sameCurrency(written, currency)) own = false;
  }
  return !any ? undefined : euros ? 'EUR' : own ? 'instrument' : undefined;
}

/** País del ISIN sin euro. Los códigos XS y EU son de emisiones internacionales. */
const EURO_ISIN = /^(?:AT|BE|BG|CY|DE|EE|ES|EU|FI|FR|GR|HR|IE|IT|LT|LU|LV|MT|NL|PT|SI|SK|XS)/;
/**
 * ¿Hay que preguntar la divisa? El archivo no la dice y algo apunta a otra: un valor de fuera de la zona euro o una columna
 * con otras divisas. No si el importe en euros es la cantidad por el precio: el bróker lo apunta todo en euros.
 */
export function asksCurrency(header: Cell[], rows: Cell[][], options: ImportOptions, existing: Instrument[]): boolean {
  if (options.currencyChosen || options.columns.currency != null) return false;
  const evidence = currencyEvidence(header, rows, options.columns), taken = new Set(Object.values(options.columns));
  const others = currencyColumns(header, rows).filter((i) => !taken.has(i));
  return rows.some((row) => {
    const isin = text(getCell(row, options.columns, 'isin')).toUpperCase(), key = importInstrumentKey(row, options.columns);
    if (!key || existing.some((i) => i.ticker === key || (isin && i.isin?.toUpperCase() === isin)) || rowCurrency(row, options, evidence)) return false;
    if (importOperationType(getCell(row, options.columns, 'type'), options) === 'skip') return false;
    if (!(/^[A-Z]{2}[A-Z0-9]{9}\d$/.test(isin) && !EURO_ISIN.test(isin)) && !others.some((i) => isCurrency(row[i]) && importCurrency(row[i]).currency !== 'EUR')) return false;
    if (options.amountCurrency !== 'EUR') return true;
    try {
      const [shares, price, amount, fees] = (['shares', 'price', 'amount', 'fees'] as const).map((f) => Math.abs(importNumber(getCell(row, options.columns, f), options.numberFormat) ?? 0)) as [number, number, number, number];
      if (!price || !amount) return !!price;
      return Math.abs(amount - shares * price) > amount * 0.01 + fees + (options.columns.fees == null ? 2 : 0.02);
    } catch { return false; /* El número ilegible se avisa al leer su fila. */ }
  });
}

/** `header`: los títulos, que también pueden decir la divisa («Precio USD»). */
export function discoverImportInstruments(rows: Cell[][], options: ImportOptions, existing: Instrument[], header: Cell[] = []): ImportInstrument[] {
  const found = new Map<string, ImportInstrument>(), unstated = new Set<ImportInstrument>();
  const evidence = currencyEvidence(header, rows, options.columns);
  const foreign = options.columns.currency != null && rows.some((row) => { const v = text(getCell(row, options.columns, 'currency')); return v && importCurrency(v).currency !== 'EUR'; });
  for (const row of rows) {
    if (importOperationType(getCell(row, options.columns, 'type'), options) === 'skip') continue;
    const key = importInstrumentKey(row, options.columns);
    if (!key) continue;
    const isin = text(getCell(row, options.columns, 'isin')).toUpperCase();
    const ticker = text(getCell(row, options.columns, 'ticker')).toUpperCase();
    // Primero por ticker: dos tickers de la cartera pueden compartir ISIN (un ETF en dos bolsas) y cada uno es el suyo.
    const known = existing.find((i) => i.ticker === key) ?? existing.find((i) => isin && i.isin?.toUpperCase() === isin);
    const written = rowCurrency(row, options, evidence, known);
    const currency = written ?? known?.currency ?? options.defaultCurrency;
    const kind = importKind(getCell(row, options.columns, 'kind'));
    const said = (field: 'name' | 'sector' | 'instrumentNotes') => text(getCell(row, options.columns, field)) || null;
    const previous = found.get(key);
    if (previous) {
      // La primera fila de un valor nuevo puede ser una escrita a mano, sin estos datos.
      if (!known && !previous.file) {
        previous.symbol ??= text(getCell(row, options.columns, 'symbol')).toUpperCase() || null;
        previous.name ??= said('name'); previous.kind ??= kind; previous.sector ??= said('sector'); previous.notes ??= said('instrumentNotes');
      }
      // La fila que no dice la divisa lleva la de las demás filas de su valor.
      if (previous.file) { previous.file.currency ||= written ?? ''; previous.file.name ??= said('name'); }
      if (written && unstated.delete(previous)) previous.currency = currency;
      else if (written && previous.currency !== currency) previous.problem = 'Este valor tiene varias divisas en el archivo. Revisa qué columna identifica la divisa del valor.';
      // Con el ticker en conflicto cuenta el ISIN del archivo: dos filas de empresas distintas no se resuelven cambiando el identificador.
      const seen = previous.file?.isin || previous.isin;
      if (isin && seen && seen !== isin) previous.problem = SEVERAL_ISIN;
      if (!previous.isin && isin) previous.isin = isin;
      if (previous.file) previous.file.isin ||= isin;
      continue;
    }
    const identityConflict = known && ticker && isin && known.isin && known.isin.toUpperCase() !== isin;
    const instrument: ImportInstrument = {
      key, ticker: known?.ticker ?? (ticker || isin || key),
      symbol: known ? known.symbol : text(getCell(row, options.columns, 'symbol')).toUpperCase() || (/^0P[A-Z0-9]{8}(?:\.[A-Z]{1,3})?$/.test(ticker) ? ticker : null),
      name: known?.name ?? said('name'),
      sector: known ? known.sector : said('sector'), isin: known?.isin ?? (isin || null), notes: known ? known.notes : said('instrumentNotes'), currency,
      kind: known ? known.kind : kind,
      ...(identityConflict ? { problem: IDENTITY_CONFLICT } : {}),
      ...(known ? { file: { ticker, isin, name: said('name'), symbol: text(getCell(row, options.columns, 'symbol')).toUpperCase() || null, kind, currency: written ?? (options.currencyChosen ? options.defaultCurrency : '') } } : {}),
    };
    found.set(key, instrument);
    if (!written) unstated.add(instrument);
  }
  for (const i of found.values()) {
    if (i.problem !== IDENTITY_CONFLICT && i.problem !== SEVERAL_ISIN) continue;
    let last = { isin: i.file?.isin || i.isin || '', date: '' };
    for (const row of rows) {
      const isin = text(getCell(row, options.columns, 'isin')).toUpperCase();
      if (!isin || importInstrumentKey(row, options.columns) !== i.key) continue;
      try { const date = importDate(getCell(row, options.columns, 'date'), options.dateFormat); if (date > last.date) last = { isin, date }; } catch { /* Se avisa al leer su fila. */ }
    }
    i.newIsin = last;
  }
  // Con la columna de divisa vacía en todas sus filas y otras divisas en el archivo, no se supone que sean euros.
  if (foreign && !options.currencyChosen) for (const i of unstated) if (!existing.some((k) => k.ticker === i.ticker)) i.problem ??= NO_CURRENCY;
  return [...found.values()];
}

export const NO_CURRENCY = 'El archivo no dice la divisa de este valor. Escríbela en «Divisa del valor».';
const IDENTITY_CONFLICT = 'Este ticker ya es de otro valor de tu cartera (el ISIN no coincide). Si es el mismo con ISIN nuevo, elígelo en «Vincular a un valor de mi cartera»; si es otro, elige «Valor nuevo».';
const SEVERAL_ISIN = 'Este identificador trae varios ISIN en el archivo. Si es el mismo valor con ISIN nuevo, elígelo en «Vincular a un valor de mi cartera».';

/**
 * Los cambios hechos a mano sobre un valor del archivo. Con otro identificador ya no es el de la cartera por el que se tomó:
 * vuelve a lo que dice el archivo (ISIN, nombre, cotización y divisa), sin heredar nada.
 */
export function applyInstrumentChange(i: ImportInstrument, change: Partial<ImportInstrument> | undefined): ImportInstrument {
  const next = { ...i, ...change, ...(i.problem === NO_CURRENCY && change?.currency ? { problem: undefined } : {}) };
  // Es el mismo, con ISIN nuevo: lo ha dicho la persona.
  if (i.newIsin && next.ticker === i.ticker && (change?.renewed || change?.isin !== undefined)) return { ...next, isin: i.newIsin.isin, problem: undefined, renewed: true };
  if (!i.file || next.ticker === i.ticker || !next.ticker) return next;
  // Vinculado a otro de la cartera, sus datos.
  if (change?.isin !== undefined) return i.problem === IDENTITY_CONFLICT ? { ...next, isin: i.file.isin, problem: undefined } : next;
  const { file } = i, currency = change?.currency ?? file.currency, problem = i.problem === IDENTITY_CONFLICT ? undefined : next.problem;
  return { ...next, isin: file.isin || null, name: change?.name ?? file.name, symbol: change?.symbol ?? file.symbol, sector: null, notes: null, kind: file.kind, currency, problem: problem ?? (currency ? undefined : NO_CURRENCY) };
}

/**
 * Los valores del archivo que son uno solo comparten datos: los que la persona une y los que estrenan ISIN, si el archivo lo
 * demuestra (`IsinChange.sure`) y salen justo las acciones que había. Nunca por parecido.
 */
export function joinInstruments(all: readonly ImportInstrument[], changes: readonly IsinChange[], existing: readonly Instrument[], registered: readonly OperationData[], broker = ''): ImportInstrument[] {
  const byKey = new Map(all.map((i) => [i.key, i])), saved = new Set(existing.map((i) => i.ticker)), root = new Map<string, string>(), newest = new Map<string, IsinChange>();
  const top = (key: string) => { let k = key; while (root.has(k)) k = root.get(k)!; return k; };
  /** Manda el que ya está en la cartera; si no, el primero. */
  const join = (a: ImportInstrument, b: ImportInstrument) => {
    const [x, y] = [top(a.key), top(b.key)], swap = !saved.has(byKey.get(x)!.ticker) && saved.has(byKey.get(y)!.ticker);
    if (x !== y) root.set(swap ? x : y, swap ? y : x);
  };
  const had = (ticker: string, date: string) => registered.filter((o) => o.ticker === ticker && o.date <= date && (!o.broker || normalizeImportText(o.broker) === normalizeImportText(broker)))
    .sort((a, b) => a.date < b.date ? -1 : 1).reduce((n, o) => o.type === 'split' ? n * (o.splitRatio ?? 1) : n + (o.type === 'buy' || o.type === 'scrip' || o.type === 'transfer_in' ? 1 : o.type === 'sell' || o.type === 'transfer_out' ? -1 : 0) * (o.shares ?? 0), 0);
  const proven = (c: IsinChange, from: ImportInstrument) => { const mine = saved.has(from.ticker) ? had(from.ticker, c.date) : 0; return c.sure && [c.held, mine, c.held + mine].some((n) => Math.abs(n - c.shares) < 1e-6); };
  for (const c of [...changes].sort((a, b) => a.date < b.date ? -1 : 1)) {
    const from = byKey.get(c.from), to = byKey.get(c.to);
    if (!from || !to) continue;
    if (from === to) { if (from.newIsin && !from.renewed && proven(c, from)) byKey.set(c.from, applyInstrumentChange(from, { renewed: true })); continue; }
    const told = to.joins === c.from || from.joins === c.to || from.ticker === to.ticker, open = to.joins === undefined && from.joins === undefined && to.ticker !== '' && !(saved.has(from.ticker) && saved.has(to.ticker));
    if (!told && !(open && !from.problem && !to.problem && proven(c, from))) continue;
    join(from, to); newest.set(c.to, c);
  }
  for (const i of all) if (i.joins && byKey.has(i.joins) && i.joins !== i.key) join(byKey.get(i.joins)!, i);
  if (!root.size) return [...byKey.values()];
  const latest = new Map<string, IsinChange>();
  for (const c of newest.values()) latest.set(top(c.to), c);
  return [...byKey.values()].map((i) => {
    const key = top(i.key), base = byKey.get(key)!, change = latest.get(key);
    if (key === i.key && ![...root.values()].includes(key)) return i;
    const { ticker, symbol, name, sector, notes, kind, currency } = base;
    return { ...i, ticker, symbol, name, sector, notes, kind, currency, isin: change?.isin ?? base.isin, problem: base.problem ?? i.problem, ...(change ? { renewed: true } : {}), ...(key === i.key ? {} : { joined: key }) };
  });
}

/** Los valores que estrenan ISIN y ya estaban guardados con el de antes. No, si lo último del archivo es anterior a lo registrado: trae el viejo. */
export const renewedTickers = (instruments: readonly ImportInstrument[], existing: readonly Instrument[], registered: readonly OperationData[]): string[] => [...new Set(instruments.flatMap((i) => {
  const known = i.renewed && existing.find((k) => k.ticker === i.ticker);
  if (!known || !known.isin || !i.isin || known.isin === i.isin) return [];
  return i.newIsin && registered.some((o) => o.ticker === i.ticker && o.date > i.newIsin!.date) ? [] : [i.ticker];
}))];

/** «Valor nuevo»: lo que separa un valor del archivo del de la cartera por el que se ha tomado. `taken`: los identificadores que ya hay. */
export function separateInstrument(i: ImportInstrument, taken: readonly string[]): Partial<ImportInstrument> {
  if (!i.file) return {};
  const { ticker, isin, currency } = i.file, base = (ticker || i.ticker).slice(0, 24), used = new Set(taken.map((t) => t.toUpperCase()));
  const options = [ticker, isin, currency && `${base}-${currency}`, ...Array.from({ length: taken.length + 1 }, (_, n) => `${base}-${n + 2}`)];
  return { ticker: options.find((t) => t && !used.has(t))! };
}

/** ¿La celda es, entera, el nombre de un tipo de operación? Los textos se repiten en miles de filas: se recuerdan. */
const typeNames = new Map<string, boolean>();
const isTypeName = (v: Cell): boolean => {
  if (typeof v !== 'string' || v.length > 40 || !/^\s*[a-z]/i.test(v)) return false;
  let known = typeNames.get(v);
  if (known === undefined) {
    if (typeNames.size > 20_000) typeNames.clear();
    typeNames.set(v, (known = typeOfText(v) != null));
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
        if (positive && typeOfText(v) === 'buy' && negative(row)) against.add(i);
      } else if (v.length <= 40 && NOT_TRADE.test(normalizeImportText(v))) count(like, i);
    });
  }
  return [...names].filter(([i, n]) => !against.has(i) && (i === columns.notes ? n === total : n >= Math.min(2, total) && like.get(i)! > total * 2 / 3))
    .map(([i]) => i).sort((a, b) => a - b);
}

/** Lo que vale para el archivo del mes que viene: el tipo dado a todas las filas, o a las que lo traen vacío, era de este. */
export function rememberedOptions({ defaultType: _, currencyChosen: ___, ...options }: ImportOptions): ImportOptions {
  const { '': __, ...typeMap } = options.typeMap;
  return { ...options, currencyChosen: false, typeMap };
}

/** Lo que nombra una divisa que no es la del valor: la del importe, la de la cuenta o la de antes del cambio. */
const OTHER_CURRENCY = /\b(?:importes?|total|amount|result|resultado|efectivo|liquidacion|settlement|cuenta|account|base|original|origen|tax|impuestos?|retencion(?:es)?|withholding|comision(?:es)?|fees?|commission|costes?|gastos|saldo|balance|cambio|conversion)\b/;
/**
 * La columna de la divisa del valor, por lo que contiene: la que sigue al precio sin título (DEGIRO), la que nombra el precio
 * o el valor, la que solo dice «divisa» o, si no, la única sin título. Las que hablan del importe o de la cuenta no son.
 */
export function withCurrencyColumn(header: Cell[], rows: Cell[][], columns: ColumnMap): ColumnMap {
  if (columns.currency != null) return columns;
  const assigned = new Set(Object.values(columns)), found = currencyColumns(header, rows).filter((i) => !assigned.has(i));
  const untitled = found.filter((i) => !text(header[i]));
  const about = found.flatMap((i) => { const of = currencyOf(header[i]); return of != null && !OTHER_CURRENCY.test(of) ? [{ i, of }] : []; });
  const only = (list: number[]) => list.length === 1 ? list[0] : undefined;
  const currency = (columns.price == null ? undefined : untitled.find((i) => i === columns.price! + 1))
    ?? only(about.filter(({ of }) => /\b(?:precio|price|cotizacion)\b/.test(of)).map(({ i }) => i))
    ?? only(about.filter(({ of }) => of).map(({ i }) => i)) ?? only(about.filter(({ of }) => !of).map(({ i }) => i)) ?? only(untitled);
  return currency == null ? columns : { ...columns, currency };
}

/**
 * Si el importe lleva dentro las comisiones y las retenciones: lo dice el título («Bruto», «Neto») y, para las comisiones,
 * manda la cuenta de cantidad por precio de las propias filas. Vacío si no se sabe.
 */
export function amountBoxes(header: Cell[], rows: Cell[][], { columns, numberFormat }: ImportOptions): Partial<Pick<ImportOptions, 'amountIncludesFees' | 'incomeIsNet'>> {
  if (columns.amount == null) return {};
  const title = headerText(header[columns.amount]);
  const net = /\b(?:neto|net)\b/.test(title), gross = /\b(?:bruto|gross)\b/.test(title);
  const boxes = net !== gross ? { amountIncludesFees: net, incomeIsNet: net } : {};
  let within = 0, apart = 0;
  for (const row of rows) {
    const type = columns.type == null ? undefined : typeOfText(row[columns.type]);
    if (type && type !== 'buy' && type !== 'sell') continue;
    try {
      const [shares, price, fees, amount, fx] = (['shares', 'price', 'fees', 'amount', 'fxRate'] as const).map((f) => Math.abs(importNumber(getCell(row, columns, f), numberFormat) ?? 0)) as [number, number, number, number, number];
      if (!shares || !price || !fees || !amount) continue;
      // El importe puede ir en la divisa del valor o en euros.
      for (const rate of new Set([1, fx || 1])) {
        const fee = fees / rate, plain = shares * price / rate;
        const near = (v: number) => Math.abs(amount - v) < Math.min(fee / 3, 0.02 + v * 0.0005);
        if (near(plain)) { apart++; break; }
        if (near(plain + fee) || near(plain - fee)) { within++; break; }
      }
    } catch { /* El número ilegible se avisa al leer su fila. */ }
  }
  return within === apart ? boxes : { ...boxes, amountIncludesFees: within > apart };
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
const BUY_TEXT = /^(?:compra|cpa|recompra|suscripcion|reinversion|buy|bought|purchase|reinvest(?:ment|ed)?)\b/;
const SELL_TEXT = /^(?:venta|vta|reembolso|sell|sold|sale)\b/;
/** Palabras de nombre de fondo o ETF: «Dividend Select Fund» es un valor y no un cobro. */
const FUND_NAME = /\b(?:fi|fil|fim|sicav|fcp|funds?|etf|ucits|aristocrats|select|split corp)\b/;

/** Estado de una orden que se hizo y de una que no; el de la orden entera, no una palabra dentro de una nota. */
const DONE = /^(?:totalmente |fully )?(?:ejecutad|finalizad|completad|realizad|liquidad|contabilizad|procesad|confirmad|filled|executed|completed?\b|settled|done\b)/;
const NOT_DONE = /\b(?:rechazad|cancelad|anulad|denegad|caducad|expirad|fallid|pendiente|en curso|no ejecutad|cancell?ed|rejected|expired|failed|pending|not (?:executed|filled)|unfilled|voided)/;
const STATUS_TITLE = /\b(?:estado|estatus|status|state|situacion)\b/;

/**
 * La celda sin asignar que dice que la orden no se hizo. En una columna de estado (por su título, o porque casi todas sus
 * celdas son un estado), si unas filas dicen «ejecutada», lo que ponga otra cosa tampoco cuenta como hecho.
 */
function notExecuted(header: Cell[], rows: Cell[][], columns: ColumnMap) {
  const assigned = new Set(Object.values(columns));
  const clean = (v: Cell) => typeof v === 'string' ? normalizeImportText(v).trim() : '';
  const words = (s: string) => s.split(' ').length;
  const isDone = (s: string) => DONE.test(s) && !NOT_DONE.test(s);
  const isNot = (s: string) => words(s) <= 4 && NOT_DONE.test(s);
  const filled = rows.filter((row) => importInstrumentKey(row, columns));
  /** De cada columna, qué celdas son de una orden sin hacer. */
  const checks = new Map<number, (s: string) => boolean>();
  for (let i = 0; i < Math.max(0, ...rows.slice(0, 50).map((row) => row.length), header.length); i++) {
    if (assigned.has(i) && i !== columns.notes) continue;
    const count = new Map<string, number>();
    for (const row of filled) { const s = clean(row[i]); count.set(s, (count.get(s) ?? 0) + 1); }
    const values = [...count.keys()].filter(Boolean);
    const states = values.filter((s) => words(s) <= 4 && (isDone(s) || isNot(s)));
    const titled = STATUS_TITLE.test(headerText(header[i])), rest = values.filter((s) => !states.includes(s));
    const column = i !== columns.notes && (titled || (states.length > 0 && !count.has('') && rest.every((s) => words(s) <= 3) && rest.length <= states.length));
    if (!column) {
      // Una celda que es entera «Rechazada» no es una nota.
      if (states.some((s) => isNot(s) && words(s) <= 2)) checks.set(i, (s) => isNot(s) && words(s) <= 2);
    } else if (states.some(isDone)) checks.set(i, (s) => !isDone(s));
    else {
      const most = Math.max(0, ...values.map((v) => count.get(v)!));
      const usual = values.filter((v) => count.get(v) === most);
      checks.set(i, (s) => isNot(s) || (!!s && values.length > 1 && (usual.length > 1 || s !== usual[0])));
    }
  }
  return (row: Cell[]): string | undefined => {
    for (const [i, check] of checks) if (check(clean(row[i]))) return `«${text(row[i]) || '(vacío)'}» en «${text(header[i]) || `columna ${i + 1}`}» no parece una orden ejecutada. Márcala si lo es.`;
    return undefined;
  };
}

/**
 * Sin columna de tipo, la celda que no confirma el tipo que se le va a poner a la fila. Si una columna dice compra o venta
 * en otras filas, tiene que decirlo también en esta, ponga lo que ponga en su lugar. Donde ninguna lo dice (el nombre, una
 * nota), solo cuenta el texto que empieza por un cobro, una comisión o un traspaso, y el nombre de un fondo no cuenta.
 */
function contraryText(rows: Cell[][], columns: ColumnMap) {
  const fields = new Map((Object.entries(columns) as [ImportField, number][]).map(([field, i]) => [i, field]));
  const idOf = (row: Cell[]) => text(getCell(row, columns, 'isin') || getCell(row, columns, 'ticker'));
  /** Textos de cada columna y de cada valor en ella, y si puede ser la del nombre: siempre rellena y sin compras ni ventas escritas. */
  const read = (i: number) => {
    const all = new Set<string>(), byId = new Map<string, Set<string>>();
    let names = true, total = 0, filled = 0, says = 0;
    for (const row of rows) {
      if (row.every((v) => v == null || v === '')) continue;
      const s = normalizeImportText(row[i]), id = idOf(row);
      if (importInstrumentKey(row, columns)) {
        total++;
        if (s) filled++;
        if (BUY_TEXT.test(s) || (SELL_TEXT.test(s) && !NOT_TRADE.test(s))) says++;
      }
      if (!s || BUY_TEXT.test(s) || SELL_TEXT.test(s)) names = false;
      all.add(s);
      byId.set(id, (byId.get(id) ?? new Set()).add(s));
    }
    // Unas pocas notas que empiecen por «compra» en una columna medio vacía no la hacen la del concepto.
    const concept = !fields.has(i) && says > 0 && (filled >= total * 0.9 || (says >= 2 && says * 2 > filled));
    return { all, byId, names, concept, mostly: says >= 2 && says * 2 > total };
  };
  const width = rows.reduce((max, row) => Math.max(max, row.length), 0);
  const cache = new Map<number, ReturnType<typeof read>>();
  const column = (i: number) => { let c = cache.get(i); if (!c) cache.set(i, (c = read(i))); return c; };
  const isName = (s: string, i: number, id: string) => {
    if (!FUND_NAME.test(s)) return false;
    const c = column(i);
    // «Dividendo X» junto a «X» es un cobro de X.
    return c.names && (!id || c.byId.get(id)!.size === 1) && ![...c.all].some((t) => t && t !== s && s.endsWith(` ${t}`));
  };
  /** La compra o la venta que dice la columna del concepto de esa fila. */
  const written = (row: Cell[]): Trade | undefined => {
    const said = new Set<Trade>();
    for (let i = 0; i < width; i++) {
      if (fields.has(i) || typeof row[i] !== 'string') continue;
      const s = normalizeImportText(row[i]), type = BUY_TEXT.test(s) ? 'buy' : SELL_TEXT.test(s) && !NOT_TRADE.test(s) ? 'sell' : undefined;
      if (type && column(i).concept) said.add(type);
    }
    return said.size === 1 ? [...said][0] : undefined;
  };
  /** `proven`: el signo de la cantidad ya dice qué es, y una celda vacía no lo pone en duda. */
  const contrary = (row: Cell[], type: OperationType | undefined, proven: boolean): { value: string; index: number; trade: boolean } | undefined => {
    const trade = !type || type === 'buy' || type === 'sell';
    for (let i = 0; i < width; i++) {
      const v = row[i], field = fields.get(i);
      if (trade && !field && !text(v)) {
        if (!proven && column(i).mostly) return { value: '(vacío)', index: i, trade: false };
        continue;
      }
      if (typeof v !== 'string' || (field && field !== 'notes' && field !== 'name')) continue;
      const s = normalizeImportText(v), found = (trade: boolean) => ({ value: v.trim(), index: i, trade });
      const written = isTypeName(v) ? typeOfText(v) : field ? undefined : BUY_TEXT.test(s) ? 'buy' : SELL_TEXT.test(s) && !NOT_TRADE.test(s) ? 'sell' : undefined;
      if (written === 'buy' || written === 'sell') {
        if (type && written !== type) return found(true);
        if (!field && NOT_DONE.test(s)) return found(false);
        continue;
      }
      if (!trade) continue;
      if (!field && column(i).concept) return found(false);
      const id = idOf(row);
      // «DVDO. SANTANDER» donde sus otras filas dicen «SANTANDER».
      if (id && field === 'name' && [...column(i).byId.get(id)!].some((own) => own && own !== s && s.endsWith(` ${own}`))) return found(false);
      if (ABOUT_TRADE.test(s)) continue;
      // «SAN dividendo 0,25»: lo que sigue al valor, por su ticker o por el nombre que lleva en otra fila.
      const after = [normalizeImportText(getCell(row, columns, 'ticker')), ...(/ (?:div|retenc|comisi|split)/.test(s) ? column(i).byId.get(id) ?? [] : [])]
        .some((own) => own && s.startsWith(`${own} `) && NOT_TRADE.test(s.slice(own.length + 1)));
      if ((NOT_TRADE.test(s) || after || (field !== 'notes' && BROKER_TEXT.test(s))) && !isName(s, i, id)) return found(false);
    }
    return undefined;
  };
  return { written, contrary };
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

const signIn = (options: ImportOptions) => (row: Cell[], field: ImportField) => {
  try { return Math.sign(importNumber(getCell(row, options.columns, field), options.numberFormat) ?? 0); }
  catch { return 0; /* El número ilegible se avisa al leer su fila. */ }
};
const mixed = (signs: number[]) => signs.includes(1) && signs.includes(-1);

/** El signo, sin mirar si hay columna de tipo. */
function bySigns(rows: Cell[][], options: ImportOptions): SignedType | null {
  const sign = signIn(options);
  const shares = rows.map((row) => sign(row, 'shares'));
  const bySign = (field: ImportField, sell: number): SignedType => (row) => { const s = sign(row, field); return s === 0 ? undefined : s === sell ? 'sell' : 'buy'; };
  if (mixed(shares)) return bySign('shares', -1);
  if (signedAmounts(rows, options)) return bySign('amount', (writtenNegative(rows, options) ?? options.negativeAmount) === 'sell' ? -1 : 1);
  return null;
}

/** Cantidades sin signo e importes de los dos signos: solo el del importe distingue la compra de la venta. */
function signedAmounts(rows: Cell[][], options: ImportOptions): boolean {
  const sign = signIn(options), shares = rows.map((row) => sign(row, 'shares'));
  return !shares.includes(-1) && mixed(rows.filter((_, i) => shares[i]).map((row) => sign(row, 'amount')));
}

/** Qué es un importe negativo según los textos del archivo: las compras y ventas escritas o, si no hay, los cobros, que son dinero que entra. */
function writtenNegative(rows: Cell[][], options: ImportOptions): Trade | undefined {
  const texts = contraryText(rows, options.columns), sign = signIn(options);
  let trades = 0, income = 0;
  for (const row of rows) {
    const amount = sign(row, 'amount'), trade = amount && texts.written(row);
    if (trade) trades += trade === 'buy' ? -amount : amount;
    else if (amount && /\b(?:dividendos?|dividends?|dvdos?|cupon(?:es)?|intereses|interest)\b/.test(normalizeImportText(texts.contrary(row, undefined, true)?.value ?? ''))) income += amount;
  }
  const said = trades || income;
  return said ? (said > 0 ? 'buy' : 'sell') : undefined;
}

/** ¿Hay que preguntar qué es un importe negativo? Nada más en el archivo dice cuáles son las compras. */
export const asksNegativeAmount = (rows: Cell[][], options: ImportOptions): boolean =>
  signedTypes(rows, options) != null && signedAmounts(rows, options) && !writtenNegative(rows, options);

type Trade = 'buy' | 'sell';
/** De dónde sale el tipo de una fila: escrito en ella, elegido para todas, o el signo. */
interface RowType { type: OperationType | 'skip' | undefined; from: 'text' | 'chosen' | 'sign' }

/**
 * Los signos o el precio que no cuadran con ser la compra o la venta que se va a apuntar. Con el tipo escrito o elegido, el
 * signo que se sale del de las demás de su tipo es su anulación; todas en negativo es la forma de escribir de ese archivo.
 * `foreign`: las filas que su texto ya deja en duda no cuentan para saber cuál es la forma del archivo.
 */
function contrarySign(rows: Cell[][], options: ImportOptions, typeOf: (row: Cell[]) => RowType, foreign: (row: Cell[]) => boolean) {
  const sign = signIn(options);
  const signs: Record<Trade, Record<'shares' | 'amount', number[]>> = { buy: { shares: [], amount: [] }, sell: { shares: [], amount: [] } };
  const pairs = new Set<string>(), prices = new Map<string, number>();
  const unit = (row: Cell[]) => {
    try {
      const n = (f: ImportField) => Math.abs(importNumber(getCell(row, options.columns, f), options.numberFormat) ?? 0);
      return n('price') || (n('shares') ? n('amount') / n('shares') : 0);
    } catch { return 0; }
  };
  for (const row of rows) {
    const { type } = typeOf(row);
    if ((type !== 'buy' && type !== 'sell') || foreign(row)) continue;
    const shares = sign(row, 'shares'), amount = sign(row, 'amount');
    signs[type].shares.push(shares); signs[type].amount.push(amount);
    pairs.add(`${shares}/${amount}`);
    const key = importInstrumentKey(row, options.columns), price = unit(row);
    if (type === 'buy' && price) prices.set(key, Math.min(price, prices.get(key) ?? Infinity));
  }
  const both = { buy: mixed(signs.buy.shares), sell: mixed(signs.sell.shares) };
  const sharesSigned = pairs.has('-1/1') || pairs.has('-1/-1');
  const amountsSigned = mixed([...signs.buy.amount, ...signs.sell.amount]);
  // Lo normal es que la venta dé dinero; hay extractos que apuntan el importe con el signo de la inversión.
  const inverse = pairs.has('-1/-1') && !pairs.has('-1/1');
  /** El signo con menos filas; empatados, el que no es el natural. */
  const odd = (all: number[], unnatural: number) => {
    if (!mixed(all)) return 0;
    const sum = all.reduce((a, b) => a + b, 0);
    return sum === 0 ? unnatural : -Math.sign(sum);
  };
  const rare = {
    buy: { shares: odd(signs.buy.shares, -1), amount: odd(signs.buy.amount, 1) },
    sell: { shares: mixed(signs.sell.amount) && signs.sell.shares.reduce((a, b) => a + b, 0) === 0 ? 0 : odd(signs.sell.shares, -1), amount: odd(signs.sell.amount, -1) },
  };
  return (row: Cell[], { type, from }: RowType): string | undefined => {
    if (type !== 'buy' && type !== 'sell') return undefined;
    const shares = sign(row, 'shares'), amount = sign(row, 'amount');
    const name = type === 'buy' ? 'compra' : 'venta', other = type === 'buy' ? 'venta' : 'compra';
    const mark = `Márcala si es una ${name}.`;
    if (from === 'sign') {
      if (sharesSigned && amountsSigned && shares && amount && (shares === amount) !== inverse) return `La cantidad y el importe no tienen el signo de una ${name}. ${mark}`;
      // Sin signo en la cantidad, un cobro entra igual que una venta: lo delata que su «precio» sea una fracción del de compra.
      const bought = prices.get(importInstrumentKey(row, options.columns)), price = unit(row);
      if (type === 'sell' && shares > 0 && bought && price && price < bought / 10) return `El precio es mucho menor que el de compra: parece un cobro. ${mark}`;
      // Sin compra con la que comparar, tampoco hay prueba si el precio falta o es de céntimos.
      if (type === 'sell' && shares > 0 && options.columns.price != null && (!sign(row, 'price') || (!bought && price < 1))) return `El precio falta o es muy bajo: puede ser un cobro. ${mark}`;
      return undefined;
    }
    if (type === 'buy' ? shares < 0 && amount > 0 : from === 'chosen' && shares > 0 && amount < 0) return `La cantidad y el importe tienen el signo de una ${other}. ${mark}`;
    if ((shares && shares === rare[type].shares) || (amount && amount === rare[type].amount) || (type === 'buy' && both.buy && shares < 0))
      return `Lleva el signo contrario al de las demás ${name}s: parece una anulación. ${mark}`;
    return undefined;
  };
}

/** «ANULACION COMPRA», «Compra anulada», «Cancelled sell». */
const UNDONE = /\b(?:anulacion|anulad[ao]|cancelacion|cancelad[ao]|cancell?ed|reversal|reversed|retrocesion|rectificacion)\b/;
/** Unidades por 1 € que ha valido cada divisa: fuera de ahí, el cambio está al revés o es de otra. */
export const FX_RANGE: Record<string, [number, number]> = { USD: [0.9, 1.7], GBP: [0.5, 1], CHF: [0.85, 1.7], JPY: [80, 200], CAD: [1.2, 1.8], AUD: [1.2, 2.2], SEK: [7.5, 13], NOK: [7, 14], DKK: [7.3, 7.6], PLN: [3, 5.2], HKD: [6, 13.5] };

const NO_TOTAL = 'La cantidad por el precio no da el importe.';
/** Lo que las cifras de una compra o una venta desmienten: la divisa del precio o del importe, el sentido del cambio o la cantidad. */
export function contraryFigures({ shares, price, amount, fees, fx, fileFx, currency, amountCurrency }: {
  shares: number | null; price: number | null; amount: number | null; fees: number; fx: number; fileFx: number | null; currency: string; amountCurrency: ImportOptions['amountCurrency'];
}): string | undefined {
  if (!shares || !price || !amount) return undefined;
  const total = Math.abs(shares * price), paid = Math.abs(amount);
  const near = (v: number, fee: number) => paidFor(paid, v, fee);
  const euros = amountCurrency === 'EUR', rate = euros ? fx : 1;
  if (near(total / rate, fees / rate)) return undefined;
  if (currency === 'EUR') {
    if (fileFx && fileFx !== 1 && near(total / fileFx, fees)) return 'El precio no está en euros: no cuadra con el importe.';
  } else if (euros) {
    if (near(total * fx, fees * fx)) return 'El cambio está al revés: tiene que ser la divisa por 1 €.';
    if (near(total, fees)) return `El importe parece estar en ${currency}, no en euros.`;
  }
  const expected = total / rate, ratio = paid / expected;
  return (ratio > 1.5 || ratio < 1 / 1.5) && Math.abs(paid - expected) > 30 + fees / rate ? NO_TOTAL : undefined;
}

export const MAYBE_NET = 'El archivo no dice la retención: el cobro puede ser neto.';
/**
 * El bruto de un cobro que trae títulos y precio: si el importe es ya lo cobrado, se le suman la retención y la comisión, y si va en
 * la otra divisa, se cambia. Un texto, si nada lo explica. `euros`: el importe se toma en euros; `held`, la retención, en euros, o nulo.
 */
export function incomeFigures({ date, shares, price, paid, fees, held, fx, currency, euros, net }: {
  date: string; shares: number; price: number; paid: number; fees: number; held: number | null; fx: number; currency: string; euros: boolean; net: boolean;
}): { gross: number; euros: boolean; heldEs?: number } | string | undefined {
  const own = shares * price, all = euros ? own / fx : own, other = euros ? own : own / fx;
  // Un precio muy por encima del cobro es la cotización de la acción.
  if (paid < Math.min(all, other) / 10) return undefined;
  const fee = euros ? fees / fx : fees, tax = (held ?? 0) * (euros ? 1 : fx), sums = [paid, paid + tax, paid + fee, paid + tax + fee];
  if (net) sums.unshift(sums[3]!);
  // Primero lo que cuadra al céntimo; luego, lo que da el redondeo del precio. Con otra divisa, el cambio puede ser de otra hora.
  const round = 0.5 / 10 ** Math.max(2, String(price).split('.')[1]?.length ?? 0) / price;
  const near = (v: number, total: number, loose: number) => Math.abs(v - total) <= 0.011 + total * ((fx === 1 ? 0 : 0.02) + loose);
  const spain = currency === 'EUR' && held == null && !fee && date >= '2016' ? paid / (1 - ES_WITHHOLDING_RATE) : 0;
  for (const loose of [0, round]) {
    const gross = sums.find((v) => near(v, all, loose));
    if (gross != null) return { gross, euros };
    if (spain && near(spain, all, loose)) return { gross: cents(spain), euros, heldEs: cents(spain - paid) };
  }
  if (near(paid, other, round)) return tax || fee ? (euros ? `El importe parece estar en ${currency}, no en euros.` : NO_TOTAL) : { gross: paid, euros: !euros };
  return paid < all && held == null ? MAYBE_NET : NO_TOTAL;
}

/** `currency` y `negative`: hay que preguntar la divisa (`asksCurrency`) o qué es un importe negativo (`asksNegativeAmount`). */
export function importMappingProblems(options: ImportOptions, bySign = false, typeHeaders: string[] = [], currency = false, negative = false): string[] {
  const errors: string[] = [];
  const c = options.columns;
  if (!/^[A-Z]{3}$/.test(options.defaultCurrency)) errors.push('Indica una divisa de tres letras, como EUR o USD.');
  if (c.date == null) errors.push('Indica la columna de fecha.');
  if (c.ticker == null && c.isin == null && c.name == null) errors.push('Indica una columna de ticker, ISIN o nombre del valor.');
  // Sin la cantidad no se sabe si el signo dice el tipo: pedirlo antes llevaba a elegir «Compra» para todo.
  if (c.shares == null && c.type == null && (!options.defaultType || options.defaultType === 'buy' || options.defaultType === 'sell')) errors.push('Indica la columna de cantidad.');
  else if (c.type == null && typeHeaders.length) errors.push(`Indica la columna de tipo de operación: puede ser ${typeHeaders.map((h) => `«${h}»`).join(' o ')}.`);
  else if (c.type == null && !options.defaultType && !bySign) errors.push('Indica la columna de tipo de operación o un tipo para todo el archivo.');
  if (c.amount != null && !options.amountCurrency) errors.push('Indica si los importes están en euros o en la divisa del valor.');
  if (currency) errors.push('Indica en qué divisa están los precios.');
  if (negative) errors.push('Indica si un importe negativo es una compra o una venta.');
  const selected = Object.values(c);
  if (new Set(selected).size !== selected.length) errors.push('Una columna está asignada a varios campos. Revisa la correspondencia.');
  return errors;
}

/** Los fondos que lo son por sus traspasos, con su tipo: el servidor lo guarda con el valor. */
export function withTransferKinds<T extends Pick<Instrument, 'ticker' | 'kind' | 'name'>>(instruments: readonly T[], operations: readonly OperationData[]): T[] {
  const moved = new Set(operations.flatMap((o) => o.transferRef ? [o.ticker] : []));
  return instruments.map((i) => moved.has(i.ticker) && fundByTransfer({ kind: i.kind }, i.name) ? { ...i, kind: 'FUND' as const } : i);
}

export interface ImportPreviewRow { line: number; /** La que distingue dos operaciones de la misma fila. */ key?: number; /** Fila de sus títulos, si no es la del archivo. */ header?: number; label: string; operation?: OperationData; errors: string[]; skipped?: boolean; /** Por qué no se añade, si no es por su tipo. */ why?: string; /** Algo de la fila no cuadra: se aparta y la persona decide. El motivo. */ doubt?: string; /** La operación que se añadirá si se marca. */ proposed?: OperationData;
  /** Al archivo solo le falta el cambio de ese día. */ missingFx?: { currency: string; date: string }; /** Los demás cambios que faltan, si la fila lleva varias divisas. */ moreFx?: { currency: string; date: string }[]; /** De dónde sale el cambio, si no viene en el archivo. */ fxFrom?: 'day' | 'amount';
  /** Salió del Excel de esta app. */ own?: boolean; /** Lo que se le preguntaría si viniera de otro archivo: solo cuenta si se ha retocado (`ownFileDoubts`). */ check?: string }

/** El cambio por 1 € de una divisa en un día. */
export type DayFx = (currency: string, date: string) => number | undefined;
export const NO_FX = 'Falta el cambio a euros de ese día.';

/**
 * Las filas que se anulan entre sí: mismo valor y mismas cifras, con el signo contrario.
 * Una compra y su venta también son así: solo cuenta si una de las dos es una anulación por su signo o su texto, o si son del
 * mismo día y ningún texto dice qué son.
 */
function annulled(rows: Cell[][], options: ImportOptions, typeOf: (row: Cell[]) => RowType, undoes: (row: Cell[]) => OperationType | undefined): Set<Cell[]> {
  const n = (row: Cell[], field: ImportField) => { try { return importNumber(getCell(row, options.columns, field), options.numberFormat) ?? 0; } catch { return NaN; } };
  /** La cantidad, el importe o los dos con el signo cambiado, y ninguno sin cambiar salvo el que no lleva signo. */
  const opposite = (a: string, b: string) => { const [x, y] = [a.split('/').map(Number), b.split('/').map(Number)]; return a !== b && x.some((v, i) => v * y[i]! < 0); };
  const groups = new Map<string, { row: Cell[]; index: number; sign: string; day: string }[]>(), pairs = new Set<Cell[]>();
  rows.forEach((row, index) => {
    const { type } = typeOf(row), key = importInstrumentKey(row, options.columns);
    if (!key || !type || type === 'skip') return;
    const [shares, price, amount] = [n(row, 'shares'), n(row, 'price'), n(row, 'amount')];
    // El signo de la fila entera: la cantidad y el importe tienen que ser, los dos, los contrarios de los de la otra.
    const income = isIncome(type), sign = income || !shares ? `${Math.sign(amount)}` : `${Math.sign(shares)}/${Math.sign(amount)}`;
    if ( Number.isNaN(shares + price + amount) || (type !== 'buy' && type !== 'sell' && !income)) return;
    let day: string;
    try { day = importDate(getCell(row, options.columns, 'date'), options.dateFormat); } catch { return; }
    const id = [key, income ? type : 'trade', ...[shares, price, amount].map(Math.abs)].join('|');
    groups.set(id, [...(groups.get(id) ?? []), { row, index, sign, day }]);
  });
  for (const group of groups.values()) {
    if (group.every((g) => g.sign === group[0]!.sign)) continue;
    for (const b of group) {
      if (pairs.has(b.row)) continue;
      const kind = typeOf(b.row), income = !!kind.type && kind.type !== 'skip' && isIncome(kind.type), undone = income ? undefined : undoes(b.row);
      const candidates = group.filter((a) => a !== b && !pairs.has(a.row) && opposite(a.sign, b.sign) && (income || (undone ? typeOf(a.row).type === undone && !undoes(a.row) && a.day <= b.day : a.day === b.day && kind.from === 'sign' && typeOf(a.row).from === 'sign' && typeOf(a.row).type !== kind.type)));
      const gap = (a: { day: string; index: number }) => Math.abs(Date.parse(a.day) - Date.parse(b.day)) + Math.abs(a.index - b.index) / 1e6;
      const twin = candidates.reduce<(typeof group)[number] | undefined>((best, a) => !best || gap(a) < gap(best) ? a : best, undefined);
      if (twin) pairs.add(b.row).add(twin.row);
    }
  }
  return pairs;
}

export const CUT_ROW = 'La última fila tiene menos columnas que las demás: el archivo puede estar cortado.';
/**
 * La última fila (desde 1) si le faltan columnas que tienen todas las demás; 0 si no. Una sola no cuenta (DEGIRO se come la
 * última coma en algunas filas), y una línea suelta es un pie.
 */
export function cutLastRow(rows: Cell[][], headerIndex: number): number {
  let last = rows.length - 1;
  while (last > headerIndex && rows[last]!.every((v) => !text(v))) last--;
  const width = rows[last]?.length ?? 0;
  if (last <= headerIndex || width < 2 || (rows[headerIndex]?.length ?? 0) < width + 2) return 0;
  return rows.slice(headerIndex + 1, last).some((r) => r.length < width + 2 && r.some((v) => text(v))) ? 0 : last + 1;
}

/** Un ratio sacado de cantidades redondeadas («7,451195 / 29,80478»): el entero, o uno entre un entero, si está pegado. */
export const simpleRatio = (r: number): number => {
  const whole = Math.round(r), part = Math.round(1 / r);
  return whole > 0 && Math.abs(r / whole - 1) < 0.002 ? whole : part > 0 && Math.abs(r * part - 1) < 0.002 ? 1 / part : r;
};
/** Un movimiento para `splitPairs`: la cantidad en negativo si sale, y el importe sin signo. `bare`: sin orden ni comisión. */
export interface SplitLeg { line: number; id: string; date: string; shares: number; amount: number; bare: boolean; /** Con qué se identifica el valor en el archivo. */ key?: string; name?: string }
/**
 * Unas acciones que cambian de ISIN. `held`: las que había según el archivo. `sure`: mismo nombre, proporción limpia, sin otro
 * movimiento parecido ese día, nada del nuevo antes ni del viejo después. Falta que salgan todas: lo mira `joinInstruments`.
 */
export interface IsinChange { from: string; to: string; isin: string; date: string; shares: number; held: number; ratio: number; sure: boolean }
type SplitPair = { message: string; ratio?: number; half?: boolean; /** La otra fila de un cambio de ISIN. */ other?: number; change?: IsinChange };
export const ISIN_CHANGED = 'Cambio de ISIN';
/** Los derechos de suscripción, por su nombre o por el ISIN que les da la CNMV. */
export const isRights = (isin: string, name: string): boolean => /^ES06/.test(isin) || /\b(?:rts|rights?|derechos?|drchos?|dchos?)\b/i.test(name);
/** Las dos filas de un cambio de ISIN, si sus valores son ya uno solo: no son operaciones o, con otra cantidad, un split. */
export const splitOfChange = (c: IsinChange): string => `Parece un split de ${ratioText(c.ratio)}, no una venta y una compra.`;
const ratioText = (ratio: number) => (ratio >= 1 ? `${Math.round(ratio * 1000) / 1000} por 1` : `1 por ${Math.round(1000 / ratio) / 1000}`).replace(/\./g, ',');
/**
 * Un split apuntado como una venta y una compra del mismo valor, el mismo día y por lo mismo; con dos valores y sin orden ni
 * comisión, un cambio de ISIN. Por posición en la lista: el split que se propone, su otra mitad o solo la duda.
 */
export function splitPairs(legs: SplitLeg[], /** Días con entradas sin importe: puede ser una escisión. */ odd: ReadonlySet<string> = new Set()): Map<number, SplitPair> {
  const found = new Map<number, SplitPair>(), into = new Map<string, number[]>();
  const step = (amount: number) => Math.floor(Math.log(amount) / 0.01);
  const usable = (l: SplitLeg) => l.amount > 0 && l.id && l.date;
  const add = (key: string, i: number) => { const all = into.get(key); if (all) all.push(i); else into.set(key, [i]); };
  legs.forEach((l, i) => { if (usable(l) && l.shares > 0) { add(`${l.date}|${l.id}|${step(l.amount)}`, i); if (l.bare) add(`${l.date}||${step(l.amount)}`, i); } });
  if (!into.size) return found;
  legs.forEach((out, i) => {
    if (!usable(out) || out.shares >= 0) return;
    const near = (id: string, ok: (l: SplitLeg) => boolean) => {
      for (const s of [0, -1, 1]) for (const j of into.get(`${out.date}|${id}|${step(out.amount) + s}`) ?? []) if (!found.has(j) && Math.abs(legs[j]!.amount - out.amount) <= out.amount * 0.01 && ok(legs[j]!)) return j;
      return undefined;
    };
    const split = near(out.id, (l) => l.shares / -out.shares >= 1.2 || l.shares / -out.shares <= 1 / 1.2);
    if (split != null) {
      const ratio = simpleRatio(legs[split]!.shares / -out.shares);
      found.set(split, { ratio, message: `Parece un split de ${ratioText(ratio)}, no una venta y una compra.` });
      found.set(i, { half: true, message: `Va con el split de la fila ${legs[split]!.line}.` });
      return;
    }
    const other = out.bare ? near('', () => true) : undefined;
    if (other == null) return;
    const message = legs[other]!.id === out.id ? 'Venta y compra iguales, sin orden ni comisión: se anulan entre sí.' : 'Sin orden ni comisión y por lo mismo que otra fila: parece un cambio de ISIN, y daría una ganancia que no existe.';
    const next = legs[other]!, name = normalizeImportText(out.name).trim(), change = next.id === out.id || !out.key || !next.key ? undefined : (() => {
      const ratio = simpleRatio(next.shares / -out.shares), whole = Number.isInteger(ratio) || Number.isInteger(Math.round(1e9 / ratio) / 1e9);
      const alone = !odd.has(out.date) && legs.every((l, k) => k === i || k === other || !l.bare || l.date !== out.date);
      const sure = alone && whole && !!name && name === normalizeImportText(next.name).trim() && ISIN_CODE.test(out.id) && ISIN_CODE.test(next.id) && !isRights(out.id, name) && !isRights(next.id, name)
        && legs.every((l, k) => k === i || k === other || !((l.id === out.id && l.date > out.date) || (l.id === next.id && l.date < out.date)));
      return { from: out.key, to: next.key, isin: next.id, date: out.date, shares: -out.shares, held: legs.reduce((n, l, k) => k !== i && l.id === out.id && l.date <= out.date ? n + l.shares : n, 0), ratio, sure };
    })();
    found.set(i, { message, other, change }).set(other, { message, other: i, change });
  });
  return found;
}
/** Lo que llevan las órdenes de verdad: su número y, si el archivo no lo trae, la comisión. */
const ORDER_TITLE = /\b(?:orden|order)\b/, FEE_TITLE = /\b(?:comision(?:es)?|costes|gastos|fees?|commissions?)\b/;

const DERIVATIVE = /^(?:(?:equity and index |stock )?options?|opcion(?:es)?|opt|futures?|futuros?|fut|fop|cfds?|warrants?|war)$/;
const DERIVATIVE_TICKER = /\b\d{2}[A-Z]{3}\d{2} [\d.]+ [CP]$|\d{6}[CP]\d{8}$/;
const HELD_TITLE = /\b(?:retencion(?:es)?|retenido|withholding|withheld|irpf)\b|^(?:taxes|tax|impuestos?)$/;
const OPENED = /\b(?:open|opened|opening|apertura|entrada|entry)\b/, CLOSED = /\b(?:close|closed|closing|cierre|salida|exit)\b/;
/** Lo que una columna sin usar dice en contra de lo que se va a guardar. */
function unusedColumns(header: Cell[], rows: Cell[][], options: ImportOptions, evidence: Evidence) {
  const { columns } = options, taken = new Set(Object.values(columns)), titles = Array.from(header, headerText);
  const free = titles.flatMap((title, i) => taken.has(i) ? [] : [{ i, title }]), name = (i: number) => text(header[i]) || `columna ${i + 1}`;
  const held = free.filter(({ title }) => HELD_TITLE.test(title) && !CURRENCY_WORD.test(title));
  const multiplier = free.find(({ title }) => /^(?:mult|multiplier|multiplicador)$/.test(title));
  const pick = (is: RegExp, what: RegExp) => titles.findIndex((t) => is.test(t) && what.test(t));
  const DATED = /\b(?:date|time|fecha|hora)\b/, PRICED = /\b(?:price|rate|precio|cotizacion)\b/;
  const ends = [[OPENED, DATED], [CLOSED, DATED], [OPENED, PRICED], [CLOSED, PRICED]].map(([a, b]) => pick(a!, b!));
  const companions = new Set((['price', 'amount', 'fees', 'withholdingEs', 'withholdingForeign'] as const).map((f) => evidence.companion(f)));
  const currencies = freeCurrencyColumns(header, rows, columns).filter((i) => !companions.has(i) && !OTHER_CURRENCY.test(currencyOf(header[i]) ?? ''));
  const number = (v: Cell) => { try { return importNumber(v, options.numberFormat) ?? 0; } catch { return NaN; } };
  const kinds = new Map<string, boolean>();
  const derivative = (v: Cell) => {
    if (typeof v !== 'string' || v.length > 32) return false;
    let is = kinds.get(v);
    if (is === undefined) { if (kinds.size > 5000) kinds.clear(); kinds.set(v, (is = DERIVATIVE.test(normalizeImportText(v).trim()))); }
    return is;
  };
  return (row: Cell[], type: OperationType | undefined, currency: string): string[] => {
    const found: string[] = [], trade = type === 'buy' || type === 'sell';
    const contract = free.find(({ i }) => derivative(row[i]))?.i;
    if (trade && (contract != null || (multiplier && ![0, 1].includes(number(row[multiplier.i]))) || DERIVATIVE_TICKER.test(text(getCell(row, columns, 'ticker')).toUpperCase())))
      found.push('Parece una opción, un futuro o un CFD, que no se llevan aquí.');
    if (type && (isIncome(type) || (type === 'sell' && columns.amount == null))) {
      const lost = held.find(({ i }) => number(row[i]) !== 0);
      if (lost) found.push(`«${name(lost.i)}» trae una retención que no se usa: asigna esa columna.`);
    }
    if (trade && ends.every((i) => i >= 0 && text(row[i])) && new Set(ends).size === 4) found.push('La fila lleva apertura y cierre: son dos operaciones y solo se añade una.');
    const other = !currency || columns.currency != null || rowCurrency(row, options, evidence) ? undefined : currencies.find((i) => text(row[i]) && importCurrency(row[i]).currency !== currency);
    if (other != null) {
      const [shares, price, amount] = (['shares', 'price', 'amount'] as const).map((f) => Math.abs(number(getCell(row, columns, f)))) as [number, number, number];
      // El bróker que lo apunta todo en euros cuadra sin ningún cambio.
      if (!(options.amountCurrency === 'EUR' && currency === 'EUR' && price && amount && Math.abs(amount - shares * price) <= amount * 0.01 + 2)) found.push(`«${name(other)}» dice ${text(row[other])} y se guardaría en ${currency}.`);
    }
    return found;
  };
}

/** De qué tipo es cada fila, y de dónde sale. */
function rowTypes(body: Cell[][], options: ImportOptions) {
  const signed = signedTypes(body, options);
  // Una respuesta para todas las filas con el tipo vacío no puede hacer compras de las ventas: si el archivo lleva signo, manda.
  const unwritten = options.columns.type != null ? bySigns(body, options) : null;
  const texts = options.columns.type == null ? contraryText(body, options.columns) : null;
  const typeOf = (row: Cell[]): RowType => {
    // Lo escrito en la fila manda sobre el tipo dado a todas y sobre el signo, que si lo desmiente la deja en duda.
    const written = texts && (signed || options.defaultType === 'buy' || options.defaultType === 'sell') ? texts.written(row) : undefined;
    if (written) return { type: written, from: 'text' };
    if (signed) return { type: signed(row), from: 'sign' };
    const cell = getCell(row, options.columns, 'type'), type = importOperationType(cell, options);
    if (text(cell)) return { type, from: 'text' };
    const own = (type === 'buy' || type === 'sell') && unwritten?.(row);
    return own ? { type: own, from: 'sign' } : { type, from: 'chosen' };
  };
  return { signed, texts, typeOf };
}
/** Las filas que escribe la app llevan su origen; las añadidas a mano en su Excel, no, y se miran como las de cualquier archivo. */
const isOwnRow = (row: Cell[], options: ImportOptions) => !!text(getCell(row, options.columns, 'source'));
/** Los cambios de ISIN de un archivo sin formato conocido. */
export function importChanges(data: Cell[][], headerIndex: number, options: ImportOptions): IsinChange[] {
  const rows = orderRows(data, headerIndex), body = rows.slice(headerIndex + 1), { typeOf } = rowTypes(body, options);
  return changesOf(generalPairs(body, rows[headerIndex] ?? [], options, (row) => isOwnRow(row, options) ? { type: undefined, from: 'text' } : typeOf(row), headerIndex).values());
}
export const changesOf = (pairs: Iterable<{ change?: IsinChange }>): IsinChange[] => [...new Set([...pairs].flatMap((p) => p.change ?? []))];

/** `accepted`: filas en duda que la persona ha marcado. `dayFx`: el cambio de mercado, para las filas que no lo traen. */
export function previewImport(data: Cell[][], headerIndex: number, options: ImportOptions, instruments: ImportInstrument[], accepted?: ReadonlySet<number>, dayFx?: DayFx): ImportPreviewRow[] {
  const byKey = new Map(instruments.map((i) => [i.key, i])), valid = new Set(instruments.filter((i) => instrumentInputSchema.safeParse(i).success)), rows = orderRows(data, headerIndex);
  const header = rows[headerIndex] ?? [], body = rows.slice(headerIndex + 1);
  // Signo con el que el archivo apunta los cobros. Unos extractos los traen en positivo y otros en negativo (la caja
  // vista desde la inversión, como el Excel propio), y por eso el importe se toma sin signo. Pero un cobro con el
  // signo contrario al de la mayoría es su anulación, no otro cobro.
  let incomeSign = 0;
  for (const row of body) {
    const type = importOperationType(getCell(row, options.columns, 'type'), options);
    if (!type || type === 'skip' || !isIncome(type)) continue;
    try { incomeSign += Math.sign(importNumber(getCell(row, options.columns, 'amount'), options.numberFormat) ?? 0); }
    catch { /* El número ilegible se avisa al leer su fila. */ }
  }
  const { signed, texts, typeOf } = rowTypes(body, options);
  const oddSign = contrarySign(body, options, typeOf, (row) => typeOf(row).from === 'sign' && !!texts?.contrary(row, undefined, true)), unexecuted = notExecuted(header, body, options.columns), signOf = signIn(options);
  const evidence = currencyEvidence(header, body, options.columns), twins = annulled(body, options, typeOf, (row) => {
    const kind = typeOf(row), type = kind.type === 'skip' ? undefined : kind.type;
    if (kind.from !== 'sign' && oddSign(row, kind)) return type;
    const said = normalizeImportText(texts?.contrary(row, type, true)?.value ?? '');
    if (!UNDONE.test(said) || NOT_TRADE.test(said.replace(UNDONE, '').trim())) return undefined;
    return /\b(?:venta|sell|sale)\b/.test(said) ? 'sell' : 'buy';
  });
  // Si el signo lleva la contraria a todas las compras y ventas escritas, es la forma del archivo y no una duda.
  const paid = mixed(body.map((row) => signOf(row, 'amount')));
  const agrees = !!signed && body.some((row) => { const { type, from } = typeOf(row); return from === 'text' && type === signed(row); });
  const isOwn = (row: Cell[]) => isOwnRow(row, options);
  const latest = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);
  const sharesTell = !!signed && mixed(body.map((row) => signOf(row, 'shares')));
  const cut = cutLastRow(data, headerIndex);
  const unused = unusedColumns(header, body, options, evidence), pairs = generalPairs(body, header, options, (row) => isOwn(row) ? { type: undefined, from: 'text' } : typeOf(row), headerIndex);
  return body.flatMap((row, index) => {
    if (row.every((v) => v == null || text(v) === '')) return [];
    const get = (f: ImportField) => getCell(row, options.columns, f);
    const result: ImportPreviewRow = { line: headerIndex + index + 2, label: importInstrumentKey(row, options.columns), errors: [] };
    const rowType = typeOf(row), { type } = rowType;
    if (type === 'skip') return [{ ...result, skipped: true }];
    const doubts: string[] = [], own = isOwn(row), checks = own ? [] : doubts;
    if (own) result.own = true;
    const other = texts?.contrary(row, type, sharesTell && !!type);
    if (other) {
      const title = text(header[other.index]) || `columna ${other.index + 1}`;
      doubts.push(`«${other.value}» ${other.trade && type ? `no cuadra con «${OPERATION_LABELS[type]}»` : 'no parece una compra ni una venta'}. Márcala si lo es${other.index === options.columns.name ? '' : `, o elige «${title}» como tipo de operación`}.`);
    }
    const income = !!type && isIncome(type), bySign = signed?.(row);
    // La anulación de un cobro ya lleva su error.
    const undoes = income && signOf(row, 'amount') * (incomeSign < 0 ? -1 : 1) < 0;
    const odd = twins.has(row) && !undoes ? `Hay otra fila igual con el signo contrario: parece una anulación. Márcala si es ${income ? 'un cobro' : type === 'sell' ? 'una venta' : 'una compra'}.`
      : oddSign(row, rowType) ?? (rowType.from === 'text' && bySign && bySign !== type && agrees && !(paid && signOf(row, 'amount') === (type === 'buy' ? -1 : 1)) ? `La cantidad y el importe no tienen el signo de una ${type === 'buy' ? 'compra' : 'venta'}. Márcala si lo es.` : undefined);
    const pending = own ? undefined : unexecuted(row);
    if (odd && !other) doubts.push(odd);
    if (pending && !(other && pending.startsWith(`«${other.value}»`))) doubts.push(pending);
    if (!own && /^[A-Z]{3}[./][A-Z]{3}$/.test(result.label) && result.label.split(/[./]/).every((c) => CODE.test(c))) doubts.push(`«${result.label}» es un cambio de divisa. Márcala si es un valor.`);
    if (!type && signed) result.errors.push('Falta el signo que dice si es compra o venta.');
    else if (!type) result.errors.push(`Indica qué significa el tipo «${text(get('type')) || '(vacío)'}».`);
    const instrument = byKey.get(result.label), currency = importCurrency(instrument?.currency).currency;
    if (!instrument) result.errors.push('Falta identificar el valor.');
    else {
      if (!valid.has(instrument)) result.errors.push('Revisa el identificador (máximo 32 caracteres), el ISIN y la divisa del valor.');
      if (!/^[A-Z]{3}$/.test(instrument.currency)) result.errors.push('La divisa debe tener tres letras, como EUR o USD.');
      if (instrument.problem) result.errors.push(instrument.problem);
    }
    let date = '';
    try { date = importDate(get('date'), options.dateFormat); } catch (e) { result.errors.push((e as Error).message); }
    if (date > latest) checks.push('La fecha es futura. Márcala si es correcta.');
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
    const shares = number('shares'), price = major(number('price')), rawFees = Math.abs(number('fees') ?? 0), fileFees = rawFees / per;
    const amount = options.amountCurrency === 'EUR' ? number('amount') : major(number('amount'));
    const rawFx = /^(?:not available|n\/?a|-+)$/i.test(text(get('fxRate'))) ? null : number('fxRate');
    const fileFx = per > 1 && rawFx != null && rawFx >= MINOR_RATE_FROM ? rawFx / per : rawFx;
    let splitRatio: number | null = null;
    try { splitRatio = importRatio(get('splitRatio'), options.numberFormat); }
    catch (e) { result.errors.push(`${IMPORT_FIELDS.splitRatio}: ${(e as Error).message}`); }
    // Un scrip y un split no llevan importes, y un cobro apuntado en euros sin comisiones no usa el cambio.
    const noFx = type === 'scrip' || type === 'split' || (income && options.amountCurrency === 'EUR' && !fileFees);
    // Un valor en euros con el importe ya en euros no usa el cambio que traiga la fila (el del cobro en su divisa). Solo si
    // la fila dice EUR: con la divisa puesta de serie, ese cambio es la señal de que el valor va en otra.
    const inEuros = instrument?.currency === 'EUR' && rawCurrency.toUpperCase() === 'EUR' && options.amountCurrency === 'EUR' && amount != null;
    let fx = fileFx, asked = false;
    /** El de ese día, si el archivo no lo trae. De un valor en peniques, solo si la fila dice en qué unidad va el precio. */
    const marketFx = () => {
      if (fileFx != null || !currency || currency === 'EUR' || !date || date > latest) return null;
      const minor = !!instrument && instrument.currency !== currency;
      if (minor && rawCurrency !== instrument.currency && !evidence(row, 'price').length) return null;
      asked = true;
      const rate = dayFx?.(currency, date);
      return rate ? Math.round(rate * (minor && rawCurrency === instrument.currency ? 100 : 1) * 10000) / 10000 : null;
    };
    if (fx == null && !inEuros && !noFx) {
      fx = marketFx();
      if (fx) result.fxFrom = 'day';
      // Con el importe en euros y el precio en su divisa, el cambio es el que sale del archivo, como al apuntarla a mano.
      const paid = Math.abs(amount ?? 0), gross = Math.abs((shares ?? 0) * (price ?? 0));
      if (fx && options.amountCurrency === 'EUR' && paid && gross && (type === 'buy' || type === 'sell')) {
        const fee = options.amountIncludesFees ? (type === 'buy' ? 1 : -1) * rawFees : 0;
        const euros = evidence(row, 'fees').includes('EUR'), implied = euros ? gross / (paid - fee) : (gross + fee / per) / paid;
        if (Math.abs(implied / fx - 1) <= 0.02) { fx = Math.round(implied * 10000) / 10000; result.fxFrom = 'amount'; }
        // Sin columna de comisiones, unos euros de diferencia son la comisión.
        else if (options.columns.fees != null || Math.abs(implied - 1) < 0.01 || Math.abs(paid - gross / fx) > 15) doubts.push(`El precio y el importe dan un cambio de ${String(Math.round(implied * 10000) / 10000).replace('.', ',')} y el de ese día es ${String(fx).replace('.', ',')}. Márcala si es correcta.`);
      }
    }
    let fxRate = inEuros ? 1 : fx ?? (instrument?.currency === 'EUR' || noFx ? 1 : null);
    if (!fxRate || fxRate <= 0) result.errors.push(NO_FX);
    if (instrument?.currency === 'EUR' && fxRate !== 1) result.errors.push('Para un valor en EUR, el tipo de cambio debe ser 1. Elige los importes en euros, corrige la divisa del valor o deja el cambio sin asignar.');
    // La divisa que el archivo dice de cada cifra tiene que ser la que se le va a poner.
    const differs = (field: ImportField, expected: string) => { const all = evidence(row, field); return all.length && !all.every((c) => sameCurrency(c, expected)) ? all.map((c) => (c === '$' ? 'dólares' : c)).join(' y ') : null; };
    if (evidence(row, 'shares').some(() => writtenCurrencies(get('shares')).length)) result.errors.push('La cantidad lleva una divisa: parece un importe.');
    const priceIn = currency && differs('price', currency), amountIn = currency && differs('amount', options.amountCurrency === 'EUR' ? 'EUR' : currency);
    if (priceIn) result.errors.push(`El precio está en ${priceIn} y el valor, en ${currency}. Corrige la divisa del valor.`);
    if (amountIn) result.errors.push(`El importe está en ${amountIn}, no en ${options.amountCurrency === 'EUR' ? 'euros' : currency}. Revisa en qué divisa está la columna de importe.`);
    // La comisión va en la divisa del valor y las retenciones, en euros: lo que el archivo dice en la otra se cambia.
    let fees = fileFees;
    if (fileFees && currency && differs('fees', currency)) {
      if (differs('fees', 'EUR')) result.errors.push(`La comisión está en ${differs('fees', currency)} y el valor, en ${currency}.`);
      else fees = cents(rawFees * (fxRate ?? 1));
    }
    const withholding = (field: 'withholdingEs' | 'withholdingForeign') => {
      const value = number(field);
      if (!value || currency === 'EUR' && !differs(field, 'EUR')) return value;
      if (!evidence(row, field).length) {
        if (options.amountCurrency !== 'EUR') checks.push('El archivo no dice si la retención está en euros. Márcala si lo está.');
        return value;
      }
      if (!differs(field, 'EUR')) return value;
      const rate = fx ?? marketFx();
      if (differs(field, currency)) result.errors.push(`${IMPORT_FIELDS[field]}: está en ${differs(field, 'EUR')}.`);
      else if (!rate && !result.errors.includes(NO_FX)) result.errors.push(NO_FX);
      return rate ? cents(value / rate) : null;
    };
    let withholdingEs = withholding('withholdingEs');
    const withholdingForeign = withholding('withholdingForeign');
    if (instrument && fx && !result.fxFrom && currency !== 'EUR' && !noFx) {
      const range = FX_RANGE[currency];
      if (fx === 1 || (range && (fx < range[0] || fx > range[1]))) checks.push(`El cambio ${String(fx).replace('.', ',')} no parece el de ${currency} por 1 €. Márcala si es correcto.`);
    }
    if (instrument && (type === 'buy' || type === 'sell') && fxRate && result.errors.length === 0) {
      const wrong = contraryFigures({ shares, price, amount, fees, fx: fxRate, fileFx, currency, amountCurrency: options.amountCurrency });
      if (wrong) checks.push(`${wrong} Márcala si es correcta.`);
    }
    const transfer = type === 'transfer_out' || type === 'transfer_in';
    if (type === 'buy' || type === 'sell' || transfer) {
      if (!shares && !unread.has('shares')) result.errors.push('Falta la cantidad de títulos o participaciones.');
      if (amount == null && price == null && !unread.has('amount') && !unread.has('price')) result.errors.push('Falta el importe o el precio de la operación.');
    } else if (type && type !== 'scrip' && type !== 'split' && amount == null && !unread.has('amount')) result.errors.push('Falta el importe del cobro.');
    if (undoes)
      result.errors.push('El importe lleva el signo contrario al de los demás cobros del archivo: parece la anulación de un cobro. Excluye esta fila y la del cobro anulado, o corrige ese cobro a mano.');
    let figures: ReturnType<typeof incomeFigures>;
    if (income && !own && shares && price && amount && currency && !result.errors.length) {
      const rate = currency === 'EUR' ? 1 : fx ?? marketFx(), euros = options.amountCurrency === 'EUR';
      if (rate) figures = incomeFigures({ date, shares: Math.abs(shares), price: Math.abs(price), paid: Math.abs(amount), fees, held: withholdingEs == null && withholdingForeign == null ? null : Math.abs(withholdingEs ?? 0) + Math.abs(withholdingForeign ?? 0), fx: rate, currency, euros, net: options.incomeIsNet });
      if (typeof figures === 'string') doubts.push(`${figures} Márcala si es correcta.`);
      else if (figures) {
        withholdingEs = figures.heldEs ?? withholdingEs;
        if (euros && !figures.euros) { fxRate = rate; if (fileFx == null) result.fxFrom = 'day'; }
      }
    }
    let amountEur = amount == null ? 0 : Math.abs(amount) / (options.amountCurrency === 'EUR' ? 1 : (fxRate ?? 1));
    if (type === 'buy' || type === 'sell') {
      const signedFee = type === 'buy' ? fees : -fees;
      if (amount == null) amountEur = (Math.abs(shares ?? 0) * (price ?? 0) + signedFee) / (fxRate ?? 1);
      else if (!options.amountIncludesFees) amountEur += signedFee / (fxRate ?? 1);
    } else if (transfer) {
      if (amount == null) amountEur = Math.abs(shares ?? 0) * (price ?? 0) / (fxRate ?? 1);
    } else if (type === 'scrip' || type === 'split') amountEur = 0;
    else if (figures && typeof figures !== 'string') amountEur = figures.gross / (figures.euros ? 1 : (fxRate ?? 1));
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
      if (parsed.success) result.proposed = parsed.data;
      else result.errors.push(...parsed.error.issues.map((e) => e.message));
    }
    if (asked && result.errors.every((e) => e === NO_FX)) result.missingFx = { currency, date };
    if (instrument) checks.push(...unused(row, type, currency).map((d) => `${d} Márcala si es correcta.`));
    if (withholdingForeign && instrument?.isin?.startsWith('ES')) checks.push('Es un valor español: su retención es de España, no de origen. Márcala si es correcta.');
    if (result.line === cut) doubts.push(`${CUT_ROW} Márcala si está entera.`);
    let pair = pairs.get(index);
    const mate = pair?.other == null ? undefined : byKey.get(importInstrumentKey(body[pair.other]!, options.columns));
    if (pair?.change && instrument && !instrument.problem && mate?.ticker === instrument.ticker) {
      const { ratio } = pair.change;
      if (ratio === 1) return [{ ...result, errors: [], skipped: true, why: ISIN_CHANGED }];
      pair = type === 'buy' ? { ratio, message: splitOfChange(pair.change) } : { half: true, message: `Va con el split de la fila ${headerIndex + pair.other! + 2}.` };
    }
    if (pair) {
      doubts.splice(0, Infinity, `${pair.message} Márcala si es correcta.`);
      if (pair.half) { delete result.proposed; return [{ ...result, errors: [pair.message] }]; }
      if (pair.ratio && result.proposed) result.proposed = { ...result.proposed, type: 'split', shares: null, price: null, fees: 0, fxRate: 1, amountEur: 0, withholdingEs: null, withholdingForeign: null, splitRatio: pair.ratio };
    }
    if (doubts.length) result.doubt = doubts.join(' ');
    if (own && checks.length) result.check = checks.join(' ');
    // Un solo aviso: marcar la fila los resuelve todos.
    if (result.doubt && !accepted?.has(result.line)) result.errors.unshift(result.doubt);
    else if (result.proposed) result.operation = result.proposed;
    return [result];
  });
}

/** Los splits y cambios de ISIN de un archivo sin formato conocido. */
function generalPairs(body: Cell[][], header: Cell[], options: ImportOptions, typeOf: (row: Cell[]) => RowType, headerIndex: number) {
  const n = (row: Cell[], field: ImportField) => { try { return Math.abs(importNumber(getCell(row, options.columns, field), options.numberFormat) ?? 0); } catch { return 0; } };
  const trades = body.map((row) => { const { type } = typeOf(row); return type === 'buy' || type === 'sell' ? type : null; });
  if (!trades.includes('buy') || !trades.includes('sell')) return new Map<number, SplitPair>();
  const total = trades.filter(Boolean).length, filled = (i: number) => body.filter((row, k) => trades[k] && text(row[i])).length;
  const find = (title: RegExp, least: number) => header.flatMap((v, i) => title.test(headerText(v)) && filled(i) > least ? [i] : []);
  const orders = find(ORDER_TITLE, 0), marks = orders.length ? orders : find(FEE_TITLE, total / 2);
  return splitPairs(body.map((row, i): SplitLeg => {
    const type = trades[i], shares = type ? n(row, 'shares') : 0, price = type ? n(row, 'price') : 0;
    let date = '';
    if (type) try { date = importDate(getCell(row, options.columns, 'date'), options.dateFormat); } catch { /* Se avisa al leer su fila. */ }
    return { line: headerIndex + i + 2, id: text(getCell(row, options.columns, 'isin')) || importInstrumentKey(row, options.columns), date, shares: type === 'sell' ? -shares : shares, amount: price ? shares * price : n(row, 'amount'), bare: marks.length > 0 && marks.every((m) => !text(row[m])), key: importInstrumentKey(row, options.columns), name: text(getCell(row, options.columns, 'name')) };
  }));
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

/** Sin el bróker, que se pudo asignar después, ni la comisión: lo importado antes pudo guardarla en euros, y ahora va en la divisa del valor. */
const movement = (o: OperationData) => operationFingerprint({ ...o, broker: null, fees: 0 });

/** ¿Puede ser el mismo bróker? El de la guardada y el de la del archivo. */
export type SameBroker = (saved: string | null, incoming: string | null) => boolean;
/** Sin bróker en una de las dos, coincide con cualquiera: se pudo asignar después. */
const sameBrokerName: SameBroker = (saved, incoming) => {
  const [a, b] = [normalizeImportText(saved), normalizeImportText(incoming)];
  return !a || !b || a === b;
};

/** Operaciones ya vistas, con las mismas cifras. */
export function seenOperations(operations: readonly OperationData[] = [], sameBroker = sameBrokerName) {
  const brokers = new Map<string, Set<string | null>>();
  const seen = {
    has: (o: OperationData): boolean => [...brokers.get(movement(o)) ?? []].some((saved) => sameBroker(saved, o.broker)),
    add(o: OperationData) {
      const key = movement(o), known = brokers.get(key);
      if (known) known.add(o.broker); else brokers.set(key, new Set([o.broker]));
    },
  };
  operations.forEach(seen.add);
  return seen;
}

/** Los mismos días que `SplitDetector` en el servidor: IBKR fecha un split la víspera y otros brókeres, el lunes siguiente. */
const SPLIT_DAYS = 20;
/** Splits ya vistos: mismo valor y ratio en días cercanos. Sin mirar el bróker, porque vale para todas las acciones del valor. */
function seenSplits(registered: readonly OperationData[], valueOf: (ticker: string) => string) {
  const all = registered.filter((o) => o.type === 'split');
  return {
    has: (o: OperationData) => o.type === 'split' && all.some((s) => valueOf(s.ticker) === valueOf(o.ticker) && Math.abs((s.splitRatio ?? 1) / (o.splitRatio ?? 1) - 1) < 0.002
      && Math.abs(Date.parse(s.date) - Date.parse(o.date)) <= SPLIT_DAYS * 86_400_000),
    add: (o: OperationData) => { if (o.type === 'split') all.push(o); },
  };
}

const day = (iso: string) => iso.split('-').reverse().join('/');
const differ = (a: number | null, b: number | null) => Number((a ?? 0).toPrecision(12)) !== Number((b ?? 0).toPrecision(12));
const apart = (o: OperationData, s: OperationData) => Math.abs(Date.parse(o.date) - Date.parse(s.date)) / 86_400_000;
/** ¿Es la guardada con un solo dato cambiado? `moved`: si también puede ser la fecha. */
function corrects(o: OperationData, s: OperationData, sameBroker: boolean, moved: boolean): boolean {
  const changes = [differ(o.shares, s.shares), differ(o.price, s.price), differ(o.splitRatio, s.splitRatio), !sameBroker].filter(Boolean).length;
  // Con otro tipo, todo lo demás igual: una compra que era una venta.
  if (o.type !== s.type) return o.date === s.date && changes === 0 && cents(o.amountEur - s.amountEur) === 0;
  // Al cambiar la cantidad o el precio cambia el importe; con otra fecha, todo lo demás tiene que ser igual.
  return o.date === s.date ? changes <= 1 : moved && changes === 0 && cents(o.amountEur - s.amountEur) === 0;
}
/**
 * Lo que hay que preguntar de las filas del Excel propio que no están registradas: si parecen la corrección de una guardada
 * que ya no está en el archivo (añadirla dejaría las dos) y, si se han retocado, lo que no cuadre en sus cifras.
 */
export function ownFileDoubts(rows: readonly ImportPreviewRow[], registered: readonly OperationData[]): Map<ImportPreviewRow, string> {
  const out = new Map<ImportPreviewRow, string>();
  if (!rows.some((r) => r.own)) return out;
  const broker = (o: OperationData) => normalizeImportText(o.broker);
  const sameBroker = (a: OperationData, b: OperationData) => sameBrokerName(a.broker, b.broker);
  // Cada guardada se empareja con una sola fila: de dos iguales, si se cambia una, la otra sigue en el archivo.
  const left = new Set(registered), saved = new Map<string, OperationData[]>(), like = new Map<string, OperationData[]>();
  const put = (m: Map<string, OperationData[]>, key: string, o: OperationData) => { const all = m.get(key); if (all) all.push(o); else m.set(key, [o]); };
  const value = (o: OperationData) => o.ticker.toUpperCase();
  for (const o of registered) { put(saved, movement(o), o); put(like, value(o), o); }
  const pending: [ImportPreviewRow, OperationData][] = [];
  for (const row of rows) {
    if (!row.proposed || row.skipped) continue;
    const o = row.proposed, same = (saved.get(movement(o)) ?? []).filter((s) => left.has(s) && sameBroker(s, o) && !(row.own && differ(o.fees, s.fees)));
    const twin = same.find((s) => broker(s) === broker(o)) ?? same[0];
    if (twin) left.delete(twin); else pending.push([row, o]);
  }
  const own = rows.filter((r) => r.own && r.proposed).length, fresh = pending.filter(([r]) => r.own).length;
  /** El archivo es de esta cartera, y no el de una cuenta que se está rehaciendo. */
  const edited = fresh * 2 <= own;
  // Los cobros repiten importe de un trimestre a otro.
  for (const [row, o] of pending) {
    const found = (like.get(value(o)) ?? []).filter((s) => left.has(s) && corrects(o, s, sameBroker(o, s), edited || !isIncome(o.type))).sort((a, b) => Number(a.type !== o.type) - Number(b.type !== o.type) || apart(o, a) - apart(o, b))[0];
    if (found) left.delete(found);
    const doubt = [found && `Parece corregir la del ${day(found.date)}, ya guardada. Corrígela en el Registro, o márcala si es otra.`, row.own && edited && row.check].filter(Boolean).join(' ');
    if (doubt) out.set(row, doubt);
  }
  return out;
}

type Named = Pick<Instrument, 'ticker' | 'symbol' | 'isin' | 'name'>;
const ISIN_CODE = /^[A-Z]{2}[A-Z\d]{9}\d$/;
/** ¿Son el mismo valor con otro identificador? `undefined`, si no hay nada que comparar. */
function sameValue(a: Named, b: Named): boolean | undefined {
  if (a.isin && b.isin) return a.isin.toUpperCase() === b.isin.toUpperCase();
  const [m, n] = [a, b].map((i) => i.name?.match(/\b(?:class|clase|cl|series?)\s+([a-z])\b/i)?.[1]!.toUpperCase());
  if (m && n && m !== n) return false;
  // «AAPL.US», «AAPL»: el código sin su bolsa; «BRK.B» lleva su clase.
  const codes = (i: Named) => [i.ticker, i.symbol].flatMap((c) => c && !ISIN_CODE.test(c.toUpperCase()) ? [c.toUpperCase().replace(/[.:_](?![AB]$).*$/, '')] : []);
  const names = [a, b].map((i) => i.name ? companyKey(i.name) : ''), [x, y] = names as [string, string], ca = codes(a), cb = codes(b);
  if (ca.some((c) => cb.includes(c))) return true;
  // El mismo nombre con otro código puede ser otra clase de acciones (GOOG y GOOGL): lo dicen sus operaciones.
  if (x && y && (x === y || x.startsWith(`${y} `) || y.startsWith(`${x} `))) return ca.length && cb.length ? undefined : true;
  return (x && y) || (ca.length && cb.length) ? false : undefined;
}

/** Lo que puede separar un cobro apuntado a mano del que trae después el archivo: días y parte del importe. */
const SAME_INCOME_DAYS = 10;
const SAME_INCOME_RATIO = 0.05;
/** Días a los que se busca la que se guardó con otra fecha: menos que los de una aportación mensual. */
const MOVED_DAYS = 20;

const isTrade = (o: OperationData) => o.type === 'buy' || o.type === 'sell';
/** Lo que separa el importe de dos compras o ventas, si no llega a un 2 %; con sus costes o sin ellos, que pueden venir aparte. */
function tradeGap(o: OperationData, saved: OperationData): number | undefined {
  const gross = (t: OperationData) => t.amountEur - (t.type === 'buy' ? 1 : -1) * t.fees / (t.fxRate || 1);
  const gaps = ([[o.amountEur, saved.amountEur], [gross(o), gross(saved)]] as const).flatMap(([a, b]) => Math.abs(a - b) <= b * 0.02 + 1e-9 ? [Math.abs(a - b)] : []);
  return gaps.length ? Math.min(...gaps) : undefined;
}

/**
 * ¿Es la misma ejecución? Por el precio en la divisa del valor, que se repite en los extractos de un bróker aunque el cambio y los
 * costes varíen, y no en otro bróker. Si a uno le falta el precio, por el importe sin costes en esa divisa.
 */
function samePrice(o: OperationData, s: OperationData): boolean {
  if ((o.fxRate === 1) !== (s.fxRate === 1) && normalizeImportText(o.broker) === normalizeImportText(s.broker)) {
    // Un valor guardado en euros y en su divisa: con el cambio de ese día.
    const [a, b] = [o, s].map((t) => (t.amountEur - (t.type === 'buy' ? 1 : -1) * t.fees / t.fxRate) / (t.shares || 1)) as [number, number];
    return Math.abs(a - b) <= 0.011 / Math.min(o.shares || 1, s.shares || 1) + b * 0.0005;
  }
  if (o.price != null && s.price != null) {
    const [a, b] = [o, s].map((t) => String(t.price).split('.')[1]?.length ?? 0) as [number, number];
    // Con más de cuatro decimales sale de dividir el importe: vale lo que diga el otro, y el céntimo del importe repartido.
    const slack = Math.max(a, b) > 4 ? 0.5 / 10 ** Math.max(2, Math.min(a, b)) + 0.0055 / ((a > b ? o : s).shares || 1) : 0.00051;
    return Math.abs(o.price - s.price) < slack;
  }
  const each = (t: OperationData) => (t.amountEur * (t.fxRate || 1) - (t.type === 'buy' ? 1 : -1) * t.fees) / (t.shares || 1);
  const [a, b] = [each(o), each(s)];
  return Math.abs(a - b) <= 0.011 / Math.max(o.shares || 1, s.shares || 1) + (o.fxRate === 1 && s.fxRate === 1 ? 0 : b * 0.001);
}
const held = (o: OperationData) => (o.withholdingEs ?? 0) + (o.withholdingForeign ?? 0);
/** El mismo cobro del mismo día: en bruto y neto, o en euros y con la cifra de su divisa. */
const sameNet = (o: OperationData, s: OperationData) => o.date === s.date && [[o, s], [s, o]].some(([a, b]) => cents(a!.amountEur - held(a!) - b!.amountEur) === 0 || (a!.fxRate !== 1 && Math.abs(a!.amountEur * a!.fxRate - b!.amountEur) <= 0.006 * a!.fxRate));
/**
 * Los valores del archivo que ya están con otro identificador (unos extractos ponen el código y otros, el ISIN), por lo que coincide
 * en sus operaciones. `sure`: a falta de dos compras o ventas iguales, o de una y el mismo nombre, solo se puede preguntar.
 */
function otherNames(rows: readonly OperationData[], registered: readonly OperationData[], keyOf: (ticker: string) => string, saved: Map<string, Named>, file: Map<string, Named>, same: (o: OperationData, s: OperationData) => boolean) {
  const inFile = new Set([...file.keys()].map(keyOf)), days = new Map<string, OperationData[]>(), found = new Map<string, Map<string, { alike: boolean | undefined; equal: Set<OperationData>; near: number; own: boolean }>>();
  const at = (o: OperationData) => `${o.date} ${o.type}`;
  for (const s of registered) if (!inFile.has(keyOf(s.ticker))) { const all = days.get(at(s)); if (all) all.push(s); else days.set(at(s), [s]); }
  for (const o of rows) for (const s of days.get(at(o)) ?? []) {
    const [mine, theirs, a, b] = [saved.get(s.ticker), file.get(o.ticker), keyOf(o.ticker), keyOf(s.ticker)];
    if (!mine || !theirs || (mine.isin && theirs.isin)) continue;
    const all = found.get(a) ?? new Map<string, { alike: boolean | undefined; equal: Set<OperationData>; near: number; own: boolean }>(), one = all.get(b) ?? { alike: sameValue(theirs, mine), equal: new Set<OperationData>(), near: 0, own: false };
    found.set(a, all.set(b, one));
    const gap = Math.abs(o.amountEur - s.amountEur), exact = cents(gap) === 0;
    if (one.alike && same(o, s) && !differ(o.shares, s.shares) && !differ(o.splitRatio, s.splitRatio) && gap <= s.amountEur * 0.02) { one.equal.add(s); one.own = true; }
    else if (!isTrade(o)) one.near += Number(isIncome(o.type) && same(o, s) && (exact || sameNet(o, s)));
    else if (!differ(o.shares, s.shares)) { if (exact || samePrice(o, s)) { one.equal.add(s); one.own ||= same(o, s); } }
    else if (same(o, s) && samePrice(o, s)) one.near++;
  }
  const out = new Map<string, { key: string; alike: boolean | undefined; sure: boolean }>();
  for (const [ticker, all] of found) {
    const [best] = [...all].filter(([, { alike, equal, near, own }]) => equal.size > 1 || (alike !== false && (own || near))).sort(([, a], [, b]) => b.equal.size - a.equal.size || Number(!!b.alike) - Number(!!a.alike) || b.near - a.near);
    if (best) out.set(ticker, { key: best[0], alike: best[1].alike, sure: best[1].alike !== false && (best[1].equal.size > 1 || (!!best[1].alike && best[1].own)) });
  }
  return out;
}
/** De `items`, los dos o más que suman `total`; de varias formas, la de menos `gap`. */
function piecesOf<T>(items: readonly T[], shares: (v: T) => number, total: number, gap: (found: T[]) => number | undefined, budget: { left: number }): T[] | undefined {
  // Los trozos de una orden vienen seguidos y salen pronto; con muchas sueltas el mismo día, probarlo todo no acaba.
  const all = items.filter((v) => shares(v) < total);
  let best: T[] | undefined, least = Infinity, tries = Math.min(1500, budget.left);
  budget.left -= tries;
  const look = (from: number, found: T[], left: number) => {
    if (Math.abs(left) <= total * 1e-6) {
      const d = found.length > 1 ? gap(found) : undefined;
      if (d != null && d < least) { best = found; least = d; }
    } else if (left > 0) for (let i = from; i < all.length && tries-- > 0; i++) look(i + 1, [...found, all[i]!], left - shares(all[i]!));
  };
  look(0, [], total);
  budget.left += Math.max(0, tries);
  return best;
}

/**
 * ¿Está ya una fila del archivo en la cartera, o más arriba en el mismo archivo? La única regla de «Posible duplicada»: empareja
 * una a una las filas con las guardadas, de lo más seguro a lo menos. `asked`: lo que hay que preguntar de las que parecen una
 * guardada con otros datos. `add`: la fila que se va a añadir.
 */
export function sameOperations(rows: readonly ImportPreviewRow[], { registered, existing, incoming, sameBroker = sameBrokerName }: {
  registered: readonly OperationData[]; existing: readonly Instrument[]; incoming: readonly Instrument[]; sameBroker?: SameBroker;
}) {
  const named = (all: readonly Instrument[]) => new Map(all.map((i) => [i.ticker, i])), file = named(incoming);
  // Al guardarla, el valor recibe el ISIN que le faltaba.
  const identity = identityByTicker([...named([...incoming, ...existing]).values()].map((i) => i.isin ? i : { ...i, isin: file.get(i.ticker)?.isin ?? null }));
  const keyOf = (ticker: string) => identity.get(ticker)?.key ?? ticker, read = (r: ImportPreviewRow) => r.operation ?? r.proposed;
  const asked = ownFileDoubts(rows, registered), free = new Set(registered), pairs = new Map<ImportPreviewRow, OperationData>();
  const open = rows.flatMap((row) => { const o = read(row); return !o || row.skipped || asked.has(row) ? [] : [{ row, o }]; });
  const same = (o: OperationData, s: OperationData) => sameBroker(s.broker, o.broker);
  let renamed: ReturnType<typeof otherNames> = new Map();
  /** Qué valor es, en todos los pasos. */
  const valueOf = (ticker: string) => { const key = keyOf(ticker); return renamed.get(key)?.key ?? key; };
  const rest = () => open.filter(({ row }) => !pairs.has(row));
  const groups = <T,>(all: Iterable<T>, key: (v: T) => string | null) => {
    const out = new Map<string, T[]>();
    for (const v of all) { const k = key(v), list = k == null ? undefined : out.get(k); if (list) list.push(v); else if (k != null) out.set(k, [v]); }
    return out;
  };
  /** Empareja lo que coincide en `key`, primero lo más cercano según `gap` (sin él, no coinciden) y antes lo que no está en duda. */
  const match = (key: (o: OperationData) => string | null, gap: (o: OperationData, saved: OperationData) => number | undefined) => {
    const saved = groups(free, key);
    const found = rest().flatMap(({ row, o }) => { const k = key(o); return k == null ? [] : (saved.get(k) ?? []).flatMap((s) => { const d = gap(o, s); return d == null ? [] : [{ row, s, d }]; }); });
    for (const { row, s } of found.sort((a, b) => Number(!!a.row.doubt) - Number(!!b.row.doubt) || a.d - b.d)) if (!pairs.has(row) && free.has(s)) { pairs.set(row, s); free.delete(s); }
  };
  const exact = (o: OperationData) => movement({ ...o, ticker: valueOf(o.ticker) });
  const trade = (o: OperationData) => isTrade(o) ? JSON.stringify([valueOf(o.ticker), o.date, o.type]) : null;
  const order = (o: OperationData) => isTrade(o) ? JSON.stringify([valueOf(o.ticker), o.date, o.type, o.shares]) : null;
  const income = (o: OperationData) => isIncome(o.type) ? valueOf(o.ticker) : null;
  const incomeGap = (o: OperationData, s: OperationData) => sameNet(o, s) ? 0 : apart(o, s) <= SAME_INCOME_DAYS && Math.abs(cents(o.amountEur - s.amountEur)) <= s.amountEur * SAME_INCOME_RATIO + 1e-9 ? apart(o, s) : undefined;

  const equals = () => {
    match(exact, (o, s) => same(o, s) ? 0 : undefined);
    // En otro extracto del mismo bróker cambian el cambio, los costes o la forma de dar el precio.
    match(order, (o, s) => same(o, s) ? tradeGap(o, s) : undefined);
  };
  equals();
  // Lo que queda puede estar con otro identificador.
  renamed = otherNames(rest().map(({ o }) => o), [...free], keyOf, named([...incoming, ...existing]), file, same);
  if (renamed.size) equals();
  // Se le cambió el bróker en la app: el archivo sigue diciendo el suyo.
  const other = (o: OperationData, s: OperationData) => !same(o, s) && samePrice(o, s);
  match(order, (o, s) => other(o, s) ? tradeGap(o, s) : undefined);
  // Ni compras ni cobros (un scrip, un split), con otro identificador.
  match((o) => JSON.stringify([valueOf(o.ticker), o.date, o.type, o.shares, o.splitRatio]), (o, s) => {
    const gap = Math.abs(o.amountEur - s.amountEur);
    return keyOf(o.ticker) !== keyOf(s.ticker) && same(o, s) && gap <= s.amountEur * 0.02 ? gap : undefined;
  });
  // Una orden que en un extracto va entera y en otro, partida en sus ejecuciones; ese día puede haber además otras sueltas.
  type Open = (typeof open)[number];
  const sum = (all: OperationData[], f: (o: OperationData) => number) => all.reduce((total, o) => total + f(o), 0), shares = (o: OperationData) => o.shares ?? 0;
  const whole = (list: OperationData[]) => ({ ...list[0]!, shares: sum(list, shares), price: list.some((o) => o.price == null) ? null : sum(list, (o) => shares(o) * o.price!) / sum(list, shares), amountEur: sum(list, (o) => o.amountEur), fees: sum(list, (o) => o.fees) });
  const join = (file: Open[], mine: OperationData[]) => { for (const { row } of file) pairs.set(row, mine[0]!); for (const s of mine) free.delete(s); };
  const budget = { left: 200_000 };
  const splitOrders = (can: (o: OperationData, s: OperationData) => boolean, exactPrice = false, joined = join) => {
    const gapOf = (file: Open[], mine: OperationData[]) => { const [a, b] = [whole(file.map(({ o }) => o)), whole(mine)]; return exactPrice && !samePrice(a, b) ? undefined : tradeGap(a, b); };
    const saved = groups(free, trade);
    for (const [key, all] of groups(rest(), ({ o }) => trade(o))) {
      const mine = (saved.get(key) ?? []).filter((s) => all.some(({ o }) => can(o, s)));
      if (!mine.length) continue;
      if (mine.length + all.length > 2 && all.every(({ o }) => mine.every((s) => can(o, s))) && Math.abs(sum(all.map(({ o }) => o), shares) / sum(mine, shares) - 1) <= 1e-6 && gapOf(all, mine) != null) { joined(all, mine); continue; }
      for (const s of mine) {
        const found = piecesOf(all.filter(({ row, o }) => !pairs.has(row) && can(o, s)), ({ o }) => shares(o), shares(s), (list) => gapOf(list, [s]), budget);
        if (found) joined(found, [s]);
      }
      for (const one of all.filter(({ row }) => !pairs.has(row))) {
        const found = piecesOf(mine.filter((s) => free.has(s) && can(one.o, s)), shares, shares(one.o), (list) => gapOf([one], list), budget);
        if (found) joined([one], found);
      }
    }
  };
  /** Las posiciones cerradas solo traen los trozos vendidos de una compra: la guardada vale para varias filas mientras le queden acciones. */
  const soldPieces = (can: (o: OperationData, s: OperationData) => boolean, found: (file: Open[], s: OperationData) => void) => {
    const saved = groups(free, trade);
    for (const [key, all] of groups(rest(), ({ o }) => trade(o))) for (const s of saved.get(key) ?? []) {
      let left = shares(s);
      const fit = all.filter(({ row, o }) => !pairs.has(row) && !asked.has(row) && can(o, s) && samePrice(o, s)).sort((a, b) => shares(b.o) - shares(a.o)).filter(({ o }) => { if (shares(o) > left + 1e-9) return false; left -= shares(o); return true; });
      // Una sola con otra cantidad puede ser una corregida a mano: se pregunta más abajo.
      if (fit.length > 1) found(fit, s);
    }
  };
  splitOrders(same);
  soldPieces(same, (file, s) => join(file, [s]));
  splitOrders(other);
  // En otro bróker y a varios precios, solo la media es la misma: no demuestra nada, pero se tiene en cuenta.
  const averaged = new Map<ImportPreviewRow, { o: OperationData; s: OperationData }>();
  splitOrders((o, s) => !same(o, s), true, (file, mine) => { join(file, mine); for (const { row, o } of file) averaged.set(row, { o, s: mine[0]! }); });

  // ¿Se cambió de bróker, o tiene lo mismo en los dos? A favor, las ejecuciones que están allí; en contra, las del mismo día y
  // cantidad a otro precio y las anteriores que no están en ninguno. Con una sola, o sin una mayoría clara, no se sabe.
  const trades = open.filter(({ row, o }) => isTrade(o) && !averaged.has(row)).map(({ row, o }) => ({ o, s: pairs.get(row) })), own = new Set(trades.flatMap(({ o, s }) => s && same(o, s) ? [valueOf(o.ticker)] : []));
  const savedTrades = groups(registered, trade), brokerOf = (s: OperationData) => normalizeImportText(s.broker);
  const count = (broker: string, list: typeof trades) => {
    const there = list.filter(({ o, s }) => s && !same(o, s) && brokerOf(s) === broker), last = there.reduce((max, { o }) => o.date > max ? o.date : max, '');
    const against = list.filter(({ o, s }) => {
      if (s) return false;
      const near = (savedTrades.get(trade(o)!) ?? []).filter((k) => brokerOf(k) === broker);
      return (o.date <= last || near.some((k) => k.shares === o.shares && tradeGap(o, k) != null)) && !near.some((k) => shares(k) > shares(o) && samePrice(o, k));
    });
    return { yes: new Set(there.map(({ s }) => s)).size, no: against.length };
  };
  const NO = 0, MAYBE = 1, YES = 2, verdict = ({ yes, no }: { yes: number; no: number }) => yes > 1 && yes > no * 2 ? YES : yes > 0 && yes >= no ? MAYBE : NO;
  const byValue = groups(trades, ({ o }) => valueOf(o.ticker)), known = new Map<string, number>();
  const moved = (o: OperationData, s: OperationData): number => {
    const value = valueOf(o.ticker), broker = brokerOf(s), key = JSON.stringify([value, broker]);
    let is = known.get(key);
    if (is == null) {
      const mine = count(broker, byValue.get(value) ?? []);
      is = verdict(mine);
      // Con una o ninguna de ese valor, lo que digan las demás del archivo.
      if (mine.yes < 2 && !mine.no && !own.has(value)) is = Math.max(is, verdict(count(broker, trades)));
      known.set(key, is);
    }
    return is;
  };
  const ask = (row: ImportPreviewRow, s: OperationData) => asked.set(row, `Parece la del ${day(s.date)}, que está guardada con otros datos. Márcala si es otra.`);
  for (const [row, { o, s }] of averaged) if (moved(o, s) !== YES) { pairs.delete(row); ask(row, s); }
  soldPieces((o, s) => !same(o, s) && moved(o, s) === YES, (file, s) => join(file, [s]));
  soldPieces((o, s) => !same(o, s) && moved(o, s) === MAYBE, (file, s) => { for (const { row } of file) ask(row, s); free.delete(s); });
  match(income, (o, s) => same(o, s) ? incomeGap(o, s) : undefined);
  match(income, (o, s) => !same(o, s) && moved(o, s) === YES ? incomeGap(o, s) : undefined);

  // Sin la seguridad de que sea el mismo valor, solo vale una compra o venta igual en su bróker.
  for (const [row, s] of pairs) {
    const o = read(row)!, name = renamed.get(keyOf(o.ticker));
    if (name && !name.sure && keyOf(s.ticker) !== keyOf(o.ticker) && !(name.alike !== false && isTrade(o) && same(o, s) && !differ(o.shares, s.shares))) { pairs.delete(row); ask(row, s); }
  }

  // Lo ya visto con las mismas cifras: también la segunda de dos filas iguales, y los splits, que valen para todos los brókeres.
  const seen = seenOperations(registered, sameBroker), splits = seenSplits(registered, valueOf);
  for (const { row, o } of open) if (pairs.has(row)) seen.add(o);
  const has = (r: ImportPreviewRow): boolean => { const o = read(r); return !!o && !asked.has(r) && (pairs.has(r) || seen.has(o) || splits.has(o)); };
  // Lo que queda suelto a los dos lados: una guardada de ese bróker y de esos días que se corrigió a mano. Añadir la fila dejaría las dos.
  const dates = open.map(({ o }) => o.date).sort(), first = dates[0] ?? '', last = dates.at(-1) ?? '';
  const loose = groups([...free].filter((s) => s.broker && s.date >= first && s.date <= last), (s) => valueOf(s.ticker));
  // El precio que falta o que baila por el cambio no es un dato corregido.
  const priced = (o: OperationData, s: OperationData) => ({ ...o, price: o.price == null || s.price == null || samePrice(o, s) || Math.abs(o.price - s.price) <= s.price * 0.02 ? s.price : o.price });
  const fixed = rest().filter(({ row }) => !row.own && !has(row)).flatMap(({ row, o }) => (loose.get(valueOf(o.ticker)) ?? [])
    .filter((s) => o.broker && apart(o, s) <= MOVED_DAYS && (same(o, s) || (isIncome(o.type) && moved(o, s) === MAYBE ? incomeGap(o, s) != null : moved(o, s)))
      && (corrects(priced(o, s), s, true, !isIncome(o.type)) || (isIncome(o.type) && !same(o, s) && incomeGap(o, s) != null))).map((s) => ({ row, s, d: Number(o.type !== s.type) * 100 + apart(o, s) })));
  for (const { row, s } of fixed.sort((a, b) => a.d - b.d)) if (!asked.has(row) && free.delete(s)) ask(row, s);
  return { asked, has, add: (o: OperationData) => { seen.add(o); splits.add(o); } };
}
