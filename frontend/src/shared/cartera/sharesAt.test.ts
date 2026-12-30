import { describe, expect, it } from 'vitest';
import { sharesAt } from './ledger.ts';

describe('sharesAt: lo que se puede vender o traspasar desde un bróker', () => {
  it.each([
    ['varios brókeres', 150, { DEGIRO: 100, ING: 50 }, { DEGIRO: 100, ING: 50, '': 150, Otro: 150 }],
    ['una venta apuntada en el que no era', 90, { DEGIRO: 100, ING: 50, MyInvestor: -60 }, { DEGIRO: 60, ING: 30, MyInvestor: 90 }],
    ['nada en cartera', 0, {}, { ING: 0 }],
  ])('%s', (_, shares, sharesByBroker, want) => {
    for (const [broker, n] of Object.entries(want)) expect(sharesAt({ shares, sharesByBroker: sharesByBroker as Record<string, number> }, broker)).toBeCloseTo(n, 9);
  });
});
