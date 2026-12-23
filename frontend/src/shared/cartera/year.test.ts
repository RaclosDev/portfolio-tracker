import { describe, expect, it } from 'vitest';
import { computeLedger } from './ledger.ts';
import { operationInputSchema, type Operation, type OperationInput } from './schemas.ts';
import { yearDetail, yearTotals } from './year.ts';

let nextId = 1;
const op = (o: OperationInput): Operation => ({ id: nextId++, ...operationInputSchema.parse(o) });

const operations = [
  op({ date: '2025-01-10', ticker: 'AAA', type: 'buy', shares: 100, amountEur: 1001, fees: 1 }),
  op({ date: '2025-02-10', ticker: 'BBB', type: 'buy', shares: 10, amountEur: 500, fees: 2, fxRate: 2 }),
  op({ date: '2026-03-10', ticker: 'AAA', type: 'sell', shares: 50, amountEur: 700.25, fees: 1.5 }),
  op({ date: '2026-04-10', ticker: 'BBB', type: 'sell', shares: 10, amountEur: 100 }),
  op({ date: '2026-05-10', ticker: 'AAA', type: 'dividend', amountEur: 20, fees: 1, withholdingEs: 3.8 }),
  op({ date: '2026-06-10', ticker: 'AAA', type: 'dividend', amountEur: 10 }),
  op({ date: '2026-07-10', ticker: 'BBB', type: 'rights_sale', amountEur: 5, withholdingForeign: 1 }),
  op({ date: '2026-08-10', ticker: 'AAA', type: 'buy', shares: 5, amountEur: 60 }),
];
const ledger = computeLedger(operations);

describe('resumen de un año', () => {
  it('una fila por año con movimiento realizado, y su suma es la del libro', () => {
    const years = yearTotals(ledger);
    expect(years.map((y) => y.year)).toEqual([2026]);
    const y = years[0]!;
    expect(y).toMatchObject({ realizedEur: 700.25 - 500.5 - 400, dividendsEur: 29, otherEur: 4 });
    const all = [...ledger.tickers].reduce((s, t) => s + t.realizedEur + t.dividendsEur + t.otherIncomeEur, 0);
    expect(y.totalEur).toBeCloseTo(all, 2);
  });

  it('el detalle cuadra con la fila: ventas por valor y cobros por valor', () => {
    const y = yearTotals(ledger)[0]!;
    const d = yearDetail(ledger, operations, 2026);
    expect(d.sales).toEqual([{ ticker: 'BBB', amountEur: -400 }, { ticker: 'AAA', amountEur: 199.75 }]);
    expect(d.sales.reduce((s, x) => s + x.amountEur, 0)).toBeCloseTo(y.realizedEur, 2);
    expect(d.payers).toEqual([{ ticker: 'AAA', amountEur: 29 }, { ticker: 'BBB', amountEur: 4 }]);
    expect(d).toMatchObject({ boughtEur: 60, soldEur: 800.25, feesEur: 2.5, withheldEur: 4.8, withheldUnknown: 1 });
  });

  it('el mismo valor en dos bolsas cuenta como uno', () => {
    const two = [
      op({ date: '2025-01-10', ticker: 'V.AS', type: 'buy', shares: 10, amountEur: 100 }),
      op({ date: '2025-01-11', ticker: 'V.DE', type: 'buy', shares: 10, amountEur: 100 }),
      op({ date: '2026-01-10', ticker: 'V.AS', type: 'sell', shares: 10, amountEur: 700 }),
      op({ date: '2026-01-11', ticker: 'V.DE', type: 'sell', shares: 10, amountEur: 500 }),
    ];
    const l = computeLedger(two);
    const d = yearDetail({ ...l, byTicker: new Map(['V.AS', 'V.DE'].map((t) => [t, { ...l.byTicker.get(t)!, ticker: 'V.AS' }])) }, two, 2026);
    expect(d.sales).toEqual([{ ticker: 'V.AS', amountEur: 1000 }]);
  });

  it('las comisiones en otra divisa van en euros, y un traspaso no es compra ni venta', () => {
    expect(yearDetail(ledger, operations, 2025)).toMatchObject({ feesEur: 2, boughtEur: 1501, soldEur: 0, sales: [], payers: [] });
    const moved = [
      op({ date: '2025-01-10', ticker: 'F1', type: 'buy', shares: 10, amountEur: 100 }),
      op({ date: '2026-01-10', ticker: 'F1', type: 'transfer_out', shares: 10, amountEur: 150, fees: 3, transferRef: 'x' }),
      op({ date: '2026-01-12', ticker: 'F2', type: 'transfer_in', shares: 5, amountEur: 150, transferRef: 'x' }),
    ];
    const l = computeLedger(moved);
    expect(yearTotals(l)).toEqual([]);
    expect(yearDetail(l, moved, 2026)).toMatchObject({ boughtEur: 0, soldEur: 0, feesEur: 0 });
  });
});
