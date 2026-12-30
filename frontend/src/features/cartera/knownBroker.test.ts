import { describe, expect, it } from 'vitest';
import { brokerNames, knownBroker } from './knownBroker.ts';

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

it('brokerNames: las filas de un archivo, con los brókeres que ya hay y entre sí', () => {
  const name = brokerNames(['DEGIRO', 'Renta 4', 'renta 4', 'DEGIRO']);
  expect(['degiro', 'Trade Republic', 'TRADE REPUBLIC', 'renta 4', 'Renta 4', 'RENTA 4', 'ing'].map(name))
    .toEqual(['DEGIRO', 'Trade Republic', 'Trade Republic', 'renta 4', 'Renta 4', 'Renta 4', 'ING']);
});
