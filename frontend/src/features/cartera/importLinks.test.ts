import { beforeEach, describe, expect, it, vi } from 'vitest';
import { applyInstrumentChange, importOptionsSchema, sameOperations, type Instrument, type OperationData } from '@/shared';
import { detectImportFormat, formatInstruments, previewFormat, readImportFormat } from '@/shared/cartera/importFormats.ts';
import { parseCsv } from '../../lib/importTable.ts';
import { linkedChange, nextLinks, readImportLinks, saveImportLinks } from './importLinks.ts';

vi.mock('../../api/client.ts', () => ({ LS_IMPORT_LINKS: 'watchlist.importar.vinculos' }));

const inst = (ticker: string, x: Partial<Instrument> = {}): Instrument => ({ ticker, symbol: null, name: null, sector: null, currency: 'USD', isin: null, notes: null, kind: null, ...x });
const APPLE = inst('US0378331005', { name: 'APPLE INC. - COMMON ST', isin: 'US0378331005' });
const REVOLUT = `Date,Ticker,Type,Quantity,Price per share,Total Amount,Currency,FX Rate
2025-06-10T14:30:45.123Z,AAPL,BUY - MARKET,2,USD 202.50,USD 405.00,USD,1.1429
2025-09-16T14:30:45.123Z,MSFT,BUY - MARKET,1,USD 510.00,USD 510.00,USD,1.1807`;
const XTB = `Type;Ticker;Instrument;Time;Amount;ID;Comment;Product
Stock purchase;AAPL.US;Apple;2025-06-10 16:00:00;-354,36;9;OPEN BUY 2 @ 202.50;My Trades
Stock purchase;ITX.ES;Inditex;2025-02-13 10:00:00;-1050,00;2;OPEN BUY 20 @ 52.50;My Trades`;
const FX = { USD: 1.1429 } as Record<string, number>;

/** Una importación como la del diálogo: `change`, lo hecho a mano. Devuelve lo que se añade y el valor de cada fila. */
function month(csv: string, source: string, cartera: { ops: OperationData[]; inst: Instrument[] }, change: Record<string, Partial<Instrument>> = {}) {
  const rows = parseCsv(csv), { format, headerIndex } = detectImportFormat(rows)!, read = readImportFormat(format, rows, headerIndex, importOptionsSchema.parse({ columns: {} }));
  const plain = formatInstruments(read, cartera.inst), links = readImportLinks(source);
  const used = plain.map((i) => applyInstrumentChange(i, change[i.key] ?? linkedChange(links, i.key, cartera.inst, cartera.ops)));
  const preview = previewFormat(read, used, undefined, (c) => FX[c]), same = sameOperations(preview, { registered: cartera.ops, existing: cartera.inst, incoming: used });
  const fresh = preview.flatMap((r) => r.operation && !same.has(r) ? [r.operation] : []);
  saveImportLinks(source, nextLinks(links, plain, used, preview.flatMap((r) => r.proposed ?? []), cartera.ops));
  const added = used.filter((i) => fresh.some((o) => o.ticker === i.ticker) && !cartera.inst.some((k) => k.ticker === i.ticker)).map(({ key: _, problem: __, file: ___, ...i }) => i);
  return { fresh: fresh.map((o) => o.ticker), cartera: { ops: [...cartera.ops, ...fresh], inst: [...cartera.inst, ...added] } };
}
const start = { ops: [], inst: [APPLE] };

describe('valores vinculados a mano al importar (315)', () => {
  beforeEach(() => {
    const store = new Map<string, string>();
    vi.stubGlobal('localStorage', { getItem: (k: string) => store.get(k) ?? null, setItem: (k: string, v: string) => store.set(k, v), removeItem: (k: string) => store.delete(k) });
  });
  const forget = () => localStorage.removeItem('watchlist.importar.vinculos');
  const NEXT = `${REVOLUT}\n2025-11-05T14:30:45.123Z,AAPL,BUY - MARKET,1,USD 270.00,USD 270.00,USD,1.1492`;

  it.each([
    ['vinculado, el mismo archivo', REVOLUT, { AAPL: APPLE }, false, []],
    ['vinculado, el mes siguiente: solo lo nuevo, en su valor', NEXT, { AAPL: APPLE }, false, ['US0378331005']],
    ['sin el recuerdo, el mismo archivo: nada entra', REVOLUT, { AAPL: APPLE }, true, []],
    ['sin el recuerdo, el mes siguiente: lo repetido no entra', NEXT, { AAPL: APPLE }, true, ['AAPL']],
    ['sin vincular, el mismo archivo', REVOLUT, {}, false, []],
    ['sin vincular, el mes siguiente', NEXT, {}, false, ['AAPL']],
    ['con otro identificador, el mes siguiente', NEXT, { AAPL: { ticker: 'MANZANA' } }, false, ['MANZANA']],
  ] as const)('Revolut: %s', (_name, csv, change, lost, expected) => {
    const first = month(REVOLUT, 'Revolut|', start, change as Record<string, Partial<Instrument>>);
    expect(first.fresh).toHaveLength(2);
    if (lost) forget();
    expect(month(csv, 'Revolut|', first.cartera).fresh).toEqual(expected);
  });
  it('XTB, sin el recuerdo: «AAPL.US Apple» se reconoce por el nombre', () => {
    const first = month(XTB, 'XTB|', start, { 'AAPL.US': APPLE });
    forget();
    expect(month(XTB, 'XTB|', first.cartera).fresh).toEqual([]);
  });
  it('si el valor vinculado ya no está, se ignora', () => {
    month(REVOLUT, 'Revolut|', start, { AAPL: APPLE });
    expect(month(REVOLUT, 'Revolut|', { ops: [], inst: [] }).fresh).toEqual(['AAPL', 'MSFT']);
  });
  it('al restaurar la copia de antes se olvida el vínculo, pero no el de meses anteriores (362)', () => {
    const first = month(REVOLUT, 'Revolut|', start, { AAPL: APPLE });
    month(NEXT, 'Revolut|', first.cartera);
    // La copia de antes del segundo mes conserva lo del primero.
    expect(month(NEXT, 'Revolut|', first.cartera).fresh).toEqual(['US0378331005']);
    expect(month(NEXT, 'Revolut|', start).fresh).toEqual(['AAPL', 'MSFT', 'AAPL']);
  });
  it('lo recordado antes de guardar sus operaciones sigue valiendo', () => {
    saveImportLinks('Revolut|', { AAPL: 'US0378331005' });
    expect(month(REVOLUT, 'Revolut|', start).fresh).toEqual(['US0378331005', 'MSFT']);
  });
  it('cada bróker recuerda lo suyo', () => {
    month(REVOLUT, 'Revolut|', start, { AAPL: APPLE });
    expect(readImportLinks('Revolut|')).toMatchObject({ AAPL: { ticker: 'US0378331005' } });
    expect(readImportLinks('Revolut|revolut 2')).toEqual({});
    expect(readImportLinks('XTB|')).toEqual({});
  });
  it('el vínculo nuevo manda, y «Valor nuevo» lo quita', () => {
    const other = inst('APC', { name: 'Apple Hamburgo' }), cartera = { ops: [], inst: [APPLE, other] };
    month(REVOLUT, 'Revolut|', cartera, { AAPL: other });
    expect(month(REVOLUT, 'Revolut|', cartera, { AAPL: APPLE }).fresh).toEqual(['US0378331005', 'MSFT']);
    expect(readImportLinks('Revolut|')).toMatchObject({ AAPL: { ticker: 'US0378331005' } });
    expect(month(REVOLUT, 'Revolut|', cartera, { AAPL: {} }).fresh).toEqual(['AAPL', 'MSFT']);
    expect(readImportLinks('Revolut|')).toEqual({});
  });
  it('otra empresa, otro día, otra cantidad u otro bróker no son la misma', () => {
    const op = month(REVOLUT, 'Revolut|', start).cartera.ops[0]!, held = inst('KO', { name: 'Coca-Cola' }), mine = { ...op, ticker: 'KO', broker: 'DEGIRO' };
    const same = (o: OperationData, i: Partial<Instrument> = {}, k: Partial<Instrument> = {}) => {
      const row = { line: 2, label: 'AAPL', errors: [], operation: o, proposed: o }, found = sameOperations([row], { registered: [mine], existing: [{ ...held, ...k }], incoming: [inst('AAPL', i)] });
      return found.has(row) || found.asked.has(row);
    };
    expect(same(op)).toBe(false);
    expect(same(op, { name: 'Coca-Cola Co.' })).toBe(true);
    expect(same(op, {}, { symbol: 'AAPL' })).toBe(true);
    expect(same({ ...op, date: '2025-06-11' }, { name: 'Coca-Cola' })).toBe(false);
    expect(same({ ...op, shares: 3 }, { name: 'Coca-Cola' })).toBe(false);
    expect(same({ ...op, amountEur: op.amountEur * 1.03 }, { name: 'Coca-Cola' })).toBe(false);
    expect(same({ ...op, broker: 'Revolut' }, { name: 'Coca-Cola' })).toBe(false);
    expect(same(op, { name: 'Coca-Cola', isin: 'US0378331005' }, { isin: 'US1912161007' })).toBe(false);
  });
});
