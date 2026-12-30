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

/**
 * Precio medio de 10 acciones a 200, en la divisa de la cotización, con el cambio de hoy (1,2 $ y 88 p). Solo lo que se
 * compró en euros (valor en EUR, sin cambio, total que cuadra) va con él: «200 $» por una compra a 200 € era mentira.
 */
describe('en qué divisa está cada compra', () => {
  const today: Record<string, number> = { EUR: 1, USD: 1.2, GBp: 88 };
  // valor, cotización, [cuadra], [cuadra con comisión 5], [sin contar la comisión], [no cuadra], [con cambio 1,1 (86 en Londres)]
  const table: [string, string, number, number, number, number, number][] = [
    ['EUR', 'EUR', 200, 200.5, 200, 181.82, 181.82],
    ['EUR', 'USD', 240, 240.6, 240, 200, 200],
    ['EUR', 'GBp', 17600, 17644, 17600, 20000, 19999.98],
    ['USD', 'EUR', 200, 200.5, 200, 181.82, 181.82],
    ['USD', 'USD', 200, 200.5, 200.5, 200, 200],
    ['USD', 'GBp', 20000, 20050, 20050, 20000, 19999.98],
    ['GBP', 'EUR', 200, 200.5, 200, 181.82, 2.33],
    ['GBP', 'USD', 200, 200.5, 200.5, 200, 200.04],
    ['GBP', 'GBp', 20000, 20050, 20050, 20000, 200.04],
  ];
  it.each(table)('valor en %s que cotiza en %s', (own, quoted, ...expected) => {
    const rate = own === 'GBP' ? 86 : 1.1;
    const rows = [[0, 1, 2000], [5, 1, 2005], [5, 1, 2000], [0, 1, 1818.18], [0, rate, own === 'GBP' ? 23.26 : 1818.18]] as const;
    rows.forEach(([fees, fxRate, amountEur], i) => {
      const buy: OperationInput = { date: '2026-01-10', ticker: 'X', type: 'buy', shares: 10, price: 200, fees, fxRate, amountEur };
      const t = computeLedger(ops([buy]), [{ ticker: 'X', symbol: 'X', isin: null, currency: own }]).tickers[0]!;
      expect(averageNativePrice(t, quoted, today[quoted]!)).toBeCloseTo(expected[i]!, 1);
      // Lo mismo que se anuncia al comprar más.
      const after = averageAfterBuy({ openLots: [], lastDate: '2026-01-01' }, quoted, today[quoted]!, { ...ops([buy])[0]!, currency: own });
      if (own === quoted || own === 'EUR' && i < 3) expect(after).toBeCloseTo(expected[i]!, 1);
    });
  });

  it.each([[100, 45.12, 4512.34], [37, 155.43, 5751.07]])('%d a %d, con el precio redondeado por el bróker y un total de %d, también es en euros', (shares, price, amountEur) => {
    const buy: OperationInput = { date: '2026-01-10', ticker: 'X', type: 'buy', shares, price, fees: 0, fxRate: 1, amountEur };
    const t = computeLedger(ops([buy]), [{ ticker: 'X', symbol: 'X', isin: null, currency: 'EUR' }]).tickers[0]!;
    expect(averageNativePrice(t, 'USD', 1.2)).toBeCloseTo(amountEur / shares * 1.2, 6);
  });
});
