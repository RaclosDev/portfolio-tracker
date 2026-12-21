import { describe, expect, it } from 'vitest';
import { nextLevels, sellStatusName } from './sell.ts';

describe('nextLevels', () => {
  it('cambia, añade y quita sin dejar huecos', () => {
    expect(nextLevels([10, 9], 0, 11)).toEqual([11, 9]);
    expect(nextLevels([10], 1, 12)).toEqual([10, 12]);
    expect(nextLevels([10, 9, 8], 1, null)).toEqual([10, 8]);
    // Añadir la tercera sin tener la segunda: queda en la segunda, no como hueco (null) que el servidor rechaza.
    expect(nextLevels([10], 2, 12)).toEqual([10, 12]);
    expect(nextLevels([], 1, 12)).toEqual([12]);
  });

  it('como mucho tres', () => {
    expect(nextLevels([10, 9, 8], 3, 7)).toEqual([10, 9, 8]);
  });
});

describe('sellStatusName', () => {
  it('«En zona de venta» en vez de «En zona», el resto con los nombres de Ajustes', () => {
    expect(sellStatusName('reached', { reached: 'En zona', veryNear: 'Muy cerca' })).toBe('En zona de venta');
    expect(sellStatusName('veryNear', { reached: 'En zona', veryNear: 'Muy cerca' })).toBe('Muy cerca');
  });
});
