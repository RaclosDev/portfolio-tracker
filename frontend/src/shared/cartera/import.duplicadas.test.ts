import { describe, expect, it } from 'vitest';
import { parseCsv } from '../../lib/importTable.ts';
import { applyInstrumentChange, discoverImportInstruments, importOptionsSchema, sameOperations, separateInstrument, type ImportPreviewRow } from './import.ts';
import { brokerRule, detectImportFormat, formatBroker, formatInstruments, previewFormat, readImportFormat, type ImportFormat } from './importFormats.ts';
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
  describe.each(Object.entries({ compra: buy, venta: sell, cobro: dividend, scrip, traspaso: transfer }))('%s con las mismas cifras', (name, make) => {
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
      // Una compra o una venta exacta es la misma aunque se le cambiara el bróker en la app (414).
      expect(is(make({ broker: saved }), make({ broker }), {}, own)).toBe(expected || name === 'compra' || name === 'venta');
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
  it('una compra con otro cambio, otro precio o sin él, a un 2 % del importe (361 y 413)', () => {
    expect([{ amountEur: 1008, fxRate: 1.09 }, { price: 100.8 }, { price: null }, { price: 91.6, fxRate: 1 }, { amountEur: 1030 }, { amountEur: 1030, fees: 30 }, { shares: 11 }, { date: '2024-06-11' }].map((x) => is(buy(), buy(x)))).toEqual([true, true, true, true, false, true, false, false]);
    // En otro bróker, solo al mismo precio (430 y 432).
    expect([{ amountEur: 1008, fxRate: 1.09 }, { price: 100.01, amountEur: 1000.1 }, { price: 100.8, amountEur: 1008 }].map((x) => is(buy({ broker: 'Interactive Brokers' }), buy({ broker: APP, ...x })))).toEqual([true, false, false]);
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

describe('cada guardada vale para una fila (413 a 415)', () => {
  const T212 = { broker: APP }, IBKR = { broker: 'Interactive Brokers' };
  /** Lo que sale en cada fila: entra, repetida o pregunta. */
  const all = (saved: OperationData[], file: OperationData[]) => {
    const rows = file.map((o, i) => row(o, { line: i + 2 })), same = sameOperations(rows, { registered: saved, existing: [NVDA], incoming: [NVDA], sameBroker: brokerRule(APP) });
    return rows.map((r) => { if (same.asked.has(r)) return 'pregunta'; if (same.has(r)) return 'repetida'; same.add(r.operation!); return 'entra'; });
  };
  const monthly = (count: number, x = {}) => Array.from({ length: count }, (_, i) => buy({ date: `2024-${String(i + 1).padStart(2, '0')}-05`, ...T212, ...x }));
  it('dos compras parecidas el mismo día: entran las dos y, con una guardada, solo la otra', () => {
    const [a, b] = [buy(T212), buy({ ...T212, price: 100.5, amountEur: 1005 })];
    expect(all([], [a, b])).toEqual(['entra', 'entra']);
    expect(all([a], [b, a])).toEqual(['entra', 'repetida']);
    expect(all([a, b], [b, a])).toEqual(['repetida', 'repetida']);
  });
  it('un plan mensual con las mismas cifras entra, también si se corrigió una de antes', () => {
    expect(all(monthly(3), monthly(5))).toEqual(['repetida', 'repetida', 'repetida', 'entra', 'entra']);
    const fixed = monthly(3).map((o, i) => i === 1 ? { ...o, shares: 9, amountEur: 900 } : o);
    expect(all(fixed, monthly(5))).toEqual(['repetida', 'pregunta', 'repetida', 'entra', 'entra']);
    expect(all(monthly(2), monthly(5).slice(2))).toEqual(['entra', 'entra', 'entra']);
  });
  it.each([['precio', { price: 110, amountEur: 1100 }], ['importe', { amountEur: 1100 }], ['cantidad', { shares: 12, amountEur: 1200 }], ['fecha', { date: '2024-06-12' }], ['tipo', { type: 'sell' }]])('corregida a mano: %s', (_name, x) => {
    const file = [buy(T212), buy({ ...T212, date: '2024-07-10', shares: 3, amountEur: 300 })];
    expect(all([{ ...file[0]!, ...x } as OperationData], file)).toEqual(['pregunta', 'entra']);
    // Lo de otro bróker, lo que no dice el suyo y lo de otros días no se pregunta.
    expect(all([{ ...file[0]!, ...x, ...IBKR } as OperationData], file)).toEqual(['entra', 'entra']);
    expect(all([{ ...file[0]!, ...x, broker: null } as OperationData], file)).toEqual(['entra', 'entra']);
  });
  it('dos datos distintos, o el mismo valor muchos días después: es otra', () => {
    expect(all([buy({ ...T212, shares: 7, price: 80, amountEur: 560 })], [buy(T212)])).toEqual(['entra']);
    expect(all([buy({ ...T212, date: '2024-05-10' })], [buy({ ...T212, date: '2024-05-01', shares: 1, amountEur: 100 }), buy(T212)])).toEqual(['entra', 'entra']);
  });
  it('con el bróker cambiado, sus cobros también son suyos; con una sola compra se pregunta, y sin ninguna son de otro (359, 414 y 432)', () => {
    const file = [buy({ ...T212, date: '2024-01-10' }), dividend(T212)], there = file.map((o) => ({ ...o, ...IBKR }));
    expect(all(there, file)).toEqual(['repetida', 'pregunta']);
    const two = [...file, buy({ ...T212, date: '2024-01-20', shares: 4, amountEur: 400 })];
    expect(all(two.map((o) => ({ ...o, ...IBKR })), two)).toEqual(['repetida', 'repetida', 'repetida']);
    expect(all(there, [file[1]!])).toEqual(['entra']);
    // La primera vez que se importa otro bróker, una compra igual no basta: trae otras de antes que no están.
    const early = [1, 2].map((d) => buy({ ...T212, date: `2024-01-0${d}`, shares: 3, amountEur: 300 }));
    expect(all(there, [...early, ...file])).toEqual(['entra', 'entra', 'repetida', 'entra']);
    expect(all([...there, ...file], file)).toEqual(['repetida', 'repetida']);
  });
  it('partida en sus ejecuciones, a los dos lados', () => {
    const [whole, parts] = [[buy(T212)], [4, 6].map((shares) => buy({ ...T212, shares, amountEur: shares * 100 }))];
    expect([all(whole, parts), all(parts, whole), all(whole, [...parts, buy({ ...T212, date: '2024-06-11' })])]).toEqual([['repetida', 'repetida'], ['repetida'], ['repetida', 'repetida', 'entra']]);
  });
});

it('el bróker del extracto se escribe como ya esté en la cartera, también con su nombre corto (417)', () => {
  const name = (format: string, ...known: string[]) => formatBroker({ name: format } as ImportFormat, known);
  expect([name('Interactive Brokers, historial', 'ING', 'IBKR'), name('Trade Republic', 'TR'), name('Trading 212', 'Trading212'), name('Interactive Brokers, historial', 'IBKR', 'Interactive Brokers'), name('XTB', 'ING')])
    .toEqual(['IBKR', 'TR', 'Trading212', 'Interactive Brokers', 'XTB']);
});

it('al azar: al reimportar un archivo más largo entra solo lo nuevo, y nada se pregunta', () => {
  let seed = 7;
  const random = (n: number) => (seed = (seed * 48271) % 2147483647) % n, date = (d: number) => new Date(Date.UTC(2023, 0, 1 + d)).toISOString().slice(0, 10);
  for (let k = 0; k < 60; k++) {
    let d = 0;
    const file = Array.from({ length: 40 }, (_, i) => {
      d += random(6);
      const shares = 1 + random(4), price = 100 + random(5);
      return random(4) === 0 ? dividend({ date: date(d * 3), broker: APP, amountEur: 10 + i }) : buy({ type: random(3) ? 'buy' : 'sell', date: date(d * 3), broker: APP, shares, price, amountEur: shares * price });
    }).filter((o, i, list) => list.findIndex((x) => JSON.stringify(x) === JSON.stringify(o)) === i);
    const cut = 10 + random(20), rows = [...file].reverse().map((o, i) => row(o, { line: i + 2 })), same = sameOperations(rows, { registered: file.slice(0, cut), existing: [NVDA], incoming: [NVDA], sameBroker: brokerRule(APP) });
    expect(same.asked.size).toBe(0);
    expect(rows.map((r) => same.has(r))).toEqual(file.map((_, i) => i < cut).reverse());
  }
});

describe('clases distintas de la misma empresa (475)', () => {
  const two = (a: ReturnType<typeof instrument>, b: ReturnType<typeof instrument>, price = 188) => {
    const days = ['2025-02-05', '2025-03-05'], make = (ticker: string, p: number) => days.map((date) => buy({ date, ticker, price: p, amountEur: p * 10, broker: 'Renta 4' }));
    const saved = [...make(a.ticker, 190), dividend({ ticker: a.ticker, date: '2025-05-02', broker: 'Renta 4' })], rows = [...make(b.ticker, price), dividend({ ticker: b.ticker, date: '2025-05-02', broker: 'Renta 4' })].map((o, i) => row(o, { line: i + 2 }));
    const same = sameOperations(rows, { registered: saved, existing: [a], incoming: [b] });
    return rows.map((r) => same.has(r) ? 'repetida' : same.asked.has(r) ? 'pregunta' : 'entra').join(' ');
  };
  const goog = instrument('GOOG', { name: 'ALPHABET INC CLASS C' });
  it.each([
    ['por el nombre', goog, instrument('US02079K3059', { isin: 'US02079K3059', name: 'ALPHABET INC CLASS A' })],
    ['con otro código', goog, instrument('GOOGL', { name: 'ALPHABET INC CLASS A' })],
    ['solo por el código', instrument('BRK.A'), instrument('BRK.B')],
  ])('%s, ni se unen ni se preguntan', (_name, a, b) => expect(two(a, b).split(' ').slice(0, 2)).toEqual(['entra', 'entra']));
  it('con el mismo precio y otro código, la misma empresa se une', () => {
    expect(two(instrument('AAPL', { name: 'APPLE INC' }), instrument('US0378331005', { isin: 'US0378331005', name: 'Apple' }))).toBe('repetida repetida repetida');
    expect(two(instrument('AAPL', { name: 'APPLE INC' }), instrument('APC.DE', { name: 'Apple' }), 190)).toBe('repetida repetida repetida');
  });
});

it('un cobro guardado antes con el neto por bruto, o con los dólares por euros, es el mismo (472)', () => {
  const now = dividend({ amountEur: 22, withholdingEs: 4.18 }), dollars = dividend({ amountEur: 9.44, fxRate: 1.08 });
  expect([is(dividend({ amountEur: 17.82 }), now), is(dividend({ amountEur: 17.82, withholdingEs: 4.18 }), now), is(dividend({ amountEur: 10.2 }), dollars)]).toEqual([true, true, true]);
  expect([is(dividend({ amountEur: 17.82, date: '2024-06-14' }), now), is(dividend({ amountEur: 15 }), now)]).toEqual([false, false]);
});
