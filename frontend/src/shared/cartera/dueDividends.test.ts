import { describe, expect, it } from 'vitest';
import { dueDividends, dueGross, keepHidden, recordsDividends, type HoldingDividends } from './dividends.ts';
import { shiftDate } from './history.ts';
import { computeLedger } from './ledger.ts';
import type { Instrument, Operation } from './schemas.ts';
import type { HoldingRow } from './view.ts';

const today = '2026-12-24';
const ago = (days: number) => shiftDate(today, -days);
let id = 0;
const op = (days: number, type: Operation['type'], extra: Partial<Operation> = {}): Operation => ({
  id: ++id, version: 0, date: ago(days), ticker: 'KO', type, shares: null, price: null, fees: 0, fxRate: 1, amountEur: 0, withholdingEs: null,
  withholdingForeign: null, splitRatio: null, broker: 'ING', notes: null, needsReview: false, source: 'manual', sourceRef: null, lotRef: null,
  dayOrder: null, transferRef: null, ...extra,
} as Operation);
const buy = (days: number, shares: number, extra: Partial<Operation> = {}) => op(days, 'buy', { shares, price: 50, amountEur: shares * 50, ...extra });
const paid = (days: number, extra: Partial<Operation> = {}) => op(days, 'dividend', { amountEur: 30, ...extra });

interface Setup { currency?: string; price?: number | null; quote?: boolean; dataStale?: boolean; stale?: boolean; instruments?: Partial<Instrument>[] }
function due(operations: Operation[], payments: [days: number, amount: number][], { currency = 'USD', price = 60, quote = true, dataStale = false, stale = false, instruments = [{ ticker: 'KO' }] }: Setup = {}) {
  const list = instruments.map((i) => ({ symbol: i.ticker, name: 'Coca-Cola', currency, isin: null, ...i })) as Instrument[];
  const ledger = computeLedger(operations, list);
  const open = ledger.tickers.filter((t) => t.shares > 0).map((t) => ({
    ticker: t.ticker, name: 'Coca-Cola', ledger: t, listings: list.filter((i) => t.members.includes(i.ticker)),
  })) as unknown as HoldingRow[];
  const data: Record<string, HoldingDividends> = { [list[0]!.ticker]: { dividends: payments.map(([days, amount]) => ({ date: ago(days), amount })), stale: dataStale } };
  return dueDividends({ open, operations, data, quotes: quote ? { [list[0]!.symbol!]: { currency, price } } : {}, today, stale });
}
const seen = (rows: ReturnType<typeof due>) => rows.map((r) => [r.date, r.broker, r.shares]);

describe('dividendos por apuntar', () => {
  it('entre 15 y 60 días desde la fecha ex, los dos incluidos', () => {
    for (const [days, n] of [[14, 0], [15, 1], [60, 1], [61, 0]] as const) expect(due([buy(300, 70)], [[days, 0.5]]), `${days} días`).toHaveLength(n);
  });

  it('solo las acciones compradas antes de la fecha ex; lo comprado o vendido ese mismo día no cambia nada', () => {
    expect(due([buy(20, 70)], [[20, 0.5]])).toEqual([]);
    expect(due([buy(21, 70)], [[20, 0.5]])).toHaveLength(1);
    expect(seen(due([buy(300, 70), buy(20, 5), op(20, 'sell', { shares: 30, amountEur: 1500 })], [[20, 0.5]]))).toEqual([[ago(20), 'ING', 70]]);
    expect(seen(due([buy(300, 70), op(21, 'sell', { shares: 30, amountEur: 1500 })], [[20, 0.5]]))).toEqual([[ago(20), 'ING', 40]]);
  });

  it('un cobro posterior lo da por apuntado; uno anterior a la fecha ex, no', () => {
    expect(due([buy(300, 70), paid(10)], [[40, 0.5]])).toEqual([]);
    expect(due([buy(300, 70), paid(40)], [[40, 0.5]])).toEqual([]);
    expect(due([buy(300, 70), paid(41)], [[40, 0.5]])).toHaveLength(1);
  });

  it('una fila y un cobro por bróker', () => {
    const ops = [buy(300, 70), buy(290, 30, { broker: 'MyInvestor' })];
    expect(seen(due(ops, [[30, 0.5]]))).toEqual([[ago(30), 'ING', 70], [ago(30), 'MyInvestor', 30]]);
    expect(seen(due([...ops, paid(20)], [[30, 0.5]]))).toEqual([[ago(30), 'MyInvestor', 30]]);
    expect(seen(due([...ops, paid(20, { broker: ' myinvestor ' })], [[30, 0.5]]))).toEqual([[ago(30), 'ING', 70]]);
  });

  it('sin bróker en una de las dos partes, el cobro tapa, y solo uno', () => {
    expect(due([buy(300, 70), paid(20, { broker: null })], [[30, 0.5]])).toEqual([]);
    expect(due([buy(300, 70, { broker: null }), paid(20)], [[30, 0.5]])).toEqual([]);
    const two = [buy(300, 70), buy(290, 30, { broker: 'MyInvestor' })];
    // El que no dice bróker queda para MyInvestor, que no tiene el suyo.
    expect(due([...two, paid(21, { broker: null }), paid(20)], [[30, 0.5]])).toEqual([]);
    expect(due([...two, paid(21, { broker: null })], [[30, 0.5]])).toHaveLength(1);
  });

  it('pago mensual: cada cobro tapa un mes, del más antiguo al más nuevo y empezando antes de la ventana', () => {
    const months: [number, number][] = [[115, 0.1], [85, 0.1], [55, 0.1], [25, 0.1]];
    const all = [paid(95), paid(65), paid(35), paid(5)];
    expect(due([buy(400, 70), ...all], months)).toEqual([]);
    expect(due([buy(400, 70), ...all.slice(0, 3)], months).map((d) => d.date)).toEqual([ago(25)]);
    // El cobro de hace 35 días es del pago de hace 85, no de los de la ventana.
    expect(due([buy(90, 70), paid(35)], months).map((d) => d.date)).toEqual([ago(55), ago(25)]);
  });

  it('split: antes de la fecha ex ya está en lo que había; después, pasa las acciones a la escala del importe', () => {
    expect(seen(due([buy(300, 10), op(100, 'split', { splitRatio: 4 })], [[30, 0.5]]))).toEqual([[ago(30), 'ING', 40]]);
    const after = due([buy(300, 10), op(20, 'split', { splitRatio: 4 }), buy(18, 5)], [[30, 0.5]]);
    expect(seen(after)).toEqual([[ago(30), 'ING', 40]]);
    expect(after[0]!.priced).toBe(true);
    expect(seen(due([buy(300, 1000), op(30, 'split', { splitRatio: 0.1 })], [[30, 0.5]]))).toEqual([[ago(30), 'ING', 100]]);
  });

  it('recién apuntado un split, o con datos guardados, el importe por acción puede ser el de antes: sin bruto', () => {
    expect(due([buy(300, 10), op(1, 'split', { splitRatio: 4 })], [[30, 0.5]])[0]!.priced).toBe(false);
    for (const old of [{ stale: true }, { dataStale: true }]) {
      expect(due([buy(300, 10), op(20, 'split', { splitRatio: 4 })], [[30, 0.5]], old)[0]!.priced).toBe(false);
      expect(due([buy(300, 10), op(100, 'split', { splitRatio: 4 })], [[30, 0.5]], old)[0]!.priced).toBe(true);
    }
  });

  it('scrip, primas y venta de derechos también cuentan como apuntado', () => {
    for (const type of ['scrip', 'issue_premium', 'attendance_premium', 'rights_sale'] as const)
      expect(due([buy(300, 70), op(15, type, type === 'scrip' ? { shares: 2 } : { amountEur: 30 })], [[30, 0.5]]), type).toEqual([]);
  });

  it('el mismo ISIN en dos bolsas es una posición, y se apunta con el ticker de cada bróker', () => {
    const isin = 'IE00BK5BQT80';
    const rows = due([buy(300, 10, { ticker: 'A.DE' }), buy(290, 5, { ticker: 'B.MI', broker: 'MyInvestor' })], [[30, 0.5]],
      { instruments: [{ ticker: 'A.DE', isin }, { ticker: 'B.MI', isin }], currency: 'EUR' });
    expect(rows.map((r) => [r.ticker, r.opTicker, r.broker, r.shares])).toEqual([['A.DE', 'A.DE', 'ING', 10], ['A.DE', 'B.MI', 'MyInvestor', 5]]);
  });

  it('lo vendido del todo en un bróker antes de la fecha ex no sale', () => {
    expect(seen(due([buy(300, 70), buy(290, 30, { broker: 'MyInvestor' }), op(100, 'sell', { shares: 30, amountEur: 1500, broker: 'MyInvestor' })], [[30, 0.5]]))).toEqual([[ago(30), 'ING', 70]]);
  });

  it('sin ningún cobro en el registro no se propone nada', () => {
    expect(recordsDividends([buy(300, 70)])).toBe(false);
    expect(recordsDividends([buy(300, 70), paid(200)])).toBe(true);
    expect(recordsDividends([buy(300, 70), op(200, 'scrip', { shares: 1 })])).toBe(true);
  });
});

describe('bruto en euros', () => {
  const one = (extra: Setup, amount = 0.51) => due([buy(300, 70)], [[20, amount]], extra)[0]!;
  it('con el cambio del día ex, y vacío si no llega', () => {
    expect(dueGross(one({}), 1.05)).toBe(34);
    for (const rate of [undefined, null, 0]) expect(dueGross(one({}), rate)).toBeNull();
    expect(dueGross(one({ currency: 'EUR' }), undefined)).toBe(35.7);
  });
  it('los peniques van con su cambio (86 por euro), y un importe que parece en libras se deja vacío', () => {
    // 70 × 6,2 p = 4,34 £ = 5,05 €
    expect(dueGross(one({ currency: 'GBp', price: 430 }, 6.2), 86)).toBe(5.05);
    expect(dueGross(one({ currency: 'GBp', price: 430 }, 0.062), 86)).toBeNull();
  });
  it('sin cotización no se sabe la unidad del dividendo: vacío', () => {
    expect(dueGross(one({ currency: 'GBP', quote: false }, 6.2), 0.86)).toBeNull();
  });
});

it('de lo ocultado se quita lo que ya ha salido de la ventana', () => {
  expect(keepHidden([`KO:ing:${ago(61)}`, `KO:ing:${ago(60)}`, `KO::${ago(20)}`], today)).toEqual([`KO:ing:${ago(60)}`, `KO::${ago(20)}`]);
});
