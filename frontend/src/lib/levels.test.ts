import { describe, expect, it } from 'vitest';
import { levelDone, shiftLevels } from './levels.ts';

describe('shiftLevels', () => {
  it('quita el nivel comprado (el más cercano a la orden) y sube los demás', () => {
    expect(shiftLevels([61, 55, 50], 61.2)).toEqual([55, 50]);
    expect(shiftLevels([61, 55, 50], 55)).toEqual([61, 50]);
    expect(shiftLevels([61], 60)).toEqual([]);
    expect(shiftLevels([], 10)).toEqual([]);
  });

  it('en la venta quita el nivel al que ha llegado, aunque el siguiente quede más cerca', () => {
    expect(shiftLevels([12, 14], 12, 'sell')).toEqual([14]);
    expect(shiftLevels([12, 14], 13.5, 'sell')).toEqual([14]);
    expect(shiftLevels([12, 13], 13.5, 'sell')).toEqual([12]);
  });

  it('sin ninguno cumplido no se quita nada: seguían pendientes', () => {
    expect(shiftLevels([15, 18], 12, 'sell')).toEqual([15, 18]);
    expect(shiftLevels([61], 64)).toEqual([61]);
  });
});

describe('levelDone', () => {
  it('compra al bajar hasta el nivel y venta al subir, con un 1 % de margen', () => {
    expect(levelDone(10, 9.8, 'buy')).toBe(true);
    expect(levelDone(10, 10.05, 'buy')).toBe(true);
    expect(levelDone(10, 11, 'buy')).toBe(false);
    expect(levelDone(10, 10.5, 'sell')).toBe(true);
    expect(levelDone(10, 9.95, 'sell')).toBe(true);
    expect(levelDone(10, 9, 'sell')).toBe(false);
  });
});
