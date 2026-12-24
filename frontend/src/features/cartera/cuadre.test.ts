import { computeExposure, instrumentInputSchema, operationInputSchema, readCash, wealthByBroker, type CarteraView, type OperationInput, type Quote } from '@/shared';
import { describe, expect, it } from 'vitest';
import { buildModel, filterModel, heldCount, type CarteraModel } from './model.ts';
import { mixSlices } from './mixSlices.ts';

const base: OperationInput[] = [
  { date: '2025-01-10', ticker: 'SAN', type: 'buy', shares: 7, amountEur: 33.33, broker: 'ING' },
  { date: '2025-01-11', ticker: 'SAN', type: 'buy', shares: 3, amountEur: 15, broker: 'Otro' },
  { date: '2025-02-10', ticker: 'SAN', type: 'dividend', amountEur: 2, broker: 'ING' },
  { date: '2025-01-10', ticker: 'TEF', type: 'buy', shares: 10, amountEur: 40, broker: 'ING' },
  { date: '2025-03-10', ticker: 'TEF', type: 'sell', shares: 10, amountEur: 35, broker: 'ING' },
  { date: '2025-01-10', ticker: 'FC', type: 'buy', shares: 100, amountEur: 1000, broker: 'ING' },
  { date: '2025-05-10', ticker: 'FC', type: 'sell', shares: 10, amountEur: 130, broker: 'ING' },
];
const out = (shares: number, amountEur: number): OperationInput => ({ date: '2026-12-20', ticker: 'FC', type: 'transfer_out', shares, amountEur, transferRef: 'T' });
const model = (more: OperationInput[]) => buildModel({
  operations: [...base, ...more].map((o, i) => ({ id: i + 1, ...operationInputSchema.parse(o) })),
  instruments: [['SAN', 'EQUITY'], ['TEF', 'EQUITY'], ['FC', 'FUND']].map(([ticker, kind]) => instrumentInputSchema.parse({ ticker, symbol: ticker, name: ticker, kind })),
  quotes: Object.fromEntries([['SAN', 8.333], ['TEF', 3], ['FC', 15]].map(([symbol, price]) => [symbol, { symbol, price, currency: 'EUR' } as Quote])),
  fx: {},
} as unknown as CarteraView);

const sum = (xs: (number | null)[]) => xs.reduce<number>((s, x) => s + (x ?? 0), 0);
/** Lo mismo contado de todas las maneras en que sale en pantalla. */
function squares(m: CarteraModel) {
  const { open, transit, closed, summary: s } = m.valuation;
  const held = [...open, ...transit];
  expect(sum([...held.map((r) => r.historicEur), ...closed.map((r) => r.totalEur)])).toBeCloseTo(s.totalEur, 6);
  expect(sum(held.map((r) => r.valueEur))).toBeCloseTo(s.valueEur, 6);
  expect(sum(held.map((r) => r.ledger.costEur))).toBeCloseTo(s.costEur, 6);
  expect(sum(held.map((r) => r.unrealizedEur))).toBeCloseTo(s.unrealizedEur, 6);
  expect(sum([...held, ...closed].map((r) => r.ledger.investedEur))).toBeCloseTo(s.boughtEur, 6);
  for (const id of ['valor', 'sector', 'broker', 'divisa'] as const) expect(sum(mixSlices(m, id).map((x) => x.value)), id).toBeCloseTo(s.valueEur, 6);
  const brokers = wealthByBroker({ open, operations: m.view.operations, ledger: m.ledger, cash: readCash({}), today: '2026-12-24' });
  expect(sum(brokers.map((b) => b.stocksEur)) + m.ledger.inTransitEur).toBeCloseTo(s.valueEur, 6);
  const exposure = computeExposure(open, {}, transit);
  expect(exposure.totalEur).toBeCloseTo(s.valueEur, 6);
  expect(sum(exposure.rows.map((r) => r.totalEur)) + exposure.restEur).toBeCloseTo(s.valueEur, 6);
}

describe('las cifras de la cartera cuadran entre sí', () => {
  const cases: [string, OperationInput[]][] = [['sin traspaso', []], ['traspaso total en camino', [out(90, 1350)]], ['traspaso parcial en camino', [out(40, 600)]]];
  for (const [name, more] of cases) {
    it(name, () => {
      const full = model(more);
      squares(full);
      for (const only of ['FC', 'SAN', 'TEF']) squares(filterModel(full, (t) => t.ticker === only));
      expect(mixSlices(full, 'valor').some((s) => s.label === 'Traspaso en camino')).toBe(more.length > 0);
    });
  }

  it('el fondo que sale entero sigue siendo tuyo hasta que llega: ni cerrado ni dos veces', () => {
    const m = model([out(90, 1350)]);
    // Coste 900, vale 1.350 y ya había ganado 30 con una venta.
    expect(m.valuation.transit).toMatchObject([{ ticker: 'FC', valueEur: 1350, unrealizedEur: 450, historicEur: 480, historicPct: 0.48 }]);
    expect(m.valuation.closed.map((r) => r.ticker)).toEqual(['TEF']);
    expect(heldCount(m.valuation)).toBe(2);
    expect(m.names.get('FC')).toBe('FC');
    expect(filterModel(m, (t) => t.ticker === 'FC').valuation.transit[0]!.weight).toBeCloseTo(1350 / m.valuation.summary.valueEur, 9);
  });

  it('si queda parte, lo vendido va con el fondo y lo que viaja solo lleva lo suyo', () => {
    const m = model([out(40, 600)]);
    expect(m.valuation.open.find((r) => r.ticker === 'FC')).toMatchObject({ valueEur: 750, historicEur: 280 });
    expect(m.valuation.transit).toMatchObject([{ valueEur: 600, historicEur: 200, historicPct: 0.5 }]);
    expect(heldCount(m.valuation)).toBe(2);
  });
});
