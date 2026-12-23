import { describe, expect, it } from 'vitest';
import { computeMetrics, daysBetween, levelStatus, roundUpShares, sellLevelStatus } from './calc.ts';
import { DEFAULT_SETTINGS } from './defaults.ts';
import type { Item, Quote } from './types.ts';

const item = (over: Partial<Item> = {}): Item => ({
  id: 1,
  listId: 1,
  symbol: 'MCD',
  ticker: null,
  isin: null,
  name: null,
  buyPrices: [212.5, 196],
  brokerTarget: null,
  brokerName: null,
  investAmount: 2500,
  sharesOverride: 14,
  orderActive: false,
  orderPrice: null,
  orderUntil: null,
  sellPrices: [],
  sellOrderActive: false,
  sellOrderPrice: null,
  sellOrderUntil: null,
  notes: null,
  mutedUntil: null,
  createdAt: '',
  updatedAt: '',
  ...over,
});
const quote = (price: number): Quote => ({
  symbol: 'MCD',
  name: null,
  currency: 'USD',
  price,
  changePct: 0,
  previousClose: null,
  low52: null,
  high52: null,
  quoteType: null,
  exchange: null,
  marketState: null,
  fetchedAt: '',
  stale: false,
});
const base = { targets: null, settings: DEFAULT_SETTINGS, today: '2026-11-07' };

describe('levelStatus', () => {
  it('clasifica en los cinco tramos (5 · 10 · 20 % por defecto)', () => {
    const b = DEFAULT_SETTINGS.bands;
    expect(levelStatus(10, 9.9, b)).toBe('reached');
    expect(levelStatus(10, 10.4, b)).toBe('veryNear'); // falta caer 3,8 %
    expect(levelStatus(10, 11, b)).toBe('near'); // 9,1 %
    expect(levelStatus(10, 12, b)).toBe('far'); // 16,7 %
    expect(levelStatus(10, 12.5, b)).toBe('far'); // 20 % justo
    expect(levelStatus(10, 13, b)).toBe('veryFar'); // 23 %
    expect(levelStatus(10, null, b)).toBe('unknown');
  });

  it('tolera límites desordenados sin saltarse tramos', () => {
    expect(levelStatus(10, 11, { veryNear: 12, near: 5, far: 8 })).toBe('veryNear');
    expect(levelStatus(10, 12, { veryNear: 5, near: 25, far: 8 })).toBe('near');
  });
});

describe('computeMetrics', () => {
  it('reproduce el cálculo del Excel para un valor en USD (MCD)', () => {
    const m = computeMetrics({ ...base, item: item(), quote: quote(276.47), fxRate: 1.1143 });
    expect(m.levels[0]!.distancePct).toBeCloseTo(-0.23138, 4);
    expect(m.levels[1]!.distancePct).toBeCloseTo(-0.29106, 4);
    expect(m.sharesCalc).toBeCloseTo(13.1094, 3);
    expect(m.netNative).toBe(2975);
    expect(m.netBase).toBeCloseTo(2975 / 1.1143, 4);
    expect(m.diffBase).toBeCloseTo((14 * (276.47 - 212.5)) / 1.1143, 4);
    expect(m.nearestDistancePct).toBeCloseTo(-0.23138, 4);
  });

  it('las criptomonedas se compran en fracciones, sin pasarse del importe', () => {
    const btc = { ...quote(61234.56), quoteType: 'CRYPTOCURRENCY' };
    const m = computeMetrics({ ...base, item: item({ sharesOverride: null, investAmount: 2500, buyPrices: [55000] }), quote: btc, fxRate: 1 });
    expect(m.shares).toBe(0.04545454);
    expect(m.netBase).toBeCloseTo(2500, 2);
  });

  it('un índice o una divisa no se compran', () => {
    for (const quoteType of ['INDEX', 'CURRENCY']) {
      const m = computeMetrics({ ...base, item: item({ sharesOverride: null }), quote: { ...quote(300), quoteType }, fxRate: 1 });
      expect([m.sharesCalc, m.shares, m.netBase, m.diffBase]).toEqual([null, null, null, null]);
    }
  });

  it('sin niveles de compra no rompe', () => {
    const m = computeMetrics({
      ...base,
      item: item({ sharesOverride: null, buyPrices: [] }),
      quote: quote(10),
      fxRate: 1,
    });
    expect(m.sharesCalc).toBeNull();
    expect(m.shares).toBeNull();
    expect(m.status).toBe('unknown');
  });

  it('usa el precio de la orden activa y calcula días restantes', () => {
    const m = computeMetrics({
      ...base,
      item: item({ orderActive: true, orderPrice: 64.2, orderUntil: '2026-11-30', sharesOverride: null }),
      quote: quote(68.6),
      fxRate: 1,
    });
    expect(m.entryPrice).toBe(64.2);
    expect(m.shares).toBe(39); // 38,94 → siempre hacia arriba
    expect(m.orderDaysLeft).toBe(23);
    expect(m.orderExpired).toBe(false);
  });

  it('marca alcanzado si el precio cae por debajo de un nivel', () => {
    const m = computeMetrics({ ...base, item: item(), quote: quote(210), fxRate: 1 });
    expect(m.status).toBe('reached');
    expect(m.nearestDistancePct).toBe(0);
  });
});

describe('roundUpShares', () => {
  it('redondea siempre a la unidad superior', () => {
    expect(roundUpShares(294.12)).toBe(295);
    expect(roundUpShares(13.01)).toBe(14);
  });
  it('no añade una acción si el cálculo es exacto (aunque haya error de coma flotante)', () => {
    expect(roundUpShares(200)).toBe(200);
    expect(roundUpShares(200.0000000000001)).toBe(200);
  });
});

describe('daysBetween', () => {
  it('cuenta días naturales', () => expect(daysBetween('2026-11-07', '2026-11-06')).toBe(-1));
});

describe('venta', () => {
  const bands = DEFAULT_SETTINGS.bands;
  it('el nivel de venta se alcanza al subir, con los mismos tramos', () => {
    expect(sellLevelStatus(10, 10, bands)).toBe('reached');
    expect(sellLevelStatus(10, 12, bands)).toBe('reached');
    expect(sellLevelStatus(10, 9.8, bands)).toBe('veryNear');
    expect(sellLevelStatus(10, 9.2, bands)).toBe('near');
    expect(sellLevelStatus(10, 5, bands)).toBe('veryFar');
    expect(sellLevelStatus(10, null, bands)).toBe('unknown');
  });

  it('calcula los niveles y la orden de venta de la fila', () => {
    const m = computeMetrics({
      item: item({ buyPrices: [], sellPrices: [11, 12.8], sellOrderActive: true, sellOrderPrice: 12, sellOrderUntil: '2026-12-24' }),
      quote: { price: 10.8 } as Quote,
      targets: null,
      fxRate: 1,
      settings: DEFAULT_SETTINGS,
      today: '2026-12-21',
    });
    expect(m.sellLevels.map((l) => l.status)).toEqual(['veryNear', 'far']);
    expect(m.sellStatus).toBe('veryNear');
    expect(m.sellNearestDistancePct).toBeCloseTo(0.2 / 10.8, 12);
    expect(m.sellOrderDaysLeft).toBe(3);
    expect(m.sellOrderExpired).toBe(false);
    expect(m.status).toBe('unknown');
  });
});
