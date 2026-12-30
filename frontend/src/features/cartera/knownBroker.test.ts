import { describe, expect, it } from 'vitest';
import { knownBroker } from './knownBroker.ts';

describe('knownBroker', () => {
  it.each([
    ['degiro', ['DEGIRO', 'ING'], 'DEGIRO'],
    [' Degiro ', ['DEGIRO'], 'DEGIRO'],
    ['ing', [], 'ING'],
    ['Degiro', ['DEGIRO', 'Degiro'], 'Degiro'],
    [' Renta 4 ', ['ING'], 'Renta 4'],
    ['  ', ['ING'], ''],
  ])('«%s» con %j es «%s»', (typed, brokers, name) => expect(knownBroker(typed, brokers)).toBe(name));
});
