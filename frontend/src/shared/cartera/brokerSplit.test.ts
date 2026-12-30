import { describe, expect, it } from 'vitest';
import { brokerShares, computeLedger, sharesAt } from './ledger.ts';
import { operationInputSchema, type Operation, type OperationInput } from './schemas.ts';

type Step = [type: OperationInput['type'], shares: number, broker: string | null, extra?: Partial<OperationInput>];
const day = (i: number) => new Date(Date.UTC(2020, 0, 1 + i)).toISOString().slice(0, 10);
const ISIN = 'IE00BK5BQT80';
/** A y A2 son el mismo fondo en dos bolsas; B, otro fondo. */
const instruments = [['A', ISIN], ['A2', ISIN], ['B', null]].map(([ticker, isin]) => ({ ticker: ticker!, symbol: ticker!, isin: isin!, kind: 'FUND' as const }));
const run = (steps: Step[]) => {
  const operations: Operation[] = steps.map(([type, shares, broker, extra], i) => ({
    id: i + 1, ...operationInputSchema.parse({
      date: day(i), ticker: 'A', type, broker, amountEur: type === 'split' || type === 'scrip' ? 0 : shares * 10, ...(type === 'split' ? { splitRatio: shares } : { shares }), ...extra,
    }),
  }));
  return { operations, ledger: computeLedger(operations, instruments) };
};
const T1 = { transferRef: 'T1' };
const two: Step[] = [['buy', 200, 'MyInvestor'], ['buy', 200, 'ING']];

describe('reparto por bróker: con todo vendido se empieza de cero', () => {
  it.each<[string, Step[], [string, number][]]>([
    ['todo vendido sin bróker y vuelta a comprar', [...two, ['sell', 400, null], ['buy', 50, 'ING']], [['ING', 50]]],
    ['todo vendido desde uno solo', [...two, ['sell', 400, 'ING'], ['buy', 50, 'ING']], [['ING', 50]]],
    ['cambio de bróker sin apuntar', [['buy', 100, 'ING'], ['sell', 100, 'DEGIRO'], ['buy', 50, 'DEGIRO']], [['DEGIRO', 50]]],
    ['cada uno lo suyo', [...two, ['sell', 200, 'ING'], ['sell', 200, 'MyInvestor'], ['buy', 5, null]], [['Sin bróker', 5]]],
    ['venta parcial sin bróker: sigue el reparto', [...two, ['sell', 100, null]], [['MyInvestor', 150], ['ING', 150]]],
    ['venta parcial desde el que no era', [['buy', 100, 'ING'], ['sell', 50, 'DEGIRO'], ['buy', 50, 'DEGIRO']], [['ING', 100]]],
    ['uno se queda a cero y el otro no', [...two, ['sell', 200, 'ING'], ['buy', 10, 'ING']], [['MyInvestor', 200], ['ING', 10]]],
    ['split y contrasplit', [...two, ['split', 2, null], ['sell', 800, null], ['buy', 30, 'ING'], ['split', 0.5, null]], [['ING', 15]]],
    ['scrip tras cerrar', [...two, ['sell', 400, null], ['scrip', 3, 'ING']], [['ING', 3]]],
    ['scrip en otro bróker', [['buy', 10, 'ING'], ['scrip', 2, 'MyInvestor']], [['ING', 10], ['MyInvestor', 2]]],
    ['dos bolsas: cerrar es quedarse sin ninguna de las dos', [['buy', 10, 'ING'], ['buy', 5, 'MyInvestor', { ticker: 'A2' }], ['sell', 10, 'ING'], ['sell', 5, null, { ticker: 'A2' }], ['buy', 4, 'MyInvestor', { ticker: 'A2' }]], [['MyInvestor', 4]]],
    ['traspaso de salida entero', [...two, ['transfer_out', 400, 'ING', T1], ['buy', 7, 'ING']], [['ING', 7]]],
    ['traspaso de salida parcial', [...two, ['transfer_out', 100, 'ING', T1]], [['MyInvestor', 200], ['ING', 100]]],
    ['traspaso de entrada tras cerrar', [['buy', 100, 'ING', { ticker: 'B' }], ...two, ['sell', 400, null], ['transfer_out', 100, 'ING', { ...T1, ticker: 'B' }], ['transfer_in', 80, 'ING', { ...T1, amountEur: 1000 }]], [['ING', 80]]],
  ])('%s', (_, steps, want) => {
    const { ledger } = run(steps);
    expect(ledger.issues).toEqual([]);
    expect(brokerShares(ledger.byTicker.get('A')!)).toEqual(want);
  });

  it('al azar: suma el total, nadie en negativo ni con lo que no compró desde el último cero, y el dinero no depende del bróker', () => {
    let seed = 7, closed = 0;
    const random = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
    const names = ['ING', 'MyInvestor', 'DEGIRO', null] as const;
    for (let round = 0; round < 300; round++) {
      const steps: Step[] = [];
      let held = 0, other = 0, ref = 0, owners = new Set<string>();
      for (let i = 0; i < 25; i++) {
        const broker = names[random(4)]!, name = broker ?? 'Sin bróker', kind = random(10), ticker = random(2) ? 'A' : 'A2', part = random(3) ? 1 + random(Math.max(1, held)) : held;
        if (kind < 4 || (!held && kind < 8)) { const n = 1 + random(40); steps.push(['buy', n, broker, { ticker }]); held += n; owners.add(name); }
        else if (kind < 7) { steps.push(['sell', part, broker, { ticker }]); held -= part; }
        else if (kind === 7) { steps.push(['transfer_out', part, broker, { ticker, transferRef: `T${++ref}` }], ['transfer_in', part, broker, { ticker: 'B', transferRef: `T${ref}` }]); held -= part; other += part; }
        else if (kind === 8 && held) { if (random(2)) { steps.push(['split', 2, null, { ticker }]); held *= 2; } else { const n = 1 + random(5); steps.push(['scrip', n, broker, { ticker }]); held += n; owners.add(name); } }
        else if (kind === 9 && other) { const n = 1 + random(other); steps.push(['transfer_out', n, broker, { ticker: 'B', transferRef: `T${++ref}` }], ['transfer_in', n, broker, { ticker, transferRef: `T${ref}` }]); held += n; other -= n; owners.add(name); }
        if (!held) { owners = new Set(); closed++; }
        const { ledger, operations } = run(steps), t = ledger.byTicker.get('A') ?? ledger.byTicker.get('A2');
        expect(ledger.issues).toEqual([]);
        if (!t) continue;
        const parts = brokerShares(t);
        expect(t.shares).toBeCloseTo(held, 6);
        expect(parts.reduce((s, [, n]) => s + n, 0)).toBeCloseTo(held, 6);
        for (const [b, n] of parts) {
          expect(n).toBeGreaterThan(0);
          expect([...owners]).toContain(b);
          expect(sharesAt(t, b)).toBeLessThanOrEqual(t.shares);
        }
        if (i < 24) continue;
        const money = (l: typeof ledger) => [l.sales.map((s) => [s.costEur, s.gainEur, s.computableEur]), l.tickers.map((x) => [x.costEur, x.taxCostEur, x.realizedEur, x.investedEur])];
        expect(money(ledger)).toEqual(money(computeLedger(operations.map((o) => ({ ...o, broker: null })), instruments)));
      }
    }
    expect(closed).toBeGreaterThan(300);
  });
});
