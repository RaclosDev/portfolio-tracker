import { describe, expect, it } from 'vitest';
import { expectedPayments, forecastDividends, type HoldingDividends } from './dividends.ts';
import type { HoldingRow } from './view.ts';

const today = '2026-12-22';
const data = (dividends: [string, number][], exDividend: string | null = null): HoldingDividends =>
  ({ dividends: dividends.map(([date, amount]) => ({ date, amount })), exDividend, stale: false });

describe('pagos esperados', () => {
  it('lleva a dentro de un año lo pagado en el último', () => {
    expect(expectedPayments(data([['2025-05-04', 0.1], ['2025-11-03', 0.1], ['2026-05-04', 0.12], ['2026-11-02', 0.13]]), today)).toEqual([
      { date: '2027-05-04', amount: 0.12, confirmed: false },
      { date: '2027-11-02', amount: 0.13, confirmed: false },
    ]);
  });

  it('no cuenta dos veces el pago anual que este año cayó antes', () => {
    expect(expectedPayments(data([['2025-12-28', 1], ['2026-12-20', 1.1]]), today)).toEqual([{ date: '2027-12-20', amount: 1.1, confirmed: false }]);
  });

  it('el pago que ya tocaba se espera para hoy, y si falta desde hace más no se espera', () => {
    expect(expectedPayments(data([['2025-12-15', 1]]), today)).toEqual([{ date: today, amount: 1, confirmed: false }]);
    expect(expectedPayments(data([['2025-11-15', 1]]), today)).toEqual([]);
  });

  it('la fecha anunciada sustituye a la estimada más cercana, con el último importe conocido', () => {
    const r = expectedPayments(data([['2026-02-10', 0.5], ['2026-05-10', 0.5], ['2026-08-10', 0.5], ['2026-11-10', 0.55]], '2027-02-08'), today);
    expect(r.map((p) => p.date)).toEqual(['2027-02-08', '2027-05-10', '2027-08-10', '2027-11-10']);
    expect(r[0]).toEqual({ date: '2027-02-08', amount: 0.5, confirmed: true });
  });

  it('una fecha ex ya pagada no se repite', () => {
    expect(expectedPayments(data([['2026-11-10', 1]], '2026-11-10'), today)).toHaveLength(1);
  });

  it('un valor que paga cada mes da doce pagos', () => {
    const monthly: [string, number][] = Array.from({ length: 24 }, (_, i) => [new Date(Date.UTC(2025, i, 10)).toISOString().slice(0, 10), 0.2]);
    expect(expectedPayments(data(monthly), today)).toHaveLength(12);
  });
});

const row = (ticker: string, shares: number, fxRate: number | null, valueEur: number | null, costEur: number): HoldingRow =>
  ({ ticker, name: ticker, currency: 'USD', fxRate, valueEur, instrument: { ticker }, ledger: { shares, costEur } }) as unknown as HoldingRow;

describe('previsión de la cartera', () => {
  it('suma por mes en euros, separa lo confirmado y calcula la rentabilidad', () => {
    const r = forecastDividends([row('A', 100, 1.25, 1000, 800), row('B', 10, 1, 500, 400)], {
      A: data([['2026-03-05', 0.25], ['2026-09-05', 0.25]], '2027-03-08'),
      B: data([['2026-03-20', 1]]),
    }, today);
    expect(r.totalEur).toBe(50);
    expect(r.months).toHaveLength(13);
    expect(r.months.find((m) => m.month === '2027-03')).toEqual({ month: '2027-03', confirmedEur: 20, estimatedEur: 10 });
    expect(r.holdings[0]).toMatchObject({ payments: 2, yearEur: 40, yield: 0.04, yieldOnCost: 0.05 });
    expect(r.expected.map((e) => e.ticker)).toEqual(['A', 'B', 'A']);
  });

  it('sin cambio de divisa no suma y lo dice; sin dividendos no aparece', () => {
    const r = forecastDividends([row('A', 100, null, null, 800), row('B', 1, 1, 10, 10)], { A: data([['2026-03-05', 1]]), B: data([]) }, today);
    expect(r).toMatchObject({ totalEur: 0, missingFx: ['A'] });
    expect(r.holdings).toHaveLength(1);
  });
});
