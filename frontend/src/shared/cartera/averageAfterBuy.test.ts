import { describe, expect, it } from 'vitest';
import { averageAfterBuy, averageNativePrice, computeLedger } from './ledger.ts';
import { operationInputSchema, type Operation, type OperationInput } from './schemas.ts';

const ops = (inputs: OperationInput[]): Operation[] => inputs.map((o, i) => ({ id: i + 1, ...operationInputSchema.parse(o) }));
const position = (inputs: OperationInput[]) => computeLedger(ops(inputs), []).byTicker.get('X')!;

/** Lo que se anuncia al escribir la compra tiene que ser lo que enseña Cartera una vez guardada. */
const cases: [string, string, number | null, OperationInput[], OperationInput][] = [
  ['en euros, con comisiones y una venta por medio', 'EUR', 1, [
    { date: '2026-01-10', ticker: 'X', type: 'buy', shares: 10, price: 12, fees: 3, amountEur: 123, fxRate: 1 },
    { date: '2026-02-10', ticker: 'X', type: 'sell', shares: 4, price: 13, amountEur: 52, fxRate: 1 },
  ], { date: '2026-03-10', ticker: 'X', type: 'buy', shares: 5, price: 9, fees: 2, amountEur: 47, fxRate: 1 }],
  ['en dólares, cada compra a su cambio', 'USD', 1.2, [
    { date: '2026-01-10', ticker: 'X', type: 'buy', shares: 10, price: 100, fees: 0, amountEur: 1000, fxRate: 1 },
    { date: '2026-01-12', ticker: 'X', type: 'buy', shares: 2, price: 110, fees: 1, amountEur: 200.91, fxRate: 1.1 },
  ], { date: '2026-03-10', ticker: 'X', type: 'buy', shares: 3, price: 90, fees: 1, amountEur: 225.83, fxRate: 1.2 }],
  ['en Londres, lo apuntado en libras y la compra en peniques', 'GBp', 86, [
    { date: '2026-01-10', ticker: 'X', type: 'buy', shares: 100, price: 5.2, fees: 0, amountEur: 604.65, fxRate: 0.86 },
  ], { date: '2026-03-10', ticker: 'X', type: 'buy', shares: 50, price: 480, fees: 0, amountEur: 279.07, fxRate: 86 }],
];

describe('precio medio tras comprar más', () => {
  it.each(cases)('%s', (_, currency, fxToday, before, buy) => {
    const after = averageAfterBuy(position(before), currency, fxToday, { ...ops([buy])[0]!, currency });
    expect(after).toBeCloseTo(averageNativePrice(position([...before, buy]), currency, fxToday)!, 8);
    expect(after).toBeLessThan(averageNativePrice(position(before), currency, fxToday)!);
  });

  it('no dice nada si la compra va antes que otra operación, en otra divisa o sin importe', () => {
    const [, currency, fx, before, buy] = cases[0]!;
    const after = (change: object) => averageAfterBuy(position(before), currency, fx, { ...ops([buy])[0]!, currency, ...change });
    expect(after({ date: '2026-02-01' })).toBeNull();
    expect(after({ currency: 'USD' })).toBeNull();
    expect(after({ amountEur: 0 })).toBeNull();
    expect(after({ shares: null })).toBeNull();
  });
});
