import { describe, expect, it } from 'vitest';
import { parseCsv } from '../../lib/importTable.ts';
import { applyInstrumentChange, discoverImportInstruments, importOptionsSchema, sameOperations, separateInstrument, type ImportPreviewRow } from './import.ts';
import { brokerRule, detectImportFormat, formatInstruments, previewFormat, readImportFormat } from './importFormats.ts';
import { instrumentInputSchema, operationInputSchema, type OperationData } from './schemas.ts';

const APP = 'Trading 212';
const op = (x: Record<string, unknown>): OperationData => operationInputSchema.parse({ date: '2024-06-10', ticker: 'NVDA', amountEur: 0, fxRate: 1, fees: 0, broker: null, ...x });
const buy = (x = {}) => op({ type: 'buy', shares: 10, price: 100, amountEur: 1000, ...x }), sell = (x = {}) => buy({ type: 'sell', ...x });
const dividend = (x = {}) => op({ type: 'dividend', amountEur: 20, ...x }), split = (x = {}) => op({ type: 'split', splitRatio: 10, ...x });
const scrip = (x = {}) => op({ type: 'scrip', shares: 2, ...x }), transfer = (x = {}) => buy({ type: 'transfer_out', transferRef: 'T1', ...x });
const instrument = (ticker: string, x = {}) => instrumentInputSchema.parse({ ticker, currency: 'USD', ...x });
const NVDA = instrument('NVDA', { isin: 'US67066G1040' });
const row = (operation: OperationData, x: Partial<ImportPreviewRow> = {}): ImportPreviewRow => ({ line: 2, label: operation.ticker, errors: [], operation, proposed: operation, ...x });
const DOUBT = { doubt: 'x', operation: undefined, errors: ['x'] };
/** Lo que sale como «Posible duplicada», fila a fila; `own`: el bróker que pone la app. */
function repeated(saved: OperationData[], rows: ImportPreviewRow[], own: string | null = APP, existing = [NVDA], incoming = existing) {
  const same = sameOperations(rows, { registered: saved, existing, incoming, sameBroker: brokerRule(own) });
  return rows.map((r) => { const is = same.has(r); if (!is && r.operation) same.add(r.operation); return is; });
}
const is = (saved: OperationData, incoming: OperationData, x: Partial<ImportPreviewRow> = {}, own: string | null = APP) => repeated([saved], [row(incoming, x)], own)[0];

describe('¿es la misma operación?', () => {
  describe.each(Object.entries({ compra: buy, venta: sell, cobro: dividend, scrip, traspaso: transfer }))('%s con las mismas cifras', (_name, make) => {
    it.each([
      ['el mismo bróker', APP, APP, APP, true],
      ['guardada sin bróker', null, APP, APP, true],
      ['el archivo no lo dice', 'DEGIRO', null, null, true],
      ['escrito por la persona, otro', 'DEGIRO', 'Mi cuenta', null, false],
      ['puesto por la app, otro conocido (359)', 'Interactive Brokers', APP, APP, false],
      ['puesto por la app, otro conocido con su nombre corto', 'IBKR', APP, APP, false],
      ['puesto por la app, uno conocido sin formato', 'ING', APP, APP, false],
      ['puesto por la app, el mismo con su nombre corto', 'T212', APP, APP, true],
      ['puesto por la app, un nombre que no se conoce', 'Mi cuenta', APP, APP, true],
    ] as const)('%s', (_case, saved, broker, own, expected) => {
      expect(is(make({ broker: saved }), make({ broker }), {}, own)).toBe(expected);
    });
    it('otro día u otro valor, no', () => {
      expect(is(make(), make({ date: '2024-07-10' }))).toBe(false);
      expect(repeated([make()], [row(make({ ticker: 'KO' }))], APP, [NVDA, instrument('KO', { isin: 'US1912161007' })])).toEqual([false]);
    });
    it('dos iguales en el archivo: la segunda', () => expect(repeated([], [row(make()), row(make(), { line: 3 })])).toEqual([false, true]));
  });
  it('la comisión no distingue una compra de otra; la cantidad, sí', () => {
    expect(is(buy(), buy({ fees: 2 }))).toBe(true);
    expect(is(buy(), buy({ shares: 11 }))).toBe(false);
  });
  it('una compra con otro cambio, solo si es el del día; con el precio convertido, también el precio (361)', () => {
    const other = buy({ amountEur: 1008, fxRate: 1.09 }), moved = buy({ price: 100.8 });
    expect([is(buy(), other), is(buy(), other, { fxFrom: 'day' }), is(buy(), buy({ amountEur: 1030 }), { fxFrom: 'day' })]).toEqual([false, true, false]);
    expect([is(buy(), moved), is(buy(), moved, { fxFrom: 'day' }), is(buy(), moved, { converted: true }), is(buy(), buy({ price: 103 }), { converted: true })]).toEqual([false, false, true, false]);
  });
  it('un cobro parecido, a 10 días y un 5 %, si el bróker puede ser el mismo', () => {
    const near = { date: '2024-06-14', amountEur: 20.5 };
    expect([is(dividend(), dividend(near)), is(dividend({ broker: APP }), dividend({ ...near, broker: APP }))]).toEqual([true, true]);
    expect(is(dividend({ broker: 'Interactive Brokers' }), dividend({ ...near, broker: APP }))).toBe(false);
    // Un cobro guardado vale para uno: antes para el que no está en duda.
    expect(repeated([dividend()], [row(dividend(near), DOUBT), row(dividend({ date: '2024-06-16' }))])).toEqual([false, true]);
  });
  it('una fila en duda también se compara (363)', () => expect(is(dividend(), dividend(), DOUBT)).toBe(true));
  it('una corrección del Excel propio se pregunta, y no es una repetida (372)', () => {
    const edited = row(buy({ fees: 2 }), { own: true });
    const same = sameOperations([edited], { registered: [buy()], existing: [NVDA], incoming: [NVDA] });
    expect([same.has(edited), same.asked.get(edited)]).toEqual([false, expect.stringContaining('Parece corregir la del 10/06/2024')]);
    expect(is(buy({ fees: 2 }), buy({ fees: 2 }), { own: true })).toBe(true);
  });
  describe('split (358)', () => {
    it.each([['otro bróker conocido', 'Interactive Brokers'], ['puesto a mano', null], ['el mismo', APP]])('%s, con tres días de diferencia', (_name, broker) => {
      expect(is(split({ date: '2024-06-07', broker }), split({ broker: APP }))).toBe(true);
      expect(is(split({ broker }), split({ date: '2024-06-07', broker: 'Interactive Brokers' }), {}, 'Interactive Brokers')).toBe(true);
    });
    it('hasta 20 días, como en el servidor; más lejos o con otro ratio, es otro', () => {
      expect([is(split(), split({ date: '2024-06-30' })), is(split(), split({ date: '2024-07-01' })), is(split(), split({ splitRatio: 5 })), is(split({ splitRatio: 1 / 3 }), split({ splitRatio: 0.3333 }))]).toEqual([true, false, false, true]);
    });
    it('dos en el mismo archivo: cercanos, la segunda; lejanos, entran los dos', () => {
      expect(repeated([], [row(split({ date: '2024-06-07' })), row(split())])).toEqual([false, true]);
      expect(repeated([], [row(split({ date: '2021-07-20', splitRatio: 4 })), row(split({ splitRatio: 4 }))])).toEqual([false, false]);
    });
    it('con otro identificador, si comparten ISIN', () => {
      const de = instrument('NVD.DE', { isin: 'US67066G1040', currency: 'EUR' });
      expect(repeated([split()], [row(split({ ticker: 'NVD.DE', date: '2024-06-07' }))], APP, [NVDA], [de])).toEqual([true]);
      expect(repeated([split()], [row(split({ ticker: 'NVD', date: '2024-06-07' }))], APP, [NVDA], [instrument('NVD')])).toEqual([false]);
    });
  });
});

describe('mismo código, otra empresa (360)', () => {
  const AIR = instrument('AI', { isin: 'FR0000120073', name: 'AIR LIQUIDE SA', symbol: 'AI.PA', currency: 'EUR', sector: 'Industria' });
  const revolut = parseCsv('Date,Ticker,Type,Quantity,Price per share,Total Amount,Currency,FX Rate\n2025-06-10T14:30:45.123Z,AI,BUY - MARKET,20,USD 24.10,USD 482.00,USD,1.0885');
  const found = detectImportFormat(revolut)!, parsed = readImportFormat(found.format, revolut, found.headerIndex, importOptionsSchema.parse({ columns: {} }));
  const plain = formatInstruments(parsed, [AIR])[0]!, clean = { isin: null, name: null, symbol: null, sector: null, currency: 'USD', problem: undefined };
  it('«Valor nuevo» lo separa, sin heredar nada', () => {
    const own = applyInstrumentChange(plain, separateInstrument(plain, ['AI']));
    expect(own).toMatchObject({ ...clean, ticker: 'AI-USD' });
    expect(previewFormat(parsed, [own], undefined, () => 1.0885)[0]!.operation).toMatchObject({ ticker: 'AI-USD', price: 24.1, amountEur: 442.81 });
    expect(separateInstrument(plain, ['AI', 'AI-USD'])).toEqual({ ticker: 'AI-2' });
  });
  it('cambiar el identificador, también', () => {
    expect(applyInstrumentChange(plain, { ticker: 'AI.US' })).toMatchObject({ ...clean, ticker: 'AI.US' });
    expect(applyInstrumentChange(plain, { ticker: 'AI.US', currency: 'EUR' })).toMatchObject({ currency: 'EUR' });
  });
  it('sin tocarlo sigue siendo el de la cartera, y se puede vincular a otro', () => {
    expect(applyInstrumentChange(plain, undefined)).toMatchObject({ ticker: 'AI', isin: 'FR0000120073', currency: 'USD' });
    expect(applyInstrumentChange(plain, instrument('C3AI', { name: 'C3.ai' }))).toMatchObject({ ticker: 'C3AI', name: 'C3.ai', isin: null });
  });
  it('en un archivo sin formato conocido; si no dice la divisa, se pide', () => {
    const read = (currency: boolean) => discoverImportInstruments([['AI', 'C3.ai', currency ? 'USD' : '']], importOptionsSchema.parse({ columns: { ticker: 0, name: 1, currency: 2 }, defaultType: 'buy' }), [AIR])[0]!;
    expect(applyInstrumentChange(read(true), { ticker: 'AI.US' })).toMatchObject({ ...clean, name: 'C3.ai' });
    expect(applyInstrumentChange(read(false), { ticker: 'AI.US' })).toMatchObject({ currency: '', problem: expect.stringContaining('no dice la divisa') as string });
    expect(applyInstrumentChange(read(false), { ticker: 'AI.US', currency: 'USD' }).problem).toBeUndefined();
  });
});
