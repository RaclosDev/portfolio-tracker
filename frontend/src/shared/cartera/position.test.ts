import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { localToday } from '../calc.ts';
import { computeLedger } from './ledger.ts';
import { positionOperations, positionStats } from './position.ts';
import { operationInputSchema, type Operation, type OperationInput } from './schemas.ts';

const ops = (inputs: OperationInput[]): Operation[] => inputs.map((input, index) => ({ id: index + 1, ...operationInputSchema.parse(input) }));

describe('ficha de una posición con dos tickers del mismo ISIN', () => {
  // El mismo ETF comprado en dos bolsas: 10 CHIP por 1.000 € y 10 SEMI por 1.200 €; hoy la posición vale 2.500 €.
  const instruments = ['CHIP', 'SEMI'].map((ticker) => ({ ticker, symbol: ticker, isin: 'IE00BMC38736' }));
  const operations = ops([
    { date: '2024-01-10', ticker: 'CHIP', type: 'buy', shares: 10, amountEur: 1000, fees: 2 },
    { date: '2024-01-10', ticker: 'SEMI', type: 'buy', shares: 10, amountEur: 1200, fees: 3 },
    { date: '2024-06-01', ticker: 'OTRO', type: 'buy', shares: 1, amountEur: 50 },
  ]);
  const ledger = computeLedger(operations, instruments);
  const t = ledger.byTicker.get('CHIP')!;

  it('las operaciones de la ficha son las de todos los tickers de la posición', () => {
    expect(t.members).toEqual(['CHIP', 'SEMI']);
    expect(positionOperations(operations, t, 'CHIP').map((o) => o.ticker)).toEqual(['CHIP', 'SEMI']);
    // Sin posición calculada (ticker recién creado), las del propio ticker.
    expect(positionOperations(operations, undefined, 'OTRO').map((o) => o.ticker)).toEqual(['OTRO']);
  });

  it('la TIR enfrenta el valor de la posición con todas sus compras, no solo con las de un ticker', () => {
    const today = '2025-01-09';
    const all = positionStats(t, positionOperations(operations, t, 'CHIP'), 2500, today);
    expect(all).toMatchObject({ buys: 2, feesEur: 5, tirAnnual: true });
    // −2.200 € hace un año contra +2.500 € hoy: +13,6 %.
    expect(all.tir).toBeCloseTo(2500 / 2200 - 1, 3);
    // Lo que salía antes, con las operaciones de un solo ticker: −1.000 € contra +2.500 €, un +150 %.
    const one = positionStats(t, operations.filter((o) => o.ticker === 'CHIP'), 2500, today);
    expect(one.tir).toBeCloseTo(1.5, 2);
  });
});

describe('ficha: TIR de periodos cortos', () => {
  const operations = ops([{ date: '2026-03-01', ticker: 'AAA', type: 'buy', shares: 10, amountEur: 1000 }]);
  const t = computeLedger(operations).byTicker.get('AAA')!;

  it('+7 % en 10 días se enseña como +7 % sin anualizar (antes, vacía)', () => {
    const st = positionStats(t, operations, 1070, '2026-03-11');
    expect(st.tirAnnual).toBe(false);
    expect(st.tir).toBeCloseTo(0.07, 9);
  });
});

describe('ficha: el día de hoy es el local', () => {
  beforeAll(() => {
    // Las 00:30 del 21 de diciembre en Madrid: en UTC todavía es el día 20.
    vi.stubEnv('TZ', 'Europe/Madrid');
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-20T23:30:00Z'));
  });
  afterAll(() => {
    vi.useRealTimers();
    vi.unstubAllEnvs();
  });

  it('una compra de hoy no queda después del valor de hoy', () => {
    // La compra se fecha como en el formulario, con el día local.
    const operations = ops([{ date: localToday(), ticker: 'AAA', type: 'buy', shares: 10, amountEur: 1000 }]);
    const t = computeLedger(operations).byTicker.get('AAA')!;
    const st = positionStats(t, operations, 1010);
    // Compra y valor son del mismo día: aún no hay rentabilidad que enseñar. Con el día de UTC el valor quedaba un
    // día antes que la compra y salía un −0,99 % con la posición ganando un 1 %.
    expect(st.tir).toBeNull();
  });

  it('con una compra anterior, la de hoy cuenta en su día', () => {
    const today = localToday();
    const operations = ops([
      { date: '2026-12-01', ticker: 'AAA', type: 'buy', shares: 10, amountEur: 1000 },
      { date: today, ticker: 'AAA', type: 'buy', shares: 10, amountEur: 1000 },
    ]);
    const t = computeLedger(operations).byTicker.get('AAA')!;
    const st = positionStats(t, operations, 2100);
    const days = Math.round((Date.parse(today) - Date.parse('2026-12-01')) / 86_400_000);
    // 1.000 € que se convierten en 1.100 € en esos días (los otros 1.000 € entran y se valoran el mismo día).
    expect(st.tir).toBeCloseTo(0.1, 6);
    expect(days).toBeGreaterThan(18);
  });
});
