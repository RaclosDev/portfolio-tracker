import { describe, expect, it } from 'vitest';
import { groupResults } from './groupResults.ts';
import { companyOf, myMatches } from './myMatches.ts';

const v = (symbol: string, name: string, isin: string | null = null) => ({ symbol, name, exchange: null, type: null, isin });
const mine = [v('SAN.MC', 'Banco Santander, S.A.', 'ES0113900J37'), v('SANO.MC', 'Otra'), v('TEF.MC', 'Telefónica'), v('AAPL', 'Apple Inc.', 'US0378331005')];
const symbols = (q: string) => myMatches(q, mine).map((r) => r.symbol);

describe('myMatches', () => {
  it('por ticker, por cualquier palabra del nombre y sin tildes', () => {
    expect(symbols('san')).toEqual(['SAN.MC', 'SANO.MC']);
    expect(symbols('telefonica')).toEqual(['TEF.MC']);
    expect(symbols('banco sant')).toEqual(['SAN.MC']);
    expect(symbols('santander')).toEqual(['SAN.MC']);
    expect(symbols('US0378331005')).toEqual(['AAPL']);
  });

  it('nada con una letra ni con lo que solo lo contiene por dentro', () => {
    expect(symbols('s')).toEqual([]);
    // «TE» es otro valor; solo con el ticker entero.
    expect(symbols('te')).toEqual([]);
    expect(symbols('ander')).toEqual([]);
  });

  it('no repite el mismo valor de la lista y de la cartera', () => {
    expect(myMatches('aapl', [...mine, v('AAPL', 'Apple')])).toHaveLength(1);
  });

  it('se junta con su empresa por ticker, por ISIN o por sus bolsas', () => {
    const [apple] = groupResults('apple', [{ ...v('AAPL', 'Apple Inc.'), type: 'EQUITY' }], [], () => []);
    expect(companyOf(mine[3]!, [apple!], () => [])).toBe(apple);
    const [san] = groupResults('santander', [], [{ isin: 'ES0113900J37', name: 'Banco Santander', type: 'EQUITY' }], () => []);
    expect(companyOf(mine[0]!, [san!], () => [])).toBe(san);
    expect(companyOf(mine[2]!, [san!], () => ['TEF.MC'])).toBe(san);
    expect(companyOf(mine[2]!, [san!], () => [])).toBeUndefined();
  });
});
