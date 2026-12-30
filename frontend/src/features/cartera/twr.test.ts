import { describe, expect, it } from 'vitest';
import type { PortfolioHistoryPoint } from '@/shared';
import { indexReturns, timeWeighted, versusIndex } from './twr.ts';

const pt = (date: string, valueEur: number | null, purchasesEur = 0, salesEur = 0, incomeEur = 0, startingValueEur = 1000): PortfolioHistoryPoint => ({
  date, valueEur, constantFxEur: null, fxEffectEur: null, startingValueEur, resultEur: null, purchasesEur, salesEur, incomeEur, missing: [],
});

describe('rentabilidad ponderada por tiempo', () => {
  it('una compra no cuenta como rentabilidad', () => {
    // 1000 → 1100 (+10 %); compra de 1100 → 2200; 2200 → 2420 (+10 %): TWR = 1,1 × 1,1 − 1 = 21 %
    const r = timeWeighted([pt('2026-01-01', 1100), pt('2026-01-02', 2200, 1100), pt('2026-01-03', 2420, 1100)]);
    expect(r[0]).toBeCloseTo(0.1);
    expect(r[1]).toBeCloseTo(0.1);
    expect(r[2]).toBeCloseTo(0.21);
  });

  it('los cobros suman y una venta no resta', () => {
    // 1000 → 1000 con 50 de dividendo (+5 %); venta de 500 → 500 (0 %)
    const r = timeWeighted([pt('2026-01-01', 1000, 0, 0, 50), pt('2026-01-02', 500, 0, 500, 50)]);
    expect(r[0]).toBeCloseTo(0.05);
    expect(r[1]).toBeCloseTo(0.05);
  });

  it('sin cartera al empezar, cuenta desde la primera compra', () => {
    const r = timeWeighted([pt('2026-01-01', 0, 0, 0, 0, 0), pt('2026-01-02', 1000, 1000, 0, 0, 0), pt('2026-01-03', 1050, 1000, 0, 0, 0)]);
    expect(r).toEqual([0, 0, expect.closeTo(0.05)]);
  });

  it('una aportación grande que cierra por debajo de lo pagado pesa sobre todo el dinero del día', () => {
    // Cartera de 1.000 € que no se mueve; compra de 10.000 € que cierra en 9.890 €: se pierden 110 € con 11.000 €
    // trabajando, un −1 %. Dividiendo solo entre los 1.000 € de ayer salía un −11 %.
    const r = timeWeighted([pt('2026-01-01', 1000), pt('2026-01-02', 10_890, 10_000)]);
    expect(r[0]).toBeCloseTo(0);
    expect(r[1]).toBeCloseTo(-110 / 11_000);
  });

  it('una rotación (vender un valor para comprar otro) no dobla la base', () => {
    // 1.000 € en cartera; se venden por 1.000 € y se compran 1.000 € de otro valor que cierra en 990 €: −1 %.
    const r = timeWeighted([pt('2026-01-01', 1000), pt('2026-01-02', 990, 1000, 1000)]);
    expect(r[1]).toBeCloseTo(-0.01);
  });

  it('la primera compra ya cuenta su propio día', () => {
    // Sin cartera la víspera: 10.000 € comprados que cierran en 9.890 € son un −1,1 %; luego +1 %.
    const r = timeWeighted([pt('2026-01-02', 9890, 10_000, 0, 0, 0), pt('2026-01-03', 9988.9, 10_000, 0, 0, 0)]);
    expect(r[0]).toBeCloseTo(-0.011);
    expect(r[1]).toBeCloseTo(0.989 * 1.01 - 1);
  });

  it('comprar y vender lo mismo en el día cuenta sobre lo comprado', () => {
    // Sin cartera: se compran 1.000 € y se venden por 1.010 € el mismo día.
    const r = timeWeighted([pt('2026-01-02', 0, 1000, 1010, 0, 0)]);
    expect(r[0]).toBeCloseTo(0.01);
  });

  it('un día sin precios no tiene cifra y el siguiente cuenta lo pasado en el hueco', () => {
    // 1.000 € → hueco con una compra de 1.000 € → 2.200 €: 200 € con 2.000 € trabajando, un +10 %.
    expect(timeWeighted([pt('2026-01-01', 1000), pt('2026-01-02', null, 1000), pt('2026-01-03', 2200, 1000)])).toEqual([0, null, expect.closeTo(0.1)]);
  });

  it('sin el valor de partida no hay cifra en todo el periodo, como en Resultado', () => {
    const late = (date: string, value: number | null) => ({ ...pt(date, value), startingValueEur: null });
    expect(timeWeighted([late('2026-01-01', null), late('2026-01-02', 1000), late('2026-01-03', 1100)])).toEqual([null, null, null]);
  });
});

describe('el índice en el periodo', () => {
  // Cinco años de subida: 50 → 100. La última vela, el 31 de diciembre.
  const candles = [{ t: '2022-01-03', c: 50 }, { t: '2026-12-30', c: 99 }, { t: '2026-12-31', c: 100 }];
  const on = (...dates: string[]) => dates.map((date) => ({ date }));

  it('sin velas dentro del periodo (1 y 2 de enero, fin de semana), no ha subido nada', () => {
    expect(indexReturns(candles, on('2027-01-01'))).toEqual([0]);
    expect(indexReturns(candles, on('2027-01-01', '2027-01-02'))).toEqual([0, 0]);
  });

  it('con la primera vela del año, cuenta desde el cierre del 31 de diciembre', () => {
    const r = indexReturns([...candles, { t: '2027-01-04', c: 102 }], on('2027-01-01', '2027-01-04'));
    expect(r).toEqual([0, expect.closeTo(0.02)]);
  });

  it('si el índice empieza dentro del periodo no hay cifra: contaría menos días que la cartera', () => {
    expect(indexReturns(candles, on('2022-01-02', '2022-01-03'))).toEqual([null, null]);
    expect(indexReturns([], on('2027-01-01'))).toEqual([null]);
  });
});

describe('la cartera frente al índice', () => {
  const candles = [{ t: '2025-12-31', c: 100 }, { t: '2026-01-02', c: 110 }, { t: '2026-01-05', c: 121 }];

  it('con un hueco en medio, los dos cuentan el periodo entero y ninguno tiene cifra en el hueco', () => {
    const r = versusIndex([pt('2026-01-01', 1000), pt('2026-01-02', null), pt('2026-01-05', 1210)], candles);
    expect(r).toEqual({ mine: [0, null, expect.closeTo(0.21)], index: [0, null, expect.closeTo(0.21)] });
  });

  it('un valor con precios solo desde mitad del periodo deja a los dos sin cifra', () => {
    const late = (date: string, value: number | null) => ({ ...pt(date, value), startingValueEur: null });
    const r = versusIndex([late('2026-01-01', null), late('2026-01-02', 1000), late('2026-01-05', 1010)], candles);
    expect(r).toEqual({ mine: [null, null, null], index: [null, null, null] });
  });

  it('sin las velas del índice, la cartera se sigue viendo', () => {
    expect(versusIndex([pt('2026-01-01', 1100)], [])).toEqual({ mine: [expect.closeTo(0.1)], index: [null] });
  });
});
