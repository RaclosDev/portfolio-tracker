import { afterEach, describe, expect, it, vi } from 'vitest';
import { avgPrice, consensusDate, decimals, firstInvalidNumber, parseDecimal, price, qty, shortMoney } from './format.ts';
import CASES from '../../../backend/src/test/resources/precios.json?raw';
import { HIDDEN } from './privacy.ts';

describe('parseDecimal', () => {
  it('lo que se teclea: el punto es decimal y la coma también', () => {
    expect(parseDecimal('8,5')).toBe(8.5);
    expect(parseDecimal('8.5')).toBe(8.5);
    expect(parseDecimal('1.234,5')).toBe(1234.5);
    expect(parseDecimal('1,234.5')).toBe(1234.5);
    expect(parseDecimal('')).toBeNull();
  });

  it('lo que se teclea: un punto y tres cifras siguen siendo decimales (precios y participaciones los llevan)', () => {
    // Con el teclado numérico, 2.485 es un precio de 2,485 €, no 2.485 €; por eso «1.500» tecleado es 1,5.
    expect(parseDecimal('2.485')).toBe(2.485);
    expect(parseDecimal('1.500')).toBe(1.5);
    // Con la coma decimal detrás ya no hay duda: el punto es de miles.
    expect(parseDecimal('1.500,00')).toBe(1500);
  });

  it('en ficheros, «1.500» son mil quinientos y no uno con cinco', () => {
    expect(parseDecimal('1.500', { thousandsDot: true })).toBe(1500);
    expect(parseDecimal('12.500', { thousandsDot: true })).toBe(12500);
    expect(parseDecimal('1.234.567', { thousandsDot: true })).toBe(1234567);
    expect(parseDecimal('-2.500,25', { thousandsDot: true })).toBe(-2500.25);
  });

  it('en ficheros, lo que no tiene forma de miles sigue siendo decimal', () => {
    expect(parseDecimal('0.500', { thousandsDot: true })).toBe(0.5);
    expect(parseDecimal('1.5', { thousandsDot: true })).toBe(1.5);
    expect(parseDecimal('12.34', { thousandsDot: true })).toBe(12.34);
    expect(parseDecimal('1,5', { thousandsDot: true })).toBe(1.5);
  });
});

describe('firstInvalidNumber', () => {
  it('devuelve el primer texto que no es un número positivo', () => {
    expect(firstInvalidNumber(['45,2', '', '  ', '8.5'])).toBeNull();
    expect(firstInvalidNumber(['45,2', '45,2 USD'])).toBe('45,2 USD');
    expect(firstInvalidNumber(['abc', '0'])).toBe('abc');
    expect(firstInvalidNumber(['0'])).toBe('0');
  });
});

describe('consensusDate', () => {
  const now = Date.parse('2026-12-22T10:00:00Z');
  it('solo dice la fecha si el consenso lleva más de dos días sin renovarse', () => {
    expect(consensusDate('2026-12-21T10:00:00.000Z', now)).toBeNull();
    expect(consensusDate('2026-12-14T08:00:00.000Z', now)).toBe('dato del 14/12/26');
    expect(consensusDate(null, now)).toBeNull();
  });
});

describe('shortMoney', () => {
  const text = (v: number | null, o?: { cents?: number }) => shortMoney(v, o).replace(/\s/g, ' ');
  afterEach(() => vi.resetModules());
  it('quita los céntimos desde 10.000 € y abrevia desde el millón', () => {
    expect(text(9999.5)).toBe('9.999,50 €');
    expect(text(-300000)).toBe('-300.000 €');
    expect(text(2_790_000)).toBe('2,79 M€');
    expect(text(-1_250_000)).toBe('-1,25 M€');
    expect(text(999_999.7)).toBe('1 M€');
    expect(text(59449.05, { cents: 100_000 })).toBe('59.449,05 €');
    expect(text(null)).toBe('–');
  });
  it('en modo privado no enseña nada', async () => {
    vi.resetModules();
    vi.stubGlobal('document', { documentElement: { classList: { toggle: () => undefined } } });
    const { setPrivate } = await import('./privacy.ts');
    const fresh = await import('./format.ts');
    setPrivate(true);
    expect(fresh.shortMoney(2_790_000)).toBe(HIDDEN);
    vi.unstubAllGlobals();
  });
});

it('un precio ínfimo enseña tres cifras, igual que en los avisos', () => {
  expect(price(0.0000111)).toBe('0,0000111');
  expect(price(0.0000004)).toBe('0,0000004');
  expect(avgPrice(0.0000111333)).toBe('0,0000111');
  expect(avgPrice(6.828444)).toBe('6,828');
  expect(decimals(22.790000915527344)).toBe(2);
  expect(decimals(20.345)).toBe(3);
  expect(decimals(1200)).toBe(0);
  expect(decimals(0)).toBe(0);
});

it.each([
  // Siete u ocho decimales: enteras, sin ceros de relleno ni el ruido de sumar.
  [0.05123456, '0,05123456'], [0.051234560000000005, '0,05123456'], [0.0012345, '0,0012345'], [6.4516129, '6,4516129'], [1234.00000001, '1.234,00000001'], [0.00000123, '0,00000123'],
  // Hasta seis, y lo que sale de una división: como siempre.
  [100, '100'], [1234.5, '1.234,5'], [12.3456, '12,3456'], [61.47599999999999, '61,476'], [5.800000000000001, '5,8'], [10.123456, '10,12346'], [22.22222222222222, '22,22222'], [1 / 3, '0,333333'], [0, '0'],
] as const)('acciones: %s se lee «%s»', (v, text) => expect(qty(v)).toBe(text));

/* Los mismos casos los pasa `PriceAlertRulesTest.java`: un precio se escribe igual en la ficha y en los avisos. */
it('los precios se escriben como en los avisos del servidor', () => {
  const cases = JSON.parse(CASES) as Record<'precio' | 'calculado', [number, string | null, string][]>;
  for (const [v, currency, text] of cases.precio) expect(price(v, currency).replace(/\s/g, ' ')).toBe(text);
  for (const [v, currency, text] of cases.calculado) expect(avgPrice(v, currency).replace(/\s/g, ' ')).toBe(text);
});
