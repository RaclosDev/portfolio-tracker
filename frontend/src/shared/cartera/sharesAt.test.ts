import { describe, expect, it } from 'vitest';
import { sharesAt } from './ledger.ts';

describe('sharesAt: lo que se puede vender o traspasar desde un bróker', () => {
  it.each([
    ['varios brókeres', 150, { DEGIRO: 100, ING: 50 }, { DEGIRO: 100, ING: 50, '': 150, Otro: 150 }],
    ['una venta apuntada en el que no era', 90, { DEGIRO: 100, ING: 50, MyInvestor: -60 }, { DEGIRO: 90, ING: 50, MyInvestor: 90 }],
    ['una venta sin bróker', 140, { DEGIRO: 100, ING: 50, 'Sin bróker': -10 }, { DEGIRO: 100, ING: 50, '': 140, Otro: 140 }],
    ['más vendidas sin bróker que las que quedan', 10, { DEGIRO: 60, ING: 50, 'Sin bróker': -100 }, { DEGIRO: 10, ING: 10, '': 10 }],
    ['un bróker a cero', 50, { DEGIRO: 0, ING: 50 }, { DEGIRO: 50, ING: 50 }],
    ['nada en cartera', 0, {}, { ING: 0 }],
  ])('%s', (_, shares, sharesByBroker, want) => {
    for (const [broker, n] of Object.entries(want)) expect(sharesAt({ shares, sharesByBroker: sharesByBroker as Record<string, number> }, broker)).toBe(n);
  });
});
