import { cents } from './money.ts';
import { MINOR_RATE_FROM } from './ledger.ts';
import { isIncome, type OperationType } from './operations.ts';
import { instrumentInputSchema, operationInputSchema, type Instrument } from './schemas.ts';
import {
  cellTextOf as text, changesOf, contraryFigures, CUT_ROW, cutLastRow, discoverImportInstruments, FX_RANGE, importCurrency, importDate, importInstrumentKey, importNumber, importOptionsSchema, ISIN_CHANGED, isRights, MAYBE_NET, NO_CURRENCY, NO_FX, normalizeImportText, simpleRatio, splitOfChange, splitPairs,
  type SameBroker, type Cell, type ColumnMap, type DayFx, type ImportInstrument, type ImportOptions, type ImportPreviewRow, type IsinChange,
} from './import.ts';

/**
 * Los extractos de brókeres conocidos. Cada formato se reconoce por sus títulos y dice, sin mirar los datos, qué es cada
 * columna y qué hace cada fila: una operación, dos (posiciones cerradas), parte de otra (la retención de un dividendo) o
 * ninguna. Lo que no se sabe leer con certeza sale como problema o como duda, nunca se completa. Lo no reconocido sigue por
 * `previewImport`.
 */
export interface Figure { value: number; /** Tal como viene; vacía, la del valor. */ currency: string }
export interface FormatOp {
  type: OperationType; date: string; ticker: string; isin: string; name: string;
  /** La del precio tal como viene («GBX»); vacía si el archivo no la dice. */
  currency: string;
  shares?: number | null; price?: number | null; amount?: Figure | null;
  /** El importe de la compra o la venta no lleva dentro las comisiones. */
  grossAmount?: boolean;
  /** El cobro ya lleva quitada su retención. */
  net?: boolean;
  /** Cada compra puede ir en una divisa (cripto): se pasa a la del valor. */
  convert?: boolean;
  fees?: Figure[]; withheld?: Figure[]; /** La retención es la española. */ spain?: boolean;
  /** Unidades de la divisa del precio por 1 €. */
  fx?: number | null; /** El archivo no dice de qué cuenta es ese cambio: se compara con el del día. */ checkFx?: boolean; splitRatio?: number; notes?: string; doubt?: string;
  /** Mitad de un cambio de ISIN, y el valor y la fila de la otra. */
  change?: IsinChange; mate?: { key: string; line: number };
}
export interface FormatRow {
  /** Fila del archivo, contando desde 1, y la de sus títulos (desde 0). */
  line: number; header: number;
  /** Única: el cierre de una posición comparte fila con su apertura. */
  key: number;
  label: string; op?: FormatOp; problem?: string; skipped?: boolean;
}
interface Draft extends FormatRow { tax?: { id: string; date: string; figure: Figure } }

export interface ImportFormat {
  id: string; name: string;
  /** El archivo no dice si cada orden es compra o venta: se pregunta. */
  asksType?: boolean;
  /** ¿Son estos los títulos? */
  match: (titles: string[]) => boolean;
  /** Las columnas principales, para verlas y poder cambiarlas a mano. */
  columns: Partial<Record<keyof ColumnMap, Title[]>>;
  dates: 'dmy' | 'mdy' | 'auto';
  decimals?: 'comma' | 'dot';
  read: (file: File) => Draft[];
}

/** El bróker del extracto, escrito como ya esté en la cartera («Trading212»). */
export function formatBroker(format: ImportFormat, known: readonly (string | null | undefined)[]): string {
  const name = format.name.split(',')[0]!;
  // Si está con sus dos nombres, el del extracto.
  return known.find((b) => b && bareBroker(b) === bareBroker(name)) ?? known.find((b) => b && brokerId(b) === brokerId(name)) ?? name;
}

const bareBroker = (v: string) => normalizeImportText(v).replace(/[^a-z0-9]/g, '');
/** Otros nombres de los brókeres con formato propio. */
const BROKER_ALIAS: Record<string, string> = { ibkr: 'interactivebrokers', ib: 'interactivebrokers', t212: 'trading212', tr: 'traderepublic', schwab: 'charlesschwab' };
const brokerId = (v: string) => { const bare = bareBroker(v); return BROKER_ALIAS[bare] ?? bare; };
/**
 * El bróker de un archivo cuando lo ha puesto la app y no la persona: la operación guardada con un nombre que no se conoce puede
 * ser suya, y la de otro bróker conocido, no.
 */
export function brokerRule(own: string | null): SameBroker {
  const known = new Set([...IMPORT_FORMATS.map((f) => brokerId(f.name.split(',')[0]!)), 'ing', 'renta4', 'openbank', 'coinbase', 'bbva', 'caixabank', 'bankinter', 'santander', 'sabadell', 'scalablecapital']);
  return (saved, incoming) => {
    const [a, b] = [brokerId(saved ?? ''), brokerId(incoming ?? '')];
    return !a || !b || a === b || (own != null && incoming === own && !known.has(a));
  };
}

type Title = string | RegExp;
interface File { rows: Cell[][]; at: number; options: ImportOptions; dates: ImportOptions['dateFormat']; number: (row: Cell[], i: number) => number | null }

const title = (v: Cell) => normalizeImportText(v).trim();
const findTitle = (titles: string[], names: readonly Title[]): number => {
  for (const name of names) {
    const i = titles.findIndex((t) => typeof name === 'string' ? t === name : name.test(t));
    if (i >= 0) return i;
  }
  return -1;
};
const has = (titles: string[], ...names: Title[]) => names.every((n) => findTitle(titles, [n]) >= 0);

/** La forma de escribir los decimales de una celda, si no admite dudas. */
function decimalStyle(v: Cell): 'comma' | 'dot' | null {
  if (typeof v !== 'string') return null;
  const s = v.replace(/[^\d.,-]/g, ''), m = s.match(/^-?(?:(\d+)|\d{1,3}(?:([.,])\d{3})+)([.,])(\d+)$/);
  if (!m || /[a-z]{4}|:/i.test(v) || m[2] === m[3] || (m[1] && m[4]!.length === 3 && m[1] !== '0')) return null;
  return m[3] === ',' ? 'comma' : 'dot';
}
/** La que comparten todas las celdas que lo dejan claro; null si ninguna lo dice o se contradicen. */
function sharedStyle(cells: Iterable<Cell[]>): 'comma' | 'dot' | null {
  let found: 'comma' | 'dot' | null = null;
  for (const row of cells) for (const v of row) {
    const s = decimalStyle(v);
    if (s && found && s !== found) return null;
    found ??= s;
  }
  return found;
}
function numberReader(rows: Cell[][], options: ImportOptions, fixed?: 'comma' | 'dot') {
  let file: 'comma' | 'dot' | null | undefined;
  return (row: Cell[], i: number): number | null => {
    const v = i < 0 ? null : row[i];
    if (options.numberFormat !== 'auto') return importNumber(v, options.numberFormat);
    try { return importNumber(v, 'auto'); } catch (e) {
      // «1.200»: lo aclaran las demás cifras de la fila o, si no, las del archivo.
      const known = fixed ?? sharedStyle([row]) ?? (file === undefined ? (file = sharedStyle(rows)) : file);
      if (!known) throw e;
      return importNumber(v, known);
    }
  };
}

/** Las filas de una tabla leídas por el título de sus columnas. */
function table(file: File, at: number) {
  const titles = (file.rows[at] ?? []).map(title);
  const col = (...names: Title[]) => findTitle(titles, names);
  return {
    titles, col,
    s: (row: Cell[], i: number) => i < 0 ? '' : text(row[i]),
    n: (row: Cell[], i: number) => file.number(row, i),
    d: (row: Cell[], i: number) => importDate(i < 0 ? null : row[i], file.dates),
  };
}

const PROBLEM = {
  options: 'Opciones, futuros y CFD no se importan.',
  short: 'Las posiciones en corto no se importan.',
  corporate: (what: string) => `«${what}» no se importa: apúntalo a mano si cambia tus acciones.`,
  free: 'Entrada sin importe (derechos o acciones liberadas): apúntala a mano.',
};
const SCRIP = 'Acciones recibidas sin importe: se apuntan como scrip.';
/** Los derechos recibidos gratis no se apuntan: su venta no es de un valor que se tenga, sino un cobro. Los comprados, sí. */
function sellRights(rows: Draft[]): Draft[] {
  const bought = new Set(rows.flatMap(({ op }) => op?.type === 'buy' ? [op.isin || op.ticker] : []));
  for (const { op } of rows) if (op?.type === 'sell' && isRights(op.isin, `${op.name} ${op.ticker}`) && !bought.has(op.isin || op.ticker)) {
    op.type = 'rights_sale';
    op.doubt = 'Venta de derechos recibidos gratis: se apunta como cobro.';
    // El cobro va en bruto.
    if (op.amount && !op.grossAmount) op.amount.value += (op.fees ?? []).reduce((sum, f) => f.currency === op.amount!.currency ? sum + f.value : sum, 0);
  }
  return rows;
}
type Read = Omit<Draft, 'line' | 'header' | 'key' | 'label'> & { label?: string };
/** Una fila: lo que falla al leerla (una fecha, un número) es su problema, no el del archivo. */
function each(file: File, at: number, to: number, read: (row: Cell[], index: number) => Read | Read[] | null): Draft[] {
  const out: Draft[] = [];
  for (let index = at + 1; index < to; index++) {
    const row = file.rows[index]!;
    if (row.every((v) => !text(v))) continue;
    let found: Read | Read[] | null;
    try { found = read(row, index); } catch (e) { found = { problem: (e as Error).message, label: '' }; }
    (Array.isArray(found) ? found : found ? [found] : []).forEach((r, i) => out.push({
      ...r, line: index + 1, header: at, key: index + 1 + i / 2,
      label: r.label ?? ((r.op && (r.op.ticker || r.op.isin || r.op.name)) || ''),
    }));
  }
  return out;
}
const skip: Read = { skipped: true };
const problem = (message: string, label = ''): Read => ({ problem: message, label });
const fig = (value: number | null, currency: string): Figure | null => value == null ? null : { value, currency };
const list = (...all: (Figure | null)[]): Figure[] => all.flatMap((f) => f && f.value ? [{ ...f, value: Math.abs(f.value) }] : []);

/**
 * Cada retención va con su dividendo: el del mismo valor, día y divisa. Un cobro y su anulación exacta no son ninguno; lo que
 * queda sin pareja se dice.
 */
function joinTaxes(rows: Draft[]): Draft[] {
  const dividends = new Map<string, Draft[]>(), taxes = new Map<string, Draft[]>();
  const add = (map: Map<string, Draft[]>, key: string, r: Draft) => { const all = map.get(key); if (all) all.push(r); else map.set(key, [r]); };
  const idOf = (o: FormatOp) => o.isin || o.ticker || o.name;
  const positive = new Map<string, Draft[]>();
  const same = (r: Draft) => `${idOf(r.op!)}|${r.op!.amount!.currency}|${Math.abs(r.op!.amount!.value)}`;
  for (const r of rows) if (r.op?.type === 'dividend' && r.op.amount && r.op.amount.value > 0) add(positive, same(r), r);
  for (const r of rows) {
    if (r.op?.type !== 'dividend' || !r.op.amount || r.op.amount.value >= 0) continue;
    const day = Date.parse(r.op.date), found = (positive.get(same(r)) ?? []).filter((p) => p.op)
      .sort((a, b) => Math.abs(Date.parse(a.op!.date) - day) - Math.abs(Date.parse(b.op!.date) - day))[0];
    delete r.op;
    if (found) { delete found.op; found.skipped = true; r.skipped = true; } else r.problem = 'Anula un cobro que no está en el archivo.';
  }
  for (const r of rows) {
    if (r.op?.type === 'dividend' && r.op.amount) add(dividends, `${idOf(r.op)}|${r.op.date}|${r.op.amount.currency}`, r);
    if (r.tax) add(taxes, `${r.tax.id}|${r.tax.date}|${r.tax.figure.currency}`, r);
  }
  for (const [key, all] of taxes) {
    const paid = dividends.get(key) ?? [], total = all.reduce((sum, r) => sum + r.tax!.figure.value, 0);
    for (const r of all) {
      // Lo devuelto y vuelto a retener se compensa.
      if (Math.abs(total) < 0.005) { r.skipped = true; continue; }
      if (!paid.length) { r.problem = 'Retención sin su dividendo en el archivo.'; continue; }
      if (total > 0) { r.problem = 'La retención lleva el signo contrario.'; continue; }
      const ratio = (d: Draft) => Math.abs(r.tax!.figure.value) / d.op!.amount!.value;
      const fits = paid.filter((d) => ratio(d) < 0.45), free = fits.filter((d) => !d.op!.withheld?.length), pool = free.length ? free : fits.length ? fits : paid;
      const best = pool.length === 1 ? pool[0]! : pool.reduce((a, d) => Math.abs(d.line - r.line) < Math.abs(a.line - r.line) || (d.line !== a.line && ratio(a) < 0.04) ? d : a);
      (best.op!.withheld ??= []).push({ ...r.tax!.figure, value: -r.tax!.figure.value });
      r.skipped = true;
    }
  }
  return rows;
}

/** Los pares de un split o de un cambio de ISIN, que el bróker apunta como una venta y una compra sin orden ni costes. */
function joinSplits(rows: Draft[], bare: (r: Draft) => boolean, odd: ReadonlySet<string>): Draft[] {
  const trades = rows.filter((r) => r.op && (r.op.type === 'buy' || r.op.type === 'sell') && bare(r));
  const pairs = splitPairs(trades.map(({ op, line }) => ({ line, id: op!.isin || op!.ticker || op!.name, date: op!.date, shares: (op!.type === 'sell' ? -1 : 1) * (op!.shares ?? 0), amount: (op!.shares ?? 0) * (op!.price ?? 0), bare: true, key: keyOf(op!), name: op!.name })), odd);
  // Lo que se tenía cuenta también las compras y ventas corrientes.
  const all = rows.flatMap((r) => r.op && (r.op.type === 'buy' || r.op.type === 'sell') && !bare(r) ? [r.op] : []);
  for (const c of changesOf(pairs.values())) for (const o of all) {
    const key = keyOf(o);
    if (key === c.from) { if (o.date <= c.date) c.held += (o.type === 'sell' ? -1 : 1) * (o.shares ?? 0); else c.sure = false; }
    if (key === c.to && o.date < c.date) c.sure = false;
  }
  trades.forEach((r, i) => {
    const pair = pairs.get(i);
    if (!pair) return;
    if (pair.change) Object.assign(r.op!, { change: pair.change, mate: { key: keyOf(trades[pair.other!]!.op!), line: trades[pair.other!]!.line } });
    if (pair.ratio) r.op = { ...r.op!, type: 'split', splitRatio: pair.ratio, shares: null, price: null, amount: null, fees: [], fx: null, doubt: pair.message };
    else if (pair.half) { delete r.op; r.problem = pair.message; }
    else r.op!.doubt = pair.message;
  });
  return rows;
}

// ——— DEGIRO ———
const DEGIRO_TOTAL = /^(?:total|gesamt)/, DEGIRO_COSTS = /^(?:costes|transaction|transaccion|transaktion)/;
const DEGIRO_TRADES: ImportFormat = {
  id: 'degiro', name: 'DEGIRO, transacciones', dates: 'dmy',
  match: (t) => has(t, /^(?:fecha|date|datum)$/, /^(?:hora|time|uhrzeit)$/, /^(?:producto|product|produkt)$/, 'isin', /^(?:bolsa de|reference(?: exchange|$)|referenzborse)/, /^(?:numero|quantity|anzahl)$/, /^(?:precio|price|kurs)$/, /^(?:valor local|local value|wert in lokalwahrung?)$/, DEGIRO_TOTAL),
  columns: { date: ['fecha', 'date', 'datum'], isin: ['isin'], name: ['producto', 'product', 'produkt'], shares: ['numero', 'quantity', 'anzahl'], price: ['precio', 'price', 'kurs'], amount: [DEGIRO_TOTAL], fees: [DEGIRO_COSTS], fxRate: ['tipo de cambio', 'exchange rate', 'wechselkurs'] },
  read(file) {
    const t = table(file, file.at), c = (...n: Title[]) => t.col(...n);
    const [date, name, isin, shares, price, total, costs, auto, fx] = [c('fecha', 'date', 'datum'), c('producto', 'product', 'produkt'), c('isin'), c('numero', 'quantity', 'anzahl'), c('precio', 'price', 'kurs'), c(DEGIRO_TOTAL), c(DEGIRO_COSTS), c(/autofx/), c('tipo de cambio', 'exchange rate', 'wechselkurs')];
    /** La divisa va en el título («Total EUR») o en la columna sin título de su derecha; en unos extractos alemanes, de su izquierda. */
    const beside = (row: Cell[], i: number) => !t.titles[i + 1] ? t.s(row, i + 1) : t.titles[i - 1] ? '' : t.s(row, i - 1);
    const money = (row: Cell[], i: number) => i < 0 ? null : fig(t.n(row, i), t.titles[i]!.match(/\b(eur|usd|gbp|chf|sek|nok|dkk|pln|czk|huf)$/)?.[1]?.toUpperCase() ?? beside(row, i));
    const bare = new Set<number>(), odd = new Set<string>();
    const rows = each(file, file.at, file.rows.length, (row, index) => {
      const n = t.n(row, shares), id = t.s(row, isin), label = id || t.s(row, name), paid = money(row, total);
      if (!n) return problem('Falta la cantidad de títulos o participaciones.', label);
      if (!paid?.value) {
        odd.add(t.d(row, date));
        return n < 0 || paid?.value !== 0 || t.n(row, price) || isRights(id, t.s(row, name)) ? problem(PROBLEM.free, label)
          : { op: { type: 'scrip', date: t.d(row, date), ticker: '', isin: id, name: t.s(row, name), currency: t.s(row, price + 1), shares: n, doubt: SCRIP } };
      }
      if (!paid.currency) return problem('El total no dice su divisa.', label);
      const fees = list(money(row, costs), auto < 0 ? null : fig(t.n(row, auto), paid.currency)), currency = t.s(row, price + 1);
      // Sin costes ni, detrás del total, un número de orden (unos extractos lo llevan una columna más allá de su título).
      if (!fees.length && !row.slice(total + 1).some((v) => /[a-z\d]{4}/i.test(text(v)))) bare.add(index + 1);
      return { op: { type: n < 0 ? 'sell' : 'buy', date: t.d(row, date), ticker: '', isin: id, name: t.s(row, name), currency, shares: Math.abs(n), price: t.n(row, price), amount: { ...paid, value: Math.abs(paid.value) }, fees, fx: t.n(row, fx),
        ...((n < 0) === (paid.value < 0) ? { doubt: `La cantidad y el importe no tienen el signo de una ${n < 0 ? 'venta' : 'compra'}.` } : !currency ? { doubt: 'El archivo no dice la divisa del precio.' } : {}) } };
    });
    return sellRights(joinSplits(rows, (r) => bare.has(r.line), odd));
  },
};

const DEGIRO_TRADE = /^(compra|venta|buy|sell|koop|verkoop) ([\d.,]+) (?:.*[^\s@] ?)?@ ?([\d.,]+) ([A-Z]{3})\b/i;
const DEGIRO_ACCOUNT: ImportFormat = {
  id: 'degiro-cuenta', name: 'DEGIRO, estado de cuenta', dates: 'dmy',
  match: (t) => has(t, /^(?:fecha|date|datum)$/, /^(?:fecha valor|value date|valutadatum)$/, /^(?:producto|product)$/, 'isin', /^(?:descripcion|description|omschrijving)$/, /^(?:variacion|change|mutatie)$/, /^(?:saldo|balance)$/),
  columns: { date: ['fecha', 'date', 'datum'], isin: ['isin'], name: ['producto', 'product'], type: ['descripcion', 'description', 'omschrijving'], currency: ['variacion', 'change', 'mutatie'] },
  read(file) {
    const t = table(file, file.at), c = (...n: Title[]) => t.col(...n);
    const [date, name, isin, what, fxAt, change, saldo, order] = [c('fecha', 'date', 'datum'), c('producto', 'product'), c('isin'), c('descripcion', 'description', 'omschrijving'), c('tipo', 'fx'), c('variacion', 'change', 'mutatie'), c('saldo', 'balance'), c('id orden', 'order id')];
    const orders = new Map<string, { fees: Figure[]; fx: number | null }>(), orderOf = new Map<number, string>();
    const day = (row: Cell[]) => { try { return t.d(row, date); } catch { return ''; } };
    let last = -1;
    const kind = (row: Cell[]) => title(row[what]);
    // Primero, los costes y el cambio de cada orden, que van en otras filas.
    file.rows.forEach((row, i) => {
      if (i <= file.at) return;
      const id = t.s(row, order);
      // El número de orden partido en dos líneas.
      if (id && !t.s(row, date) && last >= 0) { orderOf.set(last, (orderOf.get(last) ?? '') + id); return; }
      last = i;
      if (id) orderOf.set(i, id);
    });
    const taxOf = new Map<string, Figure[]>(), used = new Set<string>(), charged = new Set<string>();
    const isCost = (k: string) => /^(?:costes de transaccion|degiro transactie|degiro transaction|transaction and\/or|transaction fee)/.test(k), isLevy = (k: string) => /(?:transaction tax|impuesto.*transacciones|stamp duty)/.test(k);
    file.rows.forEach((row, i) => {
      const id = orderOf.get(i), k = kind(row);
      if (i <= file.at) return;
      try {
        if (id && (isCost(k) || isLevy(k))) { const o = orders.get(id) ?? { fees: [], fx: null }; orders.set(id, o); o.fees.push(...list(fig(t.n(row, change + 1), t.s(row, change)))); }
        else if (id && t.s(row, fxAt)) { const o = orders.get(id) ?? { fees: [], fx: null }; orders.set(id, o); o.fx = t.n(row, fxAt); }
        else if (isLevy(k)) { const key = `${t.s(row, isin)}|${day(row)}`; taxOf.set(key, [...(taxOf.get(key) ?? []), ...list(fig(t.n(row, change + 1), t.s(row, change)))]); }
      } catch { /* El número ilegible se avisa al leer su fila. */ }
    });
    /** El separador de una orden («1,200 … @1.234»): el de las demás descripciones y, si no lo dicen, el de los importes. */
    let decimals: 'comma' | 'dot' | null | undefined;
    const decimalsOf = () => {
      if (decimals !== undefined) return decimals;
      const body = file.rows.slice(file.at + 1), orders = body.map((row) => t.s(row, what).match(DEGIRO_TRADE)?.slice(2, 4) ?? []);
      return decimals = sharedStyle(orders) ?? sharedStyle(body.map((row) => [row[change + 1]!, row[saldo + 1]!]));
    };
    const rows = each(file, file.at, file.rows.length, (row, index) => {
      const k = kind(row), id = t.s(row, isin), label = id || t.s(row, name);
      if (!t.s(row, date)) return null;
      const trade = t.s(row, what).match(DEGIRO_TRADE);
      const base = { date: '', ticker: '', isin: id, name: t.s(row, name), currency: t.s(row, change) };
      if (trade) {
        const sell = /^(?:v|sell)/i.test(trade[1]!), amount = fig(t.n(row, change + 1), base.currency), currency = trade[4]!.toUpperCase();
        if (!amount) return problem('Falta el importe de la operación.', label);
        // Cantidad y precio llevan el mismo separador: vale la lectura cuyo producto da el importe.
        const fits = (file.options.numberFormat === 'auto' ? ['comma', 'dot'] as const : [file.options.numberFormat]).flatMap((style) => {
          try {
            const n = importNumber(trade[2]!, style)!, p = importNumber(trade[3]!, style)!;
            return Math.abs(n * p - Math.abs(amount.value)) <= Math.abs(amount.value) * 0.005 + 0.02 ? [{ style, n, p }] : [];
          } catch { return []; }
        });
        // «1,200 @1.234» da lo mismo de las dos formas: 1,2 a 1.234 o 1.200 a 1,234.
        const unsure = fits.length > 1 && fits[0]!.n !== fits[1]!.n, known = unsure ? decimalsOf() : null, found = fits.find((f) => f.style === known) ?? fits[0];
        if (!found) return problem('La cantidad por el precio no da el importe.', label);
        const at = orderOf.get(index), linked = at ? orders.get(at) : undefined, own = t.d(row, date), levy = `${id}|${own}`;
        const extra = !sell && !used.has(levy) ? taxOf.get(levy) ?? [] : [];
        if (extra.length) used.add(levy);
        // El coste de una orden es uno, aunque se ejecute en varias veces: va con la primera.
        const costs = at && !charged.has(at) ? linked?.fees ?? [] : [];
        if (at) charged.add(at);
        return { op: { ...base, type: sell ? 'sell' : 'buy', date: own, currency, shares: found.n, price: found.p, amount: { ...amount, value: Math.abs(amount.value) }, grossAmount: true, fees: [...costs, ...extra], fx: currency === 'EUR' ? null : linked?.fx ?? null,
          ...(unsure && !known ? { doubt: `«${trade[2]}» y «${trade[3]}» se pueden leer de dos formas: elige el separador decimal.` } : at ? {} : { doubt: 'Sin número de orden no se sabe su comisión.' }) } };
      }
      if (/^(?:dividendo?s?|dividend)$/.test(k)) return { op: { ...base, type: 'dividend', date: t.d(row, date), amount: fig(t.n(row, change + 1), base.currency) } };
      if (/^(?:retencion del dividendo|dividend tax|dividendbelasting)$/.test(k)) return { label, tax: { id, date: t.d(row, date), figure: { value: t.n(row, change + 1) ?? 0, currency: base.currency } } };
      if (isLevy(k)) return orderOf.get(index) || used.has(`${id}|${day(row)}`) ? skip : { label, problem: '' };
      if (!id || /^NLFLATEX/i.test(id) || isCost(k) || /^(?:valuta|cambio de divisa|fx (?:credit|debit)|ingreso cambio|retirada cambio|currency (?:credit|debit))/.test(k)) return skip;
      return problem(PROBLEM.corporate(t.s(row, what)), label);
    });
    // El impuesto se suma a su compra, que en el extracto va después.
    for (const r of rows) if (r.problem === '') { if (used.has(`${r.label}|${day(file.rows[r.line - 1]!)}`)) { delete r.problem; r.skipped = true; } else r.problem = 'Impuesto de una compra que no está en el archivo: súmalo a su comisión.'; }
    return joinTaxes(rows);
  },
};

// ——— Interactive Brokers ———
const IBKR_NOT_STOCK = /^(?:opt|fut|fop|fsfop|war|iopt|cfd|bill|bond|cmdty|crypto)$|option|future|warrant|structured|cfd|bond|bill|opcion|futuro|estructurad|bono|letra/;
const OPTION_CODE = /\d{2}[A-Z]{3}\d{2} |\d{6}[CP]\d{5,8}|^-[A-Z]|\d{2}\/\d{2}\/\d{4} /;
/** «AAPL(US0378331005) Cash Dividend…». */
const ibkrText = (s: string) => { const m = s.match(/^([A-Z\d. ]{1,20})\s?\(([A-Z]{2}[A-Z\d]{9}\d)?/); return { ticker: m?.[1]?.trim() ?? '', isin: m?.[2] ?? '' }; };
const RETURNED = /return of capital|(?:devolucion|retorno) del? capital/i;
const capital = 'Es una devolución de capital, no un dividendo.';
const ibkrDividend = (what: string, base: Omit<FormatOp, 'type' | 'name'>): Read => ({ op: { ...base, name: '', type: 'dividend', ...(RETURNED.test(what) ? { doubt: capital } : {}) } });

/** El extracto en español: secciones, columnas y clases de activo con su nombre en inglés. */
const IBKR_ES: Record<string, string> = {
  operaciones: 'trades', dividendos: 'dividends', 'retencion de impuestos': 'withholding tax', 'acciones corporativas': 'corporate actions', transferencias: 'transfers', 'informacion de instrumento financiero': 'financial instrument information',
  'categoria de activo': 'asset category', divisa: 'currency', simbolo: 'symbol', 'fecha/hora': 'date/time', fecha: 'date', 'fecha del informe': 'report date', 'precio trans': 't price', productos: 'proceeds', 'tarifa/com': 'comm/fee',
  descripcion: 'description', codigo: 'code', 'id de seguridad': 'security id', acciones: 'stocks',
};
const ibkrTitle = (v: string, section: string) => v === 'cantidad' ? (/^(?:operaciones|acciones corporativas|transferencias)$/.test(section) ? 'quantity' : 'amount') : IBKR_ES[v] ?? v;
const IBKR_ACTIVITY: ImportFormat = {
  id: 'ibkr', name: 'Interactive Brokers, extracto de actividad', dates: 'auto', decimals: 'dot',
  match: (raw) => {
    if (raw[1] !== 'header') return false;
    const t = raw.map((v) => ibkrTitle(v, raw[0]!));
    return (t[0] === 'trades' && has(t, 'symbol', 'date/time', 't price')) || (t[0] === 'dividends' && has(t, 'date', 'amount'));
  },
  columns: { ticker: ['symbol', 'simbolo'], date: ['date/time', 'date', 'fecha/hora', 'fecha'], shares: ['quantity', 'cantidad'], price: ['t price', 'precio trans'], amount: ['proceeds', 'amount', 'productos'], fees: ['comm/fee', 'tarifa/com'], currency: ['currency', 'divisa'] },
  read(source) {
    const file: File = { ...source, rows: source.rows.map((row) => {
      const section = title(row[0]);
      if (!IBKR_ES[section]) return row;
      const head = title(row[1]) === 'header', at = section === 'operaciones' ? 3 : 2;
      return row.map((v, i) => i === 0 ? IBKR_ES[section]! : head ? ibkrTitle(title(v), section) : i === at && title(v) === 'acciones' ? 'stocks' : v);
    }) };
    const isins = new Map<string, { isin: string; name: string }>(), out: Draft[] = [];
    const first = file.rows.findIndex((r) => title(r[1]) === 'header');
    const sections: { name: string; at: number; to: number }[] = [];
    for (let i = Math.max(0, first); i < file.rows.length; i++) if (title(file.rows[i]![1]) === 'header') sections.push({ name: title(file.rows[i]![0]), at: i, to: file.rows.length });
    sections.forEach((s, i) => { s.to = sections[i + 1]?.at ?? s.to; });
    for (const s of sections) if (s.name === 'financial instrument information') {
      const t = table(file, s.at), [symbol, id, name] = [t.col('symbol'), t.col('security id'), t.col('description')];
      for (const row of file.rows.slice(s.at + 1, s.to)) for (const one of t.s(row, symbol).split(/, ?/)) if (/^[A-Z]{2}[A-Z\d]{9}\d$/.test(t.s(row, id))) isins.set(one, { isin: t.s(row, id), name: t.s(row, name) });
    }
    const known = (ticker: string, isin = '') => ({ ticker, isin: isin || isins.get(ticker)?.isin || '', name: isins.get(ticker)?.name ?? '' });
    for (const s of sections) {
      const t = table(file, s.at), c = t.col;
      const data = (read: (row: Cell[]) => Read | null) => out.push(...each(file, s.at, s.to, (row) => title(row[1]) === 'data' && title(row[0]) === s.name ? read(row) : null));
      if (s.name === 'trades') {
        const [level, kind, cur, symbol, date, shares, price, fee, code] = [c('datadiscriminator'), c('asset category'), c('currency'), c('symbol'), c('date/time'), c('quantity'), c('t price'), c('comm/fee'), c('code')], proceeds = c('proceeds');
        data((row) => {
          if (level >= 0 && title(row[level]) !== 'order') return null;
          const ticker = t.s(row, symbol), asset = title(row[kind]);
          if (asset === 'forex') return { ...skip, label: ticker };
          if (IBKR_NOT_STOCK.test(asset) || OPTION_CODE.test(ticker)) return problem(PROBLEM.options, ticker);
          if (/(?:^|;)Ca(?:;|$)/.test(t.s(row, code))) return problem('Orden cancelada.', ticker);
          const n = t.n(row, shares) ?? 0, currency = t.s(row, cur);
          return { op: { ...known(ticker), type: n < 0 ? 'sell' : 'buy', date: t.d(row, date), currency, shares: Math.abs(n), price: t.n(row, price), amount: list(fig(t.n(row, proceeds), currency))[0], grossAmount: true, fees: list(fig(t.n(row, fee), currency)) } };
        });
      } else if (s.name === 'dividends' || s.name === 'withholding tax' || s.name === 'payment in lieu of dividends') {
        const [cur, date, what, amount] = [c('currency'), c('date'), c('description'), c('amount')];
        data((row) => {
          const currency = t.s(row, cur), says = t.s(row, what), who = ibkrText(says);
          if (!/^[A-Z]{3}$/.test(currency)) return null;
          const value = t.n(row, amount) ?? 0, day = t.d(row, date), id = known(who.ticker, who.isin);
          if (s.name === 'withholding tax') return who.ticker ? { label: who.ticker, tax: { id: id.isin || id.ticker, date: day, figure: { value, currency } } } : { ...skip };
          if (!who.ticker) return problem('Falta identificar el valor.');
          const read = ibkrDividend(says, { ...id, date: day, currency, amount: { value, currency } });
          read.op!.name = id.name;
          return read;
        });
      } else if (s.name === 'corporate actions') {
        const [kind, cur, date, what] = [c('asset category'), c('currency'), c('date/time', 'report date'), c('description')], quantity = c('quantity'), seen = new Map<string, number>();
        const says = (row: Cell[]) => t.s(row, what).replace(/ \([^()]*\)$/, '');
        for (const row of file.rows.slice(s.at + 1, s.to)) seen.set(says(row), (seen.get(says(row)) ?? 0) + 1);
        data((row) => {
          if (!/^stocks/.test(title(row[kind]))) return null;
          const m = t.s(row, what).match(/ split (\d+(?:\.\d+)?) (?:for|para) (\d+(?:\.\d+)?)/i), who = ibkrText(t.s(row, what));
          const free = t.n(row, quantity) ?? 0;
          if (/\b(?:stock dividend|dividendo en acciones)\b/i.test(t.s(row, what)) && free > 0 && t.s(row, what).endsWith(`, ${who.isin})`)) return { op: { ...known(who.ticker, who.isin), type: 'scrip', date: t.d(row, date), currency: t.s(row, cur), shares: free, doubt: SCRIP } };
          if (!m || seen.get(says(row)) !== 1) return problem(PROBLEM.corporate(t.s(row, what).slice(0, 80)), who.ticker);
          return { op: { ...known(who.ticker, who.isin), type: 'split', date: t.d(row, date), currency: t.s(row, cur), splitRatio: +m[1]! / +m[2]! } };
        });
      } else if (s.name === 'transfers') {
        const symbol = c('symbol'), kind = c('asset category');
        data((row) => /^stocks/.test(title(row[kind])) ? problem(PROBLEM.corporate('Transfers'), t.s(row, symbol)) : null);
      }
    }
    return joinTaxes(sellRights(out));
  },
};

const IBKR_FLEX: ImportFormat = {
  id: 'ibkr-flex', name: 'Interactive Brokers, Flex de operaciones', dates: 'auto', decimals: 'dot',
  match: (t) => has(t, 'tradedate', 'quantity', 'tradeprice', 'currencyprimary', 'ibcommission', 'buy/sell'),
  columns: { ticker: ['symbol'], isin: ['isin'], name: ['description'], date: ['tradedate'], type: ['buy/sell'], shares: ['quantity'], price: ['tradeprice'], amount: ['trademoney'], fees: ['ibcommission'], currency: ['currencyprimary'] },
  read(file) {
    const t = table(file, file.at), c = t.col;
    const [symbol, isin, name, date, side, shares, price, money, fee, feeCur, taxes, cur, kind, rate, mult, level, code] = [c('symbol'), c('isin'), c('description'), c('tradedate'), c('buy/sell'), c('quantity'), c('tradeprice'), c('trademoney'), c('ibcommission'), c('ibcommissioncurrency'), c('taxes'), c('currencyprimary'), c('assetclass'), c('fxratetobase'), c('multiplier'), c('levelofdetail'), c('notes/codes')];
    const body = file.rows.slice(file.at + 1);
    // La orden entera, sus operaciones o sus ejecuciones: solo un nivel.
    const levels = level < 0 ? [] : ['order', 'trade', 'execution'].filter((l) => body.some((r) => title(r[level]) === l)).slice(0, 1);
    // «FXRateToBase» solo sirve si la cuenta va en euros, y eso lo dicen las filas en euros.
    const euro = rate >= 0 && body.some((r) => t.s(r, cur) === 'EUR' && t.s(r, rate) !== '' && +t.s(r, rate) === 1);
    return sellRights(each(file, file.at, file.rows.length, (row) => {
      if (levels.length && title(row[level]) !== levels[0]) return null;
      const ticker = t.s(row, symbol), id = t.s(row, isin), label = ticker || id, asset = title(row[kind]), currency = t.s(row, cur);
      if (!t.s(row, side) || title(row[side]) === 'buy/sell') return null;
      if (asset === 'cash' || /^[A-Z]{3}\.[A-Z]{3}$/.test(ticker)) return { ...skip, label };
      if (IBKR_NOT_STOCK.test(asset) || OPTION_CODE.test(ticker) || (t.n(row, mult) ?? 1) !== 1) return problem(PROBLEM.options, label);
      const type = title(row[side]);
      if (/\(ca/.test(type) || /(?:^|;)Ca(?:;|$)/.test(t.s(row, code))) return problem('Orden cancelada.', label);
      if (type !== 'buy' && type !== 'sell') return problem(`Indica qué significa el tipo «${t.s(row, side)}».`, label);
      if (!label) return problem('Falta identificar el valor: puede ser un cambio de divisa.');
      const base = euro && currency !== 'EUR' ? t.n(row, rate) : null;
      return { op: { type, date: t.d(row, date), ticker, isin: id, name: t.s(row, name), currency, shares: Math.abs(t.n(row, shares) ?? 0), price: t.n(row, price), amount: list(fig(t.n(row, money), currency))[0], grossAmount: true,
        fees: [...list(fig(t.n(row, fee), t.s(row, feeCur) || currency)), ...list(fig(t.n(row, taxes), currency))], fx: base ? Math.round(10000 / base) / 10000 : null } };
    }));
  },
};

const IBKR_FLEX_CASH: ImportFormat = {
  id: 'ibkr-flex-dividendos', name: 'Interactive Brokers, Flex de dividendos', dates: 'auto', decimals: 'dot',
  match: (t) => has(t, 'type', 'settledate', 'description', 'amount', 'currencyprimary') && !has(t, 'tradeprice'),
  columns: { ticker: ['symbol'], isin: ['isin'], date: ['settledate'], type: ['type'], amount: ['amount'], currency: ['currencyprimary'] },
  read(file) {
    const t = table(file, file.at), c = t.col, [kind, date, isin, what, amount, cur, symbol, level] = [c('type'), c('settledate'), c('isin'), c('description'), c('amount'), c('currencyprimary'), c('symbol'), c('levelofdetail')];
    return joinTaxes(each(file, file.at, file.rows.length, (row) => {
      if (/^summary$/.test(title(level < 0 ? null : row[level]))) return null;
      const type = title(row[kind]), says = t.s(row, what), who = ibkrText(says), id = t.s(row, isin) || who.isin, ticker = t.s(row, symbol) || who.ticker, currency = t.s(row, cur);
      const income = /^(?:dividends?|payment in lieu of dividends?)$/.test(type), tax = type === 'withholding tax';
      if (!income && !tax) return { ...skip, label: ticker };
      if (!id && !ticker) return tax ? skip : problem('Falta identificar el valor.');
      const value = t.n(row, amount) ?? 0, day = t.d(row, date);
      return tax ? { label: ticker, tax: { id: id || ticker, date: day, figure: { value, currency } } } : ibkrDividend(says, { ticker, isin: id, date: day, currency, amount: { value, currency } });
    }));
  },
};

const IBKR_HISTORY: ImportFormat = {
  id: 'ibkr-historial', name: 'Interactive Brokers, historial', dates: 'auto', decimals: 'dot',
  match: (t) => has(t, 'date', 'description', 'transaction type', 'symbol', 'quantity', 'price', 'price currency', 'net amount'),
  columns: { ticker: ['symbol'], name: ['description'], date: ['date'], type: ['transaction type'], shares: ['quantity'], price: ['price'], amount: ['net amount'], fees: ['commission'], currency: ['price currency'] },
  read(file) {
    const t = table(file, file.at), c = t.col, [date, what, kind, symbol, shares, price, cur, fee, net, gross] = [c('date'), c('description'), c('transaction type'), c('symbol'), c('quantity'), c('price'), c('price currency'), c('commission'), c('net amount'), c('gross amount')];
    const said = file.rows.slice(0, file.at).find((r) => r.some((v) => title(v) === 'base currency')), body = file.rows.slice(file.at + 1);
    // Los importes van en la divisa de la cuenta: la dice el resumen o una compra en euros que cuadra.
    const base = said ? text(said[said.findIndex((v) => title(v) === 'base currency') + 1]) : body.some((r) => {
      try { return t.s(r, cur) === 'EUR' && Math.abs(Math.abs((t.n(r, shares) ?? 0) * (t.n(r, price) ?? 0)) - Math.abs(t.n(r, gross) ?? 0)) < 0.02; } catch { return false; }
    }) ? 'EUR' : '';
    return joinTaxes(each(file, file.at, file.rows.length, (row) => {
      if (title(row[1]) === 'header') return null;
      const type = title(row[kind]), says = t.s(row, what), who = ibkrText(says), ticker = t.s(row, symbol) || who.ticker;
      const income = /^(?:dividend|payment in lieu)/.test(type), trade = type === 'buy' || type === 'sell';
      if (type === 'foreign tax withholding') return ticker ? { label: ticker, tax: { id: who.isin || ticker, date: t.d(row, date), figure: { value: t.n(row, net) ?? 0, currency: base || 'EUR' } } } : skip;
      if (income) {
        if (!ticker) return problem('Falta identificar el valor.');
        const read = ibkrDividend(says, { ticker, isin: who.isin, date: t.d(row, date), currency: base || 'EUR', amount: fig(t.n(row, net), base || 'EUR') });
        if (!base) read.op!.doubt = 'El archivo no dice si la cuenta va en euros.';
        return read;
      }
      if (!trade) return !ticker || /^[A-Z]{3}\.[A-Z]{3}$/.test(ticker) || /^(?:deposit|withdrawal|credit interest|debit interest|other fee|forex|sales tax|adjustment)/.test(type) ? { ...skip, label: ticker } : problem(PROBLEM.corporate(t.s(row, kind)), ticker);
      if (OPTION_CODE.test(ticker)) return problem(PROBLEM.options, ticker);
      const feeFig = list(fig(t.n(row, fee), base || 'EUR'));
      return { op: { type, date: t.d(row, date), ticker, isin: '', name: says, currency: t.s(row, cur), shares: Math.abs(t.n(row, shares) ?? 0), price: t.n(row, price), amount: list(fig(t.n(row, net), base || 'EUR'))[0], fees: feeFig } };
    }));
  },
};

// ——— Trading 212 ———
const T212_TIME = /^time(?: \(utc\))?$/;
const TRADING_212: ImportFormat = {
  id: 'trading212', name: 'Trading 212', dates: 'auto', decimals: 'dot',
  match: (t) => has(t, 'action', T212_TIME, 'isin', 'ticker', 'no of shares', 'price / share', /^total(?: \([a-z]{3}\))?$/),
  columns: { ticker: ['ticker'], isin: ['isin'], name: ['name'], date: [T212_TIME], type: ['action'], shares: ['no of shares'], price: ['price / share'], amount: [/^total/], currency: ['currency (price / share)'], fxRate: ['exchange rate'], withholdingForeign: ['withholding tax'] },
  read(file) {
    const t = table(file, file.at), c = t.col, [action, time, isin, ticker, name, shares, price, cur, fx, total, held] = [c('action'), c(T212_TIME), c('isin'), c('ticker'), c('name'), c('no of shares'), c('price / share'), c('currency (price / share)'), c('exchange rate'), c(/^total/), c(/^withholding tax/)];
    /** «Total» con «Currency (Total)», o «Total (EUR)» en los antiguos. */
    const curOf = (i: number) => { const own = t.titles[i]?.match(/\(([a-z]{3})\)$/)?.[1]?.toUpperCase(), beside = c(`currency (${t.titles[i] ?? ''})`); return (row: Cell[]) => own ?? t.s(row, beside); };
    const totalCur = curOf(total), heldCur = curOf(held);
    const costs = t.titles.flatMap((h, i) => /\b(?:fee|stamp duty|transaction tax|ptm levy)\b/.test(h) && !/^currency \(/.test(h) ? [{ i, cur: curOf(i) }] : []);
    const taxRows = file.rows.some((r) => /tax\)$/i.test(t.s(r, action)));
    const closes = new Map<string, number>();
    for (const r of file.rows.slice(file.at + 1)) if (title(r[action]) === 'stock split close') { try { closes.set(`${t.s(r, isin)}|${t.d(r, time)}`, t.n(r, shares) ?? 0); } catch { /* Se avisa en su fila. */ } }
    return joinTaxes(each(file, file.at, file.rows.length, (row) => {
      const type = title(row[action]), id = t.s(row, isin), base = { ticker: t.s(row, ticker), isin: id, name: t.s(row, name), currency: t.s(row, cur) }, label = base.ticker || id;
      if (!id && !base.ticker) return skip;
      const amount = fig(t.n(row, total), totalCur(row)), date = t.d(row, time), n = t.n(row, shares), rate = t.n(row, fx);
      const trade = type.match(/^(?:market|limit|stop|stop limit) (buy|sell)$/)?.[1] as 'buy' | 'sell' | undefined;
      if (amount && !amount.currency) return problem('El total no dice su divisa.', label);
      if (trade) return { op: { ...base, type: trade, date, shares: n, price: t.n(row, price), amount: amount && { ...amount, value: Math.abs(amount.value) }, fees: list(...costs.map((k) => fig(t.n(row, k.i), k.cur(row)))), // Con la cuenta en otra divisa, el cambio es contra ella y no contra el euro.
        fx: base.currency === 'EUR' || (amount && amount.currency !== 'EUR') ? null : rate } };
      if (/^dividend.*tax\)$/.test(type) && !/exempt/.test(type)) return { label, tax: { id, date, figure: { value: amount?.value ?? 0, currency: amount?.currency ?? '' } } };
      if (type.startsWith('dividend')) {
        const withheld = held < 0 ? [] : list(fig(t.n(row, held), heldCur(row)));
        // El total es neto: la retención de la fila se le suma. En los extractos nuevos va en su propia fila.
        return { op: { ...base, type: 'dividend', date, shares: null, price: null, amount, net: withheld.length > 0, withheld, fx: base.currency === amount?.currency ? rate : null, checkFx: true,
          ...(RETURNED.test(type) ? { doubt: capital } : withheld.length || taxRows || held >= 0 ? {} : { doubt: MAYBE_NET }) } };
      }
      if (type === 'stock split close') return skip;
      const old = type === 'stock split open' ? closes.get(`${id}|${date}`) : undefined;
      if (old && n) return { op: { ...base, type: 'split', date, splitRatio: simpleRatio(n / old) } };
      return problem(PROBLEM.corporate(t.s(row, action)), label);
    }));
  },
};

// ——— Trade Republic ———
/** La retención de un valor de fuera puede ser la de su país o la española: solo el 15 % de los convenios lo aclara. */
const whoseTax = (isin: string, tax: number, gross: number): Pick<FormatOp, 'doubt'> => !tax || isin.startsWith('ES') || Math.abs(tax / gross - 0.15) < 0.02 || Math.abs(tax - gross * 0.15) < 0.011 ? {} : { doubt: 'El archivo no dice si la retención es de España o de origen: se apunta como de origen.' };
const TRADE_REPUBLIC: ImportFormat = {
  id: 'trade-republic', name: 'Trade Republic', dates: 'auto', decimals: 'dot',
  match: (t) => has(t, 'datetime', 'date', 'category', 'type', 'asset class', 'symbol', 'shares', 'price', 'amount', 'fee', 'tax', 'currency'),
  columns: { ticker: ['symbol'], name: ['name'], date: ['date'], type: ['type'], shares: ['shares'], price: ['price'], amount: ['amount'], fees: ['fee'], currency: ['currency'], withholdingForeign: ['tax'] },
  read(file) {
    const t = table(file, file.at), c = t.col, [date, kind, asset, name, symbol, shares, price, amount, fee, tax, cur] = [c('date'), c('type'), c('asset class'), c('name'), c('symbol'), c('shares'), c('price'), c('amount'), c('fee'), c('tax'), c('currency')];
    return each(file, file.at, file.rows.length, (row) => {
      const type = title(row[kind]), id = t.s(row, symbol), currency = t.s(row, cur);
      if (!id) return skip;
      const isin = /^[A-Z]{2}[A-Z\d]{9}\d$/.test(id) ? id : '', base = { ticker: isin ? '' : id, isin, name: t.s(row, name), currency, date: t.d(row, date) };
      if (/derivative|warrant|option|knock/.test(title(row[asset]))) return problem(PROBLEM.options, id);
      const value = Math.abs(t.n(row, amount) ?? 0), held = t.n(row, tax) ?? 0;
      if (/^(?:buy|sell|savings plan execution)$/.test(type)) {
        const sell = type === 'sell';
        return { op: { ...base, type: sell ? 'sell' : 'buy', shares: Math.abs(t.n(row, shares) ?? 0), price: t.n(row, price), amount: { value, currency }, grossAmount: true, fees: list(fig(t.n(row, fee), currency), sell ? null : fig(held, currency)),
          ...(sell && held ? { doubt: 'La venta lleva un impuesto que no se apunta.' } : {}) } };
      }
      if (type === 'dividend' || type === 'distribution') {
        if (held > 0) return problem('La retención lleva el signo contrario.', id);
        return { op: { ...base, type: 'dividend', amount: fig(t.n(row, amount), currency), withheld: list(fig(held, currency)), ...whoseTax(isin, -held, value) } };
      }
      return problem(PROBLEM.corporate(t.s(row, kind)), id);
    });
  },
};
const TRADE_REPUBLIC_OLD: ImportFormat = {
  id: 'trade-republic-antiguo', name: 'Trade Republic', dates: 'auto',
  match: (t) => has(t, /^(?:fecha|date|datum)$/, /^(?:tipo|type|transactietype)$/, /^(?:valor|value|waarde)(?: \((?:neto|net|netto)\))?$/, /^(?:nota|note|opmerking)$/, 'isin', /^(?:acciones|shares|aantal)$/, /^(?:tasas|fees|kosten|comisiones)$/, /^(?:impuestos|taxes|belasting)$/),
  columns: { date: ['fecha', 'date', 'datum'], type: ['tipo', 'type', 'transactietype'], amount: [/^(?:valor|value|waarde)/], name: ['nota', 'note', 'opmerking'], isin: ['isin'], shares: ['acciones', 'shares', 'aantal'], fees: ['tasas', 'fees', 'kosten', 'comisiones'], withholdingForeign: ['impuestos', 'taxes', 'belasting'] },
  read(file) {
    const t = table(file, file.at), c = t.col, [date, kind, value, name, isin, shares, fee, tax] = [c('fecha', 'date', 'datum'), c('tipo', 'type', 'transactietype'), c(/^(?:valor|value|waarde)/), c('nota', 'note', 'opmerking'), c('isin'), c('acciones', 'shares', 'aantal'), c('tasas', 'fees', 'kosten', 'comisiones'), c('impuestos', 'taxes', 'belasting')];
    return each(file, file.at, file.rows.length, (row) => {
      const type = title(row[kind]), id = t.s(row, isin);
      if (!id) return skip;
      const buy = /^(?:compra|buy|aankoop)$/.test(type), sell = /^(?:venta|sell|verkoop)$/.test(type), base = { ticker: '', isin: id, name: t.s(row, name), currency: 'EUR', date: t.d(row, date) };
      const paid = t.n(row, value) ?? 0, held = Math.abs(t.n(row, tax) ?? 0), fees = list(fig(t.n(row, fee), 'EUR'), sell ? null : fig(held, 'EUR'));
      if (buy || sell) return { op: { ...base, type: buy ? 'buy' : 'sell', shares: Math.abs(t.n(row, shares) ?? 0), price: null, amount: { value: Math.abs(paid), currency: 'EUR' }, fees, ...(buy ? paid > 0 : paid < 0) ? { doubt: `El importe no tiene el signo de una ${buy ? 'compra' : 'venta'}.` } : sell && held ? { doubt: 'La venta lleva un impuesto que no se apunta.' } : {} } };
      if (/^dividendo?$/.test(type)) return { op: { ...base, type: 'dividend', amount: { value: paid, currency: 'EUR' }, net: true, withheld: list(fig(held, 'EUR')), ...whoseTax(id, held, Math.abs(paid) + held) } };
      return problem(PROBLEM.corporate(t.s(row, kind)), id);
    });
  },
};

// ——— Brókeres de Estados Unidos ———
const SCHWAB: ImportFormat = {
  id: 'schwab', name: 'Charles Schwab', dates: 'mdy', decimals: 'dot',
  match: (t) => has(t, 'date', 'action', 'symbol', 'description', 'quantity', 'price', 'fees & comm', 'amount'),
  columns: { ticker: ['symbol'], name: ['description'], date: ['date'], type: ['action'], shares: ['quantity'], price: ['price'], amount: ['amount'], fees: ['fees & comm'] },
  read(file) {
    const t = table(file, file.at), c = t.col, [date, action, symbol, name, shares, price, fee, amount] = [c('date'), c('action'), c('symbol'), c('description'), c('quantity'), c('price'), c('fees & comm'), c('amount')];
    return joinTaxes(each(file, file.at, file.rows.length, (row) => {
      const type = title(row[action]), ticker = t.s(row, symbol);
      if (!type) return null;
      const buy = type === 'buy' || type === 'reinvest shares', income = /\bdiv(?:idend)?\b|cap gain/.test(type) && !/stock div/.test(type), tax = /^(?:nra tax adj|foreign tax paid|nra withholding)/.test(type);
      if (/ to (?:open|close)$|^(?:expired|assigned|exchange or exercise)/.test(type) || OPTION_CODE.test(ticker)) return problem(PROBLEM.options, ticker);
      if (/^(?:sell short|buy to cover)/.test(type)) return problem(PROBLEM.short, ticker);
      if (!buy && type !== 'sell' && !income && !tax) return !ticker || /fee|interest/.test(type) ? { ...skip, label: ticker } : problem(PROBLEM.corporate(t.s(row, action)), ticker);
      if (!ticker) return tax ? problem('Retención sin su dividendo en el archivo.') : problem('Falta identificar el valor.');
      // «04/16/2025 as of 04/14/2025»: vale la segunda.
      const day = importDate(date < 0 || row[date] instanceof Date ? row[date] : t.s(row, date).replace(/^.* as of /, ''), file.dates), paid = t.n(row, amount);
      const base = { ticker, isin: '', name: t.s(row, name), currency: 'USD', date: day };
      if (tax) return { label: ticker, tax: { id: ticker, date: day, figure: { value: paid ?? 0, currency: 'USD' } } };
      if (income) return { op: { ...base, type: 'dividend', amount: fig(paid, 'USD') } };
      return { op: { ...base, type: buy ? 'buy' : 'sell', shares: Math.abs(t.n(row, shares) ?? 0), price: t.n(row, price), amount: list(fig(paid, 'USD'))[0], fees: list(fig(t.n(row, fee), 'USD')), ...(paid != null && (buy ? paid > 0 : paid < 0) ? { doubt: `El importe no tiene el signo de una ${buy ? 'compra' : 'venta'}.` } : {}) } };
    }));
  },
};
const FIDELITY: ImportFormat = {
  id: 'fidelity', name: 'Fidelity', dates: 'mdy', decimals: 'dot',
  match: (t) => has(t, 'run date', 'action', 'symbol', 'quantity', /^price/, /^commission/, /^fees/, /^amount/),
  columns: { ticker: ['symbol'], name: ['description'], date: ['run date'], type: ['action'], shares: ['quantity'], price: [/^price/], amount: [/^amount/], fees: [/^commission/] },
  read(file) {
    const t = table(file, file.at), c = t.col, [date, action, symbol, name, shares, price, commission, fee, amount, foreign, cur] = [c('run date'), c('action'), c('symbol'), c('description', 'security description'), c('quantity'), c(/^price/), c(/^commission/), c(/^fees/), c(/^amount/), c('exchange currency'), c('currency')];
    return joinTaxes(each(file, file.at, file.rows.length, (row) => {
      const says = title(row[action]), ticker = t.s(row, symbol);
      if (!says) return null;
      const buy = /^(?:you bought|reinvestment)\b/.test(says), sell = /^you sold\b/.test(says), income = /^(?:dividend received|(?:long|short)(?: |-)term cap gain|return of capital)/.test(says), tax = /^(?:foreign tax paid|non(?: |-)resident tax)/.test(says);
      if (OPTION_CODE.test(ticker) || /\b(?:opening|closing) transaction\b|^(?:expired|assigned)/.test(says)) return problem(PROBLEM.options, ticker);
      if (/\bshort sale\b/.test(says)) return problem(PROBLEM.short, ticker);
      if (!buy && !sell && !income && !tax) return !ticker || /^(?:interest|fee|transfer|redemption from core|purchase into core)/.test(says) ? { ...skip, label: ticker } : problem(PROBLEM.corporate(t.s(row, action).slice(0, 60)), ticker);
      if (!ticker) return problem('Falta identificar el valor.');
      if (foreign >= 0 && t.s(row, foreign) && t.s(row, foreign) !== 'USD') return problem(`El precio está en ${t.s(row, foreign)}.`, ticker);
      const currency = t.s(row, cur) || 'USD', day = t.d(row, date), paid = t.n(row, amount), base = { ticker, isin: '', name: t.s(row, name), currency, date: day };
      if (tax) return { label: ticker, tax: { id: ticker, date: day, figure: { value: paid ?? 0, currency } } };
      if (income) return { op: { ...base, type: 'dividend', amount: fig(paid, currency), ...(says.startsWith('return') ? { doubt: capital } : {}) } };
      return { op: { ...base, type: buy ? 'buy' : 'sell', shares: Math.abs(t.n(row, shares) ?? 0), price: t.n(row, price), amount: list(fig(paid, currency))[0], fees: list(fig(t.n(row, commission), currency), fig(t.n(row, fee), currency)) } };
    }));
  },
};

// ——— XTB ———
/** La divisa en la que cotiza cada bolsa. Londres no está: tiene valores en libras, peniques, dólares y euros. */
const XTB_MARKET: Record<string, string> = { US: 'USD', DE: 'EUR', ES: 'EUR', FR: 'EUR', IT: 'EUR', NL: 'EUR', BE: 'EUR', PT: 'EUR', FI: 'EUR', IE: 'EUR', PL: 'PLN', CH: 'CHF', SE: 'SEK', NO: 'NOK', DK: 'DKK', CZ: 'CZK' };
const xtbMarket = (ticker: string) => ticker.match(/\.([A-Z]{2})(?:_\d+)?$/)?.[1] ?? '';
/** La divisa de la cuenta: la de las operaciones que cuadran sin ningún cambio. Vacía si no lo dice ninguna o se contradicen. */
function xtbAccount(trades: { ticker: string; total: number; paid: number }[]): string {
  const found = new Set(trades.flatMap(({ ticker, total, paid }) => { const currency = XTB_MARKET[xtbMarket(ticker)]; return currency && paid > 1 && Math.abs(total - paid) <= 0.02 + paid * 0.0005 ? [currency] : []; }));
  return found.size === 1 ? [...found][0]! : '';
}
const NO_ACCOUNT = 'El archivo no dice la divisa de la cuenta.';
const XTB_CASH_TRADE = /^(OPEN|CLOSE) (BUY|SELL) (?:[A-Z\d.]*[A-Z][A-Z\d.]*(?:_\d+)? )?([\d.]+)(?:\/[\d.]+)? @ ([\d.]+)/;
/** Costes de una compra o una venta en su propia fila («Tax IFTT», «SEC fee», «Commission»); la retención de un cobro no lo es. */
const XTB_COST = /^(?!.*(?:withholding|retencion|interest|interes|dividend|swap))(?=.*(?:\bcomm?iss?ions?\b|\bfees?\b|\btax\b|\bi?ftt\b|\bstamp duty\b|\bimpuesto\b))/;
const XTB_CASH: ImportFormat = {
  id: 'xtb', name: 'XTB, operaciones de efectivo', dates: 'dmy',
  match: (t) => has(t, 'id', /^(?:type|tipo)$/, /^(?:time|hora|tiempo|fecha)$/, /^(?:symbol|simbolo|ticker)$/, /^(?:comment|comentario)$/, /^(?:amount|importe|cantidad)$/) && t.length <= 10,
  columns: { ticker: ['symbol', 'simbolo', 'ticker'], name: ['instrument'], date: ['time', 'hora', 'tiempo', 'fecha'], type: ['type', 'tipo'], amount: ['amount', 'importe', 'cantidad'] },
  read(file) {
    const t = table(file, file.at), c = t.col, [kind, time, symbol, named, comment, amount] = [c('type', 'tipo'), c('time', 'hora', 'tiempo', 'fecha'), c('symbol', 'simbolo', 'ticker'), c('instrument'), c('comment', 'comentario'), c('amount', 'importe', 'cantidad')];
    const account = xtbAccount(file.rows.slice(file.at + 1).flatMap((row) => {
      const m = t.s(row, comment).match(XTB_CASH_TRADE);
      try { return m ? [{ ticker: t.s(row, symbol), total: +m[3]! * +m[4]!, paid: Math.abs(t.n(row, amount) ?? 0) }] : []; } catch { return []; }
    }));
    // La tasa o la comisión de una operación va en otra fila: es suya si la nombra, o si es la única de ese valor ese día o a esa hora.
    const id = c('id'), costs = new Map<number, Figure[]>(), joined = new Set<number>(), trades = new Map<string, { row: Cell[]; index: number; day: string; side: string }[]>();
    file.rows.forEach((row, index) => {
      const m = index > file.at && t.s(row, comment).match(XTB_CASH_TRADE);
      if (!m || m[2] !== 'BUY') return;
      try { trades.set(t.s(row, symbol), [...trades.get(t.s(row, symbol)) ?? [], { row, index, day: t.d(row, time), side: m[1]! }]); } catch { /* Se avisa en su fila. */ }
    });
    file.rows.forEach((row, index) => {
      const type = title(row[kind]);
      if (index <= file.at || !XTB_COST.test(type)) return;
      try {
        const says = t.s(row, comment), paid = t.n(row, amount) ?? 0, side = /\bsec\b/.test(type) ? 'CLOSE' : /tax|ftt|stamp|impuesto/.test(type) ? 'OPEN' : '';
        // «Sec Fee adj CVNA.US 20230718»: la del día que dice.
        const day = says.match(/\b(20\d{2})(\d{2})(\d{2})\b/)?.slice(1).join('-') ?? t.d(row, time);
        const all = (trades.get(t.s(row, symbol)) ?? []).filter((o) => o.day === day && (!side || o.side === side));
        const numbers: string[] = says.match(/\d+/g) ?? [];
        const own = [all.filter((o) => numbers.includes(t.s(o.row, id))), all, all.filter((o) => t.s(o.row, time) === t.s(row, time))].find((found) => found.length === 1)?.[0];
        if (!own || paid >= 0) return;
        costs.set(own.index, [...costs.get(own.index) ?? [], ...list(fig(paid, account || 'EUR'))]);
        joined.add(index);
      } catch { /* La fecha o el número ilegibles se avisan en su fila. */ }
    });
    return joinTaxes(each(file, file.at, file.rows.length, (row, index) => {
      const ticker = t.s(row, symbol), says = t.s(row, comment), type = title(row[kind]), m = says.match(XTB_CASH_TRADE), market = xtbMarket(ticker);
      if (joined.has(index)) return { ...skip, label: ticker };
      if (!ticker || /^(?:swap|rollover)|cfd|free.funds/.test(type) || (!market && !m)) return { ...skip, label: ticker };
      if (!market) return problem(PROBLEM.options, ticker);
      const paid = t.n(row, amount) ?? 0, date = t.d(row, time), money = { value: paid, currency: account || 'EUR' }, doubt = account ? {} : { doubt: NO_ACCOUNT };
      if (m) {
        if (m[2] === 'SELL') return problem(PROBLEM.short, ticker);
        const shares = +m[3]!, price = +m[4]!, sell = m[1] === 'CLOSE', plain = Math.abs(shares * price - Math.abs(paid)) <= 0.02 + Math.abs(paid) * 0.0005;
        if (sell ? paid < 0 : paid > 0) return problem(`El importe no tiene el signo de una ${sell ? 'venta' : 'compra'}.`, ticker);
        return { op: { ticker, isin: '', name: t.s(row, named), type: sell ? 'sell' : 'buy', date, currency: XTB_MARKET[market] ?? (plain ? account : ''), shares, price, amount: { ...money, value: Math.abs(paid) }, ...(costs.has(index) ? { grossAmount: true, fees: costs.get(index) } : {}), ...doubt } };
      }
      const says2 = `${type} ${says}`;
      if (/withholding tax|\bwht\b|retencion/i.test(says2)) return { label: ticker, tax: { id: ticker, date, figure: money } };
      if (/^divid/i.test(type)) return { op: { ticker, isin: '', name: t.s(row, named), type: 'dividend', date, currency: XTB_MARKET[market] ?? '', amount: money, spain: market === 'ES', ...doubt } };
      if (XTB_COST.test(type)) return problem(`No se sabe de qué operación es «${t.s(row, kind)}»: súmalo a su comisión.`, ticker);
      return problem(PROBLEM.corporate(t.s(row, kind)), ticker);
    }));
  },
};
const XTB_CLOSED: ImportFormat = {
  id: 'xtb-cerradas', name: 'XTB, posiciones cerradas', dates: 'dmy',
  match: (t) => has(t, /^(?:position|posicion)$/, /^(?:symbol|simbolo)$/, /^(?:type|tipo)$/, /^(?:volume|volumen)$/, /^(?:open time|hora de apertura)$/, /^(?:open price|precio de apertura)$/, /^(?:close time|hora de cierre)$/, /^(?:close price|precio de cierre)$/),
  columns: { ticker: ['symbol', 'simbolo'], shares: ['volume', 'volumen'], date: ['open time', 'hora de apertura'], price: ['open price', 'precio de apertura'], fees: ['commission', 'comision'] },
  read(file) {
    const t = table(file, file.at), c = t.col, [symbol, kind, volume, opened, openPrice, closed, closePrice, bought, sold, margin, commission, swap] = [c('symbol', 'simbolo'), c('type', 'tipo'), c('volume', 'volumen'), c('open time', 'hora de apertura'), c('open price', 'precio de apertura'), c('close time', 'hora de cierre'), c('close price', 'precio de cierre'), c('purchase value', 'valor de compra'), c('sale value', 'valor de venta'), c('margin', 'margen'), c('commission', 'comision'), c('swap')];
    const account = xtbAccount(file.rows.slice(file.at + 1).flatMap((row) => { try { return [{ ticker: t.s(row, symbol), total: (t.n(row, volume) ?? 0) * (t.n(row, openPrice) ?? 0), paid: Math.abs(t.n(row, bought) ?? 0) }]; } catch { return []; } }));
    return each(file, file.at, file.rows.length, (row) => {
      const ticker = t.s(row, symbol), type = title(row[kind]), market = xtbMarket(ticker);
      if (!type) return null;
      const paid = Math.abs(t.n(row, bought) ?? 0), held = t.n(row, margin) ?? 0;
      if (!market || (t.n(row, swap) ?? 0) !== 0 || (paid && held && held < paid * 0.98)) return problem(PROBLEM.options, ticker);
      if (type !== 'buy') return problem(PROBLEM.short, ticker);
      const shares = t.n(row, volume), fee = t.n(row, commission), got = t.n(row, sold), currency = XTB_MARKET[market] ?? '';
      const base = { ticker, isin: '', name: '', currency, shares }, value = (v: number | null) => v && account ? { value: Math.abs(v), currency: account } : null;
      // La comisión es la de la posición entera: va con la venta, que es cuando la cobran.
      return [{ op: { ...base, type: 'buy', date: t.d(row, opened), price: t.n(row, openPrice), amount: value(paid) } },
        { op: { ...base, type: 'sell', date: t.d(row, closed), price: t.n(row, closePrice), amount: value(got), grossAmount: true, fees: list(fig(fee, account || 'EUR')), ...(fee && !account ? { doubt: NO_ACCOUNT } : {}) } }];
    });
  },
};

// ——— eToro ———
const ETORO_UNITS = /^units(?: \/ contracts)?$/;
const ETORO_CLOSED: Title[] = ['action', ETORO_UNITS, 'open date', 'close date', 'open rate', 'close rate'];
const ETORO_ACTIVITY: Title[] = ['date', 'type', 'details', 'amount', ETORO_UNITS, 'realized equity change'];
const ETORO_DIVIDENDS: Title[] = [/^date of payment/, 'instrument name', /^net dividend received/];
const ETORO: ImportFormat = {
  id: 'etoro', name: 'eToro', dates: 'dmy',
  match: (t) => has(t, ...ETORO_CLOSED) || has(t, ...ETORO_ACTIVITY) || has(t, ...ETORO_DIVIDENDS),
  columns: { name: ['action', 'details', 'instrument name'], isin: ['isin'], date: ['open date', 'date', /^date of payment/], shares: [ETORO_UNITS], price: ['open rate'], amount: ['amount', /^net dividend received/] },
  read(file) {
    const starts = file.rows.flatMap((row, i) => { const t = i < file.at ? [] : row.map(title); return t.length && ETORO.match(t) ? [i] : []; }), out: Draft[] = [];
    starts.forEach((at, k) => {
      const t = table(file, at), c = t.col, to = starts[k + 1] ?? file.rows.length;
      if (has(t.titles, ...ETORO_CLOSED)) {
        const [action, amount, units, open, close, openRate, closeRate, profit, kind, leverage, isin] = [c('action'), c('amount'), c(ETORO_UNITS), c('open date'), c('close date'), c('open rate'), c('close rate'), c(/^profit/), c('type'), c('leverage'), c('isin')];
        out.push(...each(file, at, to, (row) => {
          const says = t.s(row, action), name = says.replace(/^(?:buy|sell) /i, ''), id = t.s(row, isin), label = id || name;
          if (!t.s(row, units)) return null;
          if (/cfd/.test(title(row[kind])) || (t.n(row, leverage) ?? 1) !== 1) return problem(PROBLEM.options, label);
          if (!/^buy /i.test(says)) return problem(PROBLEM.short, label);
          const shares = t.n(row, units) ?? 0, paid = t.n(row, amount) ?? 0, gain = t.n(row, profit), start = t.n(row, openRate) ?? 0, end = t.n(row, closeRate) ?? 0;
          // La cuenta va en dólares y los precios, en la divisa de su bolsa: si no cuadran, no se sabe cuál es.
          const dollars = Math.abs(shares * start - paid) <= paid * 0.01 + 0.02 && (gain == null || Math.abs(shares * end - paid - gain) <= paid * 0.02 + 0.02);
          const base = { ticker: '', isin: id, name, currency: 'USD', shares, ...(dollars ? {} : { doubt: 'El precio no cuadra con el importe en dólares: puede ir en otra divisa.' }) };
          return [{ op: { ...base, type: 'buy', date: t.d(row, open), price: dollars ? start : paid / shares, amount: { value: paid, currency: 'USD' } } },
            { op: { ...base, type: 'sell', date: t.d(row, close), price: dollars || gain == null ? end : (paid + gain) / shares, amount: gain == null ? null : { value: paid + gain, currency: 'USD' } } }];
        }));
      } else if (has(t.titles, ...ETORO_DIVIDENDS)) {
        const [date, name, net, held, isin, kind] = [c(/^date of payment/), c('instrument name'), c(/^net dividend received/), c(/^withholding tax amount/), c('isin'), c('type')];
        out.push(...each(file, at, to, (row) => {
          const id = t.s(row, isin), label = id || t.s(row, name);
          if (!t.s(row, net)) return null;
          if (/cfd/.test(title(row[kind]))) return problem(PROBLEM.options, label);
          return { op: { ticker: '', isin: id, name: t.s(row, name), type: 'dividend', date: t.d(row, date), currency: 'USD', amount: fig(t.n(row, net), 'USD'), net: true, withheld: list(fig(t.n(row, held), 'USD')), ...(held < 0 ? { doubt: NET } : {}) } };
        }));
      } else {
        const [date, kind, details, amount, units, asset, position] = [c('date'), c('type'), c('details'), c('amount'), c(ETORO_UNITS), c('asset type'), c('position id')];
        // La comisión de abrir o cerrar va en otra fila, con el número de su posición y su hora.
        const minute = (row: Cell[]) => { const v = row[date]; return v instanceof Date ? v.getTime() / 60_000 : Date.parse(`${t.d(row, date)}T${t.s(row, date).match(/\d{1,2}:\d{2}(?::\d{2})?/)?.[0].padStart(5, '0') ?? '00:00'}Z`) / 60_000; };
        const sideOf = (row: Cell[]) => { const type = title(row[kind]); return type === 'open position' ? 'on open' : type === 'position closed' ? 'on close' : type === 'commission' ? title(row[details]) : ''; };
        // La divisa de la cuenta solo se ve en los ingresos: «EUR» o «200.00 EUR …» por ese mismo importe. Si es otro, se cambió a dólares.
        const foreign = file.rows.slice(at + 1, to).some((row) => {
          const m = title(row[kind]) === 'deposit' && t.s(row, details).match(/^(?:([\d.,]+)\s*)?([A-Z]{3})\b/);
          return m && m[2] !== 'USD' && (!m[1] || m[1].replace(/\D/g, '') === t.s(row, amount).replace(/\D/g, ''));
        });
        const costs = new Map<number, Figure[]>(), joined = new Set<number>(), trades = new Map<string, number[]>(), charges: number[] = [], splits = new Set<string>();
        const keyOf = (row: Cell[]) => `${t.s(row, position)}|${sideOf(row)}`;
        for (let i = at + 1; i < to; i++) {
          const row = file.rows[i]!, side = sideOf(row);
          if (!side || !t.s(row, position)) continue;
          if (title(row[kind]) === 'commission') charges.push(i); else trades.set(keyOf(row), [...trades.get(keyOf(row)) ?? [], i]);
        }
        for (const i of charges) {
          const row = file.rows[i]!;
          try {
            const when = minute(row), near = (trades.get(keyOf(row)) ?? []).flatMap((index) => {
              try { return [{ index, apart: Math.abs(minute(file.rows[index]!) - when) }]; } catch { return []; }
            }).sort((a, b) => a.apart - b.apart)[0];
            if (!near || near.apart > 60) continue;
            costs.set(near.index, [...costs.get(near.index) ?? [], ...list(fig(t.n(row, amount), 'USD'))]);
            joined.add(i);
          } catch { /* La fecha o el número ilegibles se avisan en su fila. */ }
        }
        out.push(...each(file, at, to, (row, index) => {
          const type = title(row[kind]), m = t.s(row, details).match(/^(.+)\/([A-Z]{3})$/i), what = title(row[asset < 0 ? row.length : asset]);
          if (type === 'commission' && !joined.has(index)) return problem('Comisión sin su operación en el archivo.');
          if (type.startsWith('corp action')) {
            // «NVDA/USD 10:1», una vez por cada posición abierta.
            const [, code = '', cur = '', to, from] = t.s(row, details).match(/^(.+?)\/([A-Z]{3})(?: (\d+(?:\.\d+)?):(\d+(?:\.\d+)?))?$/i) ?? [], ticker = code.toUpperCase(), day = t.d(row, date), key = `${ticker} ${day} ${to}:${from}`;
            if (!/split/.test(type) || !+to! || !+from! || what === 'cfd') return problem(what === 'cfd' ? PROBLEM.options : PROBLEM.corporate(t.s(row, kind)), ticker || t.s(row, details));
            if (splits.has(key)) return { ...skip, label: ticker };
            splits.add(key);
            return { op: { type: 'split', date: day, ticker, isin: '', name: '', currency: cur.toUpperCase(), splitRatio: +to! / +from! } };
          }
          if (!m) return skip;
          const ticker = m[1]!.toUpperCase(), quoted = m[2]!.toUpperCase();
          if (what === 'cfd') return problem(PROBLEM.options, ticker);
          const paid = Math.abs(t.n(row, amount) ?? 0), base = { ticker, isin: '', name: '', date: t.d(row, date), currency: quoted };
          const doubt = asset < 0 ? { doubt: 'El archivo no dice si es un CFD.' } : foreign ? { doubt: 'La cuenta puede no ir en dólares: revisa el importe.' } : {};
          if (type === 'dividend') return { op: { ...base, type: 'dividend', amount: fig(t.n(row, amount), 'USD'), doubt: NET } };
          const sell = type === 'position closed';
          if (!sell && type !== 'open position') return problem(PROBLEM.corporate(t.s(row, kind)), ticker);
          // Sin precio en el archivo: sale del importe, que va en dólares.
          const shares = t.n(row, units) ?? 0;
          return { op: { ...base, type: sell ? 'sell' : 'buy', shares, price: quoted === 'USD' && shares ? paid / shares : null, amount: { value: paid, currency: 'USD' }, grossAmount: true, fees: costs.get(index) ?? [], ...doubt } };
        }));
      }
    });
    return out;
  },
};
const NET = 'El cobro viene neto y sin decir su retención.';

// ——— Revolut ———
const REVOLUT: ImportFormat = {
  id: 'revolut', name: 'Revolut, inversión', dates: 'auto', decimals: 'dot',
  match: (t) => has(t, 'date', 'ticker', 'type', 'quantity', 'price per share', 'total amount', 'currency', 'fx rate'),
  columns: { ticker: ['ticker'], date: ['date'], type: ['type'], shares: ['quantity'], price: ['price per share'], amount: ['total amount'], currency: ['currency'], fxRate: ['fx rate'] },
  read(file) {
    const t = table(file, file.at), c = t.col, [date, symbol, kind, shares, price, total, cur, fx] = [c('date'), c('ticker'), c('type'), c('quantity'), c('price per share'), c('total amount'), c('currency'), c('fx rate')];
    return joinTaxes(each(file, file.at, file.rows.length, (row) => {
      const type = title(row[kind]), ticker = t.s(row, symbol), currency = t.s(row, cur);
      // El paso de una entidad de Revolut a otra no mueve la cartera.
      if (!ticker || /^transfer from revolut|^custody fee/.test(type)) return { ...skip, label: ticker };
      const trade = type.match(/^(buy|sell)(?: (?:market|limit|stop|stop limit))?$/)?.[1] as 'buy' | 'sell' | undefined, day = t.d(row, date), paid = t.n(row, total);
      const base = { ticker, isin: '', name: '', date: day, currency, fx: currency === 'EUR' ? null : t.n(row, fx), checkFx: true };
      if (trade) return { op: { ...base, type: trade, shares: t.n(row, shares), price: t.n(row, price), amount: list(fig(paid, currency))[0] } };
      if (type.startsWith('dividend tax')) return { label: ticker, tax: { id: ticker, date: day, figure: { value: paid ?? 0, currency } } };
      if (type === 'dividend') return { op: { ...base, type: 'dividend', amount: fig(paid, currency), doubt: MAYBE_NET } };
      return problem(PROBLEM.corporate(t.s(row, kind)), ticker);
    }));
  },
};
const REVOLUT_CRYPTO: ImportFormat = {
  id: 'revolut-cripto', name: 'Revolut, cripto', dates: 'auto', decimals: 'dot',
  match: (t) => t.length <= 8 && has(t, 'symbol', 'type', 'quantity', 'price', 'value', 'fees', 'date'),
  columns: { ticker: ['symbol'], date: ['date'], type: ['type'], shares: ['quantity'], price: ['price'], amount: ['value'], fees: ['fees'] },
  read(file) {
    const t = table(file, file.at), c = t.col, [symbol, kind, shares, price, value, fee, date] = [c('symbol'), c('type'), c('quantity'), c('price'), c('value'), c('fees'), c('date')];
    const SIGN: Record<string, string> = { '€': 'EUR', $: 'USD', '£': 'GBP' };
    const code = (s: string) => s.match(/[A-Z]{3}/)?.[0] ?? SIGN[s.match(/[€$£]/)?.[0] ?? ''] ?? '';
    const money = (row: Cell[], i: number) => { const s = t.s(row, i); return s ? fig(importNumber(s.replace(/[A-Z]{3}/g, ''), 'dot'), code(s)) : null; };
    return each(file, file.at, file.rows.length, (row) => {
      const type = title(row[kind]), ticker = t.s(row, symbol);
      if (!type || /^(?:un)?stake$/.test(type)) return { ...skip, label: ticker };
      if (type !== 'buy' && type !== 'sell') return problem(type === 'staking reward' || type === 'learn reward' ? 'Recompensa sin importe: apúntala a mano.' : PROBLEM.corporate(t.s(row, kind)), ticker);
      const amount = money(row, value), each = money(row, price);
      if (!amount?.currency || each?.currency !== amount.currency) return problem('El importe no dice su divisa.', ticker);
      return { op: { ticker, isin: '', name: '', type, date: t.d(row, date), currency: amount.currency, shares: t.n(row, shares), price: each.value, amount, grossAmount: true, convert: true, fees: list(money(row, fee)) } };
    });
  },
};

// ——— MyInvestor ———
const MYINVESTOR: ImportFormat = {
  id: 'myinvestor', name: 'MyInvestor, órdenes', dates: 'dmy', decimals: 'comma', asksType: true,
  match: (t) => has(t, 'fecha de la orden', 'isin', 'importe estimado', 'nº de participaciones', 'estado'),
  columns: { date: ['fecha de la orden'], isin: ['isin'], amount: ['importe estimado'], shares: ['nº de participaciones'] },
  read(file) {
    const t = table(file, file.at), c = t.col, [date, isin, amount, shares, state] = [c('fecha de la orden'), c('isin'), c('importe estimado'), c('nº de participaciones'), c('estado')];
    return each(file, file.at, file.rows.length, (row) => {
      const id = t.s(row, isin), said = t.s(row, amount), currency = said.match(/[A-Z]{3}$|€$/)?.[0] ?? '';
      if (title(row[state]) !== 'finalizada') return { ...skip, label: id };
      const type = file.options.defaultType, paid = file.number([said], 0), n = t.n(row, shares);
      if (type !== 'buy' && type !== 'sell') return problem('Indica si son compras o ventas.', id);
      if (!paid || paid < 0 || !n || n < 0) return problem('Falta la cantidad o el importe.', id);
      if (!currency) return problem('El importe no dice su divisa.', id);
      return { op: { type, date: t.d(row, date), ticker: '', isin: id, name: '', currency: importCurrency(currency).currency, shares: n, price: null, amount: { value: paid, currency: importCurrency(currency).currency } } };
    });
  },
};

export const IMPORT_FORMATS: readonly ImportFormat[] = [
  DEGIRO_TRADES, DEGIRO_ACCOUNT, IBKR_ACTIVITY, IBKR_FLEX, IBKR_FLEX_CASH, IBKR_HISTORY, TRADING_212, TRADE_REPUBLIC, TRADE_REPUBLIC_OLD, SCHWAB, FIDELITY, XTB_CASH, XTB_CLOSED, ETORO, REVOLUT, REVOLUT_CRYPTO, MYINVESTOR,
];

/** El formato del archivo y la fila de sus títulos. Los extractos de IBKR los llevan muy abajo, tras otras secciones. */
export function detectImportFormat(rows: Cell[][]): { format: ImportFormat; headerIndex: number } | null {
  let dividends = -1;
  for (let i = 0; i < rows.length; i++) {
    const row = rows[i]!;
    if (i >= 50 && title(row[1]) !== 'header') continue;
    if (row.length < 5) continue;
    const titles = row.map(title), format = IMPORT_FORMATS.find((f) => f.match(titles));
    if (!format) continue;
    if (format !== IBKR_ACTIVITY || ibkrTitle(titles[0]!, '') === 'trades') return { format, headerIndex: i };
    if (dividends < 0) dividends = i;
  }
  return dividends < 0 ? null : { format: IBKR_ACTIVITY, headerIndex: dividends };
}

/** Las columnas que usa el formato, para verlas y partir de ellas al cambiarlas a mano. */
export function formatColumns(format: ImportFormat, header: Cell[]): ColumnMap {
  const titles = header.map(title), used = new Set<number>();
  return Object.fromEntries((Object.entries(format.columns) as [string, Title[]][]).flatMap(([field, names]) => {
    const i = findTitle(titles, names);
    if (i < 0 || used.has(i)) return [];
    used.add(i);
    return [[field, i]];
  }));
}

export function readImportFormat(format: ImportFormat, rows: Cell[][], headerIndex: number, options: ImportOptions): FormatRow[] {
  const found = format.read({ rows, at: headerIndex, options, dates: options.dateFormat === 'auto' ? format.dates : options.dateFormat, number: numberReader(rows.slice(headerIndex + 1), options, format.decimals) });
  const cut = cutLastRow(rows, headerIndex);
  for (let i = found.length - 1; i >= 0 && found[i]!.line === cut; i--) if (found[i]!.op) found[i]!.op!.doubt ??= CUT_ROW;
  return found;
}

const CANONICAL = importOptionsSchema.parse({ columns: { ticker: 0, isin: 1, name: 2, currency: 3, date: 4 }, defaultType: 'buy' });
const canonical = (o: FormatOp): Cell[] => [o.ticker, o.isin, o.name, o.currency, o.date];
const keyOf = (o: FormatOp) => importInstrumentKey(canonical(o), CANONICAL.columns);
/** Los cambios de ISIN del archivo. */
export const formatChanges = (rows: readonly FormatRow[]): IsinChange[] => changesOf(rows.flatMap((r) => r.op ?? []));

/** Los valores del archivo, con las mismas reglas de identidad que el camino general. */
export function formatInstruments(rows: FormatRow[], existing: Instrument[]): ImportInstrument[] {
  const ops = rows.flatMap((r) => r.op ? [r.op] : []);
  const isTrade = (o: FormatOp) => o.type === 'buy' || o.type === 'sell';
  const traded = new Map<string, string>(), paid = new Map<string, string>(), known = new Map<string, string | undefined>(), stored = new Map<string, string>();
  const table = ops.map((o) => {
    const key = keyOf(o), map = isTrade(o) ? traded : paid;
    if (o.currency && !map.has(key)) map.set(key, o.currency);
    if (!known.has(key)) {
      const held = existing.find((i) => i.ticker === key) ?? existing.find((i) => !!o.isin && i.isin?.toUpperCase() === o.isin);
      known.set(key, held?.currency);
      // El mismo ISIN comprado en otra divisa sigue en la guardada: sus precios se convierten al leerlos.
      if (held && o.isin && held.isin?.toUpperCase() === o.isin) stored.set(key, held.currency);
    }
    return canonical(o);
  });
  // Manda la divisa de sus compras y ventas; la de un cobro, solo si no hay otra ni el valor está en la cartera.
  ops.forEach((o, i) => {
    const key = keyOf(o);
    if (o.convert) table[i]![3] = known.get(key) ?? 'EUR';
    else if (stored.has(key)) table[i]![3] = stored.get(key);
    else if (!isTrade(o) || !o.currency) table[i]![3] = traded.get(key) ?? known.get(key) ?? paid.get(key) ?? '';
  });
  return discoverImportInstruments(table, CANONICAL, existing).map((i) => i.file ? { ...i, file: { ...i.file, currency: importCurrency(traded.get(i.key) ?? paid.get(i.key)).currency } } : i).map((i) => traded.has(i.key) || known.get(i.key) || paid.has(i.key) ? i : { ...i, problem: i.problem ?? NO_CURRENCY });
}

/** La vista previa de un formato conocido: cada cifra se pasa a su divisa con el cambio del archivo o el de su día. */
export function previewFormat(rows: FormatRow[], instruments: ImportInstrument[], accepted?: ReadonlySet<number>, dayFx?: DayFx, broker = ''): ImportPreviewRow[] {
  const byKey = new Map(instruments.map((i) => [i.key, i])), valid = new Set(instruments.filter((i) => instrumentInputSchema.safeParse(i).success)), latest = new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);
  return rows.map((r): ImportPreviewRow => {
    const result: ImportPreviewRow = { line: r.line, key: r.key, header: r.header, label: r.label, errors: [] };
    if (r.skipped || (!r.op && !r.problem)) return { ...result, skipped: true };
    if (!r.op) return { ...result, errors: [r.problem!] };
    const key = keyOf(r.op), instrument = byKey.get(key), errors = result.errors, { change, mate } = r.op;
    let o = r.op;
    result.label = key;
    if (change && instrument && byKey.get(mate!.key)?.ticker === instrument.ticker) {
      if (change.ratio === 1) return { ...result, skipped: true, why: ISIN_CHANGED };
      if (o.type === 'sell') return { ...result, errors: [`Va con el split de la fila ${mate!.line}.`] };
      o = { ...o, type: 'split', splitRatio: change.ratio, shares: null, price: null, amount: null, fees: [], fx: null, doubt: splitOfChange(change) };
    }
    const doubts = o.doubt ? [o.doubt] : [];
    if (!instrument) return { ...result, errors: ['Falta identificar el valor.'] };
    if (!valid.has(instrument)) errors.push('Revisa el identificador (máximo 32 caracteres), el ISIN y la divisa del valor.');
    if (instrument.problem) errors.push(instrument.problem);
    if (o.date > latest) doubts.push('La fecha es futura.');
    /** `unit`: 100 si el valor se guarda en peniques. */
    const { currency: own, per: unit } = importCurrency(instrument.currency), quoted = o.currency ? importCurrency(o.currency) : { currency: own, per: 1 };
    const missing = new Map<string, { currency: string; date: string }>();
    const day = (currency: string) => {
      if (currency === 'EUR') return 1;
      const rate = o.date > latest ? undefined : dayFx?.(currency, o.date);
      if (!rate) missing.set(currency, { currency, date: o.date });
      return rate ? Math.round(rate * 10000) / 10000 : null;
    };
    const written = o.fx && o.fx > 0 ? (quoted.per > 1 && o.fx >= MINOR_RATE_FROM ? o.fx / quoted.per : o.fx) : null;
    const trade = o.type === 'buy' || o.type === 'sell', side = o.type === 'buy' ? 1 : -1;
    const figure = (f: Figure) => { const c = f.currency ? importCurrency(f.currency) : quoted; return { value: f.value / c.per, currency: c.currency }; };
    const paid = o.amount ? figure(o.amount) : null, fees = (o.fees ?? []).map(figure), held = (o.withheld ?? []).map(figure);
    let price = o.price == null ? null : o.price / quoted.per;
    const gross = Math.abs((o.shares ?? 0) * (price ?? 0));
    let fx: number | null = own === 'EUR' ? 1 : quoted.currency === own ? written : null;
    const plainEuros = (all: { currency: string }[]) => all.every((f) => f.currency === 'EUR');
    const needsFx = trade || [paid, ...fees, ...held].some((f) => f && f.currency === own && own !== 'EUR');
    if (fx == null && needsFx) {
      fx = day(own);
      if (fx) result.fxFrom = 'day';
      if (fx && trade && paid?.currency === 'EUR' && gross && quoted.currency === own && plainEuros(fees)) {
        const net = paid.value - (o.grossAmount ? 0 : side * fees.reduce((sum, f) => sum + f.value, 0)), implied = gross / net;
        if (Math.abs(implied / fx - 1) <= 0.02) { fx = Math.round(implied * 10000) / 10000; result.fxFrom = 'amount'; }
        else doubts.push(`El precio y el importe dan un cambio de ${String(Math.round(implied * 10000) / 10000).replace('.', ',')} y el de ese día es ${String(fx).replace('.', ',')}.`);
      }
    }
    if (written && own !== 'EUR' && quoted.currency === own) {
      const range = FX_RANGE[own];
      if (written === 1 || (range && (written < range[0] || written > range[1]))) doubts.push(`El cambio ${String(written).replace('.', ',')} no parece el de ${own} por 1 €.`);
      // Con la cuenta en libras, el cambio es por libra.
      else if (o.checkFx && o.date <= latest) {
        const rate = dayFx?.(own, o.date);
        if (!rate) { result.missingFx = { currency: own, date: o.date }; doubts.push('No se ha podido comparar el cambio del archivo con el de ese día.'); }
        else if (Math.abs(written / rate - 1) > 0.05) doubts.push(`El cambio del archivo es ${String(written).replace('.', ',')} y el de ese día, ${String(Math.round(rate * 10000) / 10000).replace('.', ',')}: puede no ser por 1 €.`);
      }
    }
    /** Una cifra en euros; null si falta su cambio. */
    const euros = (f: { value: number; currency: string }) => { if (!f.value || f.currency === 'EUR') return f.value; const rate = f.currency === own ? fx ?? day(own) : day(f.currency); return rate ? f.value / rate : null; };
    const total = (all: { value: number; currency: string }[]) => all.reduce<number | null>((sum, f) => { const v = euros(f); return sum == null || v == null ? null : sum + v; }, 0);
    const feesEur = total(fees), heldEur = total(held);
    if (price != null && quoted.currency !== own) {
      const from = day(quoted.currency), to = own === 'EUR' ? 1 : fx ?? day(own);
      price = from && to ? price / from * to : null;
    }
    let amountEur: number | null = 0;
    if (trade) {
      const before = o.amount ? euros(paid!) : price == null ? null : euros({ value: Math.abs((o.shares ?? 0) * price), currency: own });
      amountEur = before == null || feesEur == null ? null : o.amount && !o.grossAmount ? before : before + side * feesEur;
      if (!o.shares) errors.push('Falta la cantidad de títulos o participaciones.');
      else if (!o.amount && o.price == null) errors.push('Falta el importe o el precio de la operación.');
      // Sin precio en el archivo y en otra divisa que el importe: el que sale de él.
      if (price == null && o.amount && o.shares && quoted.currency !== paid!.currency && before != null && fx) price = before * fx / o.shares;
    } else if (isIncome(o.type)) {
      if (!paid) errors.push('Falta el importe del cobro.');
      const got = paid ? euros(paid) : null;
      amountEur = got == null || heldEur == null ? null : got + (o.net ? heldEur : 0);
      if (amountEur && heldEur && heldEur > amountEur * 0.4) doubts.push('La retención es muy alta para ese cobro.');
    }
    const store = own === 'EUR' ? 1 : fx ?? 1;
    const inOwn = fees.every((f) => f.currency === own) ? fees.reduce((sum, f) => sum + f.value, 0) : feesEur == null ? 0 : cents(feesEur * store);
    if (missing.size) errors.push(NO_FX);
    if (trade && amountEur != null && !errors.length && price != null && o.price != null) {
      const wrong = contraryFigures({ shares: o.shares ?? null, price, amount: amountEur, fees: inOwn, fx: store, fileFx: written, currency: own, amountCurrency: 'EUR' });
      const expected = Math.abs((o.shares ?? 0) * price) / store + side * (feesEur ?? 0);
      if (wrong) doubts.push(wrong);
      else if (Math.abs(expected - amountEur) > 5 + amountEur * 0.05) doubts.push('La cantidad por el precio no da el importe.');
    }
    if (!errors.length && amountEur != null) {
      const spain = o.spain || o.isin.startsWith('ES') || (!o.isin && !!instrument.isin?.startsWith('ES')), retained = o.withheld?.length ? cents(heldEur ?? 0) : null;
      const parsed = operationInputSchema.safeParse({
        date: o.date, ticker: instrument.ticker, type: o.type, shares: o.shares ?? null, price: price == null ? null : round(price * unit), fees: round(inOwn * unit), fxRate: store * (own === 'EUR' ? 1 : unit), amountEur: cents(amountEur),
        withholdingEs: spain ? retained : null, withholdingForeign: spain ? null : retained, splitRatio: o.splitRatio ?? null, broker: broker || null, notes: o.notes ?? null, source: 'excel',
      });
      if (parsed.success) result.proposed = parsed.data; else errors.push(...parsed.error.issues.map((e) => e.message));
    }
    if (missing.size && errors.every((e) => e === NO_FX)) { const [first, ...rest] = missing.values(); result.missingFx = first; result.moreFx = rest; }
    if (doubts.length) result.doubt = `${doubts.join(' ')} Márcala si es correcta.`;
    if (result.doubt && !accepted?.has(r.key)) errors.unshift(result.doubt); else if (result.proposed) result.operation = result.proposed;
    return result;
  });
}
/** Solo quita el ruido de la coma flotante: 215,2 / 100 · 100. */
const round = (v: number) => Number(v.toPrecision(12));
