import { describe, expect, it } from 'vitest';
import { operationInputSchema, type Operation, type OperationInput } from './schemas.ts';
import { simulateSale } from './simulate.ts';

const ops = (inputs: OperationInput[]): Operation[] => inputs.map((input, index) => ({ id: index + 1, ...operationInputSchema.parse(input) }));
const buy = (date: string, shares: number, amountEur: number, ticker = 'X'): OperationInput => ({ date, ticker, type: 'buy', shares, amountEur });
const sell = (date: string, shares: number, amountEur: number, ticker = 'X'): OperationInput => ({ date, ticker, type: 'sell', shares, amountEur });
const run = (inputs: OperationInput[], shares: number, proceedsEur: number, kind?: 'FUND', date = '2026-12-22') =>
  simulateSale({ operations: ops(inputs), instruments: [{ ticker: 'X', symbol: null, isin: null, kind }], ticker: 'X', shares, proceedsEur, date });

describe('¿y si vendo?', () => {
  it('vende primero lo más antiguo y paga por tramos sobre lo que ya llevaba el año', () => {
    const r = run([buy('2024-01-10', 10, 1000), buy('2025-01-10', 10, 3000), buy('2023-01-10', 1, 100, 'Y'), sell('2026-03-01', 1, 5600, 'Y')], 10, 2000)!;
    expect(r.sale.gainEur).toBe(1000);
    // 5.500 € ya ganados: 500 al 19 % y 500 al 21 %.
    expect(r.taxEur).toBeCloseTo(500 * 0.19 + 500 * 0.21, 2);
    expect(r.netEur).toBeCloseTo(1800, 2);
    expect(r).toMatchObject({ sharesLeft: 10, offsetEur: 0, pendingLossEur: 0, repurchaseUntil: null, fundWithholdingEur: 0 });
  });

  it('la ganancia que se compensa con pérdidas de años anteriores no paga', () => {
    const r = run([buy('2024-01-10', 10, 1000), buy('2023-01-10', 1, 700, 'Y'), sell('2025-03-01', 1, 100, 'Y')], 10, 2000)!;
    expect(r.offsetEur).toBe(600);
    expect(r.taxEur).toBeCloseTo(400 * 0.19, 2);
  });

  it('una pérdida baja el impuesto del año, y lo que sobra queda pendiente', () => {
    const r = run([buy('2024-01-10', 10, 2000), buy('2023-01-10', 1, 100, 'Y'), sell('2026-03-01', 1, 400, 'Y')], 10, 1000)!;
    expect(r.taxEur).toBeCloseTo(-300 * 0.19, 2);
    expect(r.netEur).toBeCloseTo(1057, 2);
    expect(r.pendingLossEur).toBe(700);
    expect(r.repurchaseUntil).toBe('2027-02-22');
  });

  it('avisa de la pérdida que aplazan las compras recientes', () => {
    const r = run([buy('2024-01-10', 10, 2000), buy('2026-12-01', 5, 500)], 10, 1000)!;
    expect(r.sale.deferredLossEur).toBe(500);
    expect(r.pendingLossEur).toBe(500);
  });

  it('en un fondo, la gestora retiene el 19 % y el plazo de recompra es de un año', () => {
    expect(run([buy('2024-01-10', 10, 1000)], 5, 1000, 'FUND')!.fundWithholdingEur).toBe(95);
    expect(run([buy('2024-01-10', 10, 1000)], 5, 100, 'FUND')!.repurchaseUntil).toBe('2027-12-22');
  });

  it('no toca el registro y no admite vender más de lo que hay', () => {
    const operations = ops([buy('2024-01-10', 10, 1000)]);
    const args = { operations, instruments: [], ticker: 'X', proceedsEur: 100, date: '2026-12-22' };
    expect(simulateSale({ ...args, shares: 11 })).toBeNull();
    expect(simulateSale({ ...args, shares: 0 })).toBeNull();
    expect(simulateSale({ ...args, shares: 10 })!.sharesLeft).toBe(0);
    expect(operations).toHaveLength(1);
  });
});
