/**
 * Paridad con el servidor: los mismos casos (paridad.json) los calcula también ParityTest.java con Ledger, Metrics y
 * Money. El navegador hace las cuentas completas; el servidor valida el registro antes de guardarlo y vigila los
 * niveles. Si los dos se separan, el servidor rechaza lo que el navegador acepta o avisa de otra cosa.
 */
import { describe, expect, it } from 'vitest';
import { pct } from '../../lib/format.ts';
import { computeMetrics, levelStatus, roundUpShares, sellLevelStatus } from '../calc.ts';
import { DEFAULT_SETTINGS } from '../defaults.ts';
import type { Item, Quote } from '../types.ts';
import { computeLedger, type LedgerInstrument } from './ledger.ts';
import { cents, formatNumber } from './money.ts';
import { operationInputSchema, type Operation, type OperationInput } from './schemas.ts';
import casos from './paridad.json';

type Num = number | null;

describe('paridad con el servidor: céntimos', () => {
  it.each(casos.cents)('cents(%s) = %s', (x, want) => {
    expect(cents(x!)).toBe(want);
  });
});

describe('paridad con el servidor: números en español', () => {
  it.each(casos.format)('formatNumber(%s) = %s', (x, want) => {
    expect(formatNumber(x as number)).toBe(want);
  });
});

describe('paridad con el servidor: acciones a comprar', () => {
  it.each(casos.roundUpShares)('roundUpShares(%s) = %s', (x, want) => {
    // Math.ceil(-0,000000001) es -0 en JavaScript y 0 en Java: el mismo número (+ 0 quita el signo).
    expect(roundUpShares(x!) + 0).toBe(want);
  });
});

describe('paridad con el servidor: el tramo es el del % que se ve', () => {
  it.each(casos.tramos)('%s a %s con el precio en %s', (side, level, price, bands, shown, want) => {
    const [l, p, [veryNear, near, far]] = [level as number, price as number, bands as [number, number, number]];
    expect((side === 'sell' ? sellLevelStatus : levelStatus)(l, p, { veryNear, near, far })).toBe(want);
    expect(pct(Math.abs((l - p) / p)).replace(/^\+|,0/g, '')).toBe(`${shown}\u00a0%`);
  });
});

const close = (got: Num, want: Num) => {
  if (want == null) expect(got).toBeNull();
  else expect(got).toBeCloseTo(want, 9);
};

describe('paridad con el servidor: métricas de una fila', () => {
  it.each(casos.metrics)('$name', (c) => {
    const item = { ...c.item, buyPrices: c.item.buyPrices } as unknown as Item;
    const quote = c.price == null ? null : ({ price: c.price } as Quote);
    const m = computeMetrics({
      item,
      quote,
      targets: c.targetMean == null ? null : { mean: c.targetMean } as never,
      fxRate: c.fxRate,
      settings: { ...DEFAULT_SETTINGS, defaultInvest: c.defaultInvest, bands: c.bands },
      today: c.today,
    });
    const e = c.expect;
    expect(m.levels.map((l) => l.status)).toEqual(e.levels);
    expect(m.status).toBe(e.status);
    close(m.nearestDistancePct, e.nearestDistancePct);
    close(m.sharesCalc, e.sharesCalc);
    expect(m.shares).toBe(e.shares);
    close(m.entryPrice, e.entryPrice);
    close(m.netNative, e.netNative);
    close(m.netBase, e.netBase);
    close(m.diffBase, e.diffBase);
    close(m.upsideBrokerPct, e.upsideBrokerPct);
    close(m.upsideConsensusPct, e.upsideConsensusPct);
    expect(m.orderDaysLeft).toBe(e.orderDaysLeft);
    expect(m.orderExpired).toBe(e.orderExpired);
    // Venta: solo en los casos que la traen.
    if ('sellLevels' in e) {
      expect(m.sellLevels.map((l) => l.status)).toEqual(e.sellLevels);
      expect(m.sellStatus).toBe(e.sellStatus);
      close(m.sellNearestDistancePct, e.sellNearestDistancePct ?? null);
      expect(m.sellOrderDaysLeft).toBe(e.sellOrderDaysLeft);
      expect(m.sellOrderExpired).toBe(e.sellOrderExpired);
    }
  });
});

describe('paridad con el servidor: registro de operaciones', () => {
  it.each(casos.ledger)('$name', (c) => {
    const ops: Operation[] = c.operations.map(({ id, ...o }) => ({ id, ...operationInputSchema.parse(o as OperationInput) }));
    const ledger = computeLedger(ops, c.instruments as LedgerInstrument[]);
    expect(ledger.tickers.map((t) => ({ ticker: t.ticker, isin: t.isin, members: t.members, shares: t.shares })))
      .toEqual(c.expect.positions.map((p) => ({ ...p, shares: expect.closeTo(p.shares, 9) })));
    expect(ledger.issues.map(({ opId, ticker, message }) => ({ opId, ticker, message }))).toEqual(c.expect.issues);
    expect(Object.fromEntries(ledger.income.map((i) => [String(i.id), i.econEur]))).toEqual(c.expect.income);
  });
});
