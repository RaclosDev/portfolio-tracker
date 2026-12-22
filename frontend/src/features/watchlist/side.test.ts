import { describe, expect, it } from 'vitest';
import type { WatchlistRow } from '@/shared';
import { nearestGap } from './order.ts';
import { filterSide, hasOrder } from './side.ts';
import { filterRow } from './StatusFilter.tsx';

const row = (levels: number, sells: number, item: object = {}, metrics: object = {}) => ({
  item: { orderActive: false, sellOrderActive: false, ...item },
  metrics: { levels: Array(levels).fill({}), sellLevels: Array(sells).fill({}), status: 'far', sellStatus: 'near', ...metrics },
}) as unknown as WatchlistRow;

describe('lado de la lista: compra o venta', () => {
  it('cada lado enseña los valores con precio u orden de ese lado, y los que tienen los dos salen en ambos', () => {
    expect([row(1, 0), row(0, 1), row(1, 1), row(0, 0)].map(filterSide('buy'))).toEqual([true, false, true, false]);
    expect([row(1, 0), row(0, 1), row(1, 1), row(0, 0)].map(filterSide('sell'))).toEqual([false, true, true, false]);
    expect(filterSide('all')(row(0, 0))).toBe(true);
    expect(filterSide('sell')(row(1, 0, { sellOrderActive: true }))).toBe(true);
  });

  it('el estado y las órdenes son los del lado que se mira', () => {
    expect(filterRow('near', 'sell')(row(1, 1))).toBe(true);
    expect(filterRow('near', 'buy')(row(1, 1))).toBe(false);
    expect(hasOrder(row(1, 1, { orderActive: true }), 'sell')).toBe(false);
    expect(hasOrder(row(1, 1, { orderActive: true }), 'all')).toBe(true);
  });

  it('ordena por lo que falta en ese lado', () => {
    const m = { nearestDistancePct: -0.1, sellNearestDistancePct: 0.02 };
    expect(nearestGap(m)).toBe(-0.02);
    expect(nearestGap(m, 'buy')).toBe(-0.1);
    expect(nearestGap({ nearestDistancePct: -0.1, sellNearestDistancePct: null }, 'sell')).toBeNull();
  });
});
