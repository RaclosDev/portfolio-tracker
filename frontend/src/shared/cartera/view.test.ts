import { describe, expect, it } from 'vitest';
import { computeLedger } from './ledger.ts';
import { operationInputSchema, type Operation, type OperationInput } from './schemas.ts';
import { dayLabel, shownReturn, valueCartera, xirr } from './view.ts';

const ops = (inputs: OperationInput[]): Operation[] => inputs.map((input, index) => ({ id: index + 1, ...operationInputSchema.parse(input) }));

describe('TIR en periodos cortos', () => {
  it('encuentra la TIR anual aunque pase del +1000 %: +7 % en 10 días', () => {
    const rate = xirr([{ date: '2026-03-01', amount: -1000 }, { date: '2026-03-11', amount: 1070 }]);
    // 1,07^(365/10) − 1: un 1.081 % anual. Antes, fuera del intervalo de búsqueda: null y la rentabilidad salía vacía.
    expect(rate).toBeCloseTo(1.07 ** 36.5 - 1, 6);
    expect(shownReturn(rate, 10)).toEqual({ value: expect.closeTo(0.07, 9), annual: false });
  });

  it('también por debajo del −99 % anual: −12 % en 10 días', () => {
    const rate = xirr([{ date: '2026-03-01', amount: -1000 }, { date: '2026-03-11', amount: 880 }]);
    expect(rate).toBeCloseTo(0.88 ** 36.5 - 1, 9);
    expect(shownReturn(rate, 10).value).toBeCloseTo(-0.12, 9);
  });

  it('un día: +7 % de ayer a hoy', () => {
    const rate = xirr([{ date: '2026-03-01', amount: -1000 }, { date: '2026-03-02', amount: 1070 }]);
    expect(shownReturn(rate, 1).value).toBeCloseTo(0.07, 9);
  });

  it('dentro del intervalo de siempre da exactamente lo mismo que antes', () => {
    // La búsqueda anterior (bisección entre −99 % y +1000 % anual), tal cual estaba.
    const before = (flows: { date: string; amount: number }[]) => {
      const t0 = Date.parse(flows.reduce((a, f) => (f.date < a ? f.date : a), flows[0]!.date));
      const years = flows.map((f) => (Date.parse(f.date) - t0) / 86_400_000 / 365);
      const npv = (r: number) => flows.reduce((sum, f, i) => sum + f.amount / (1 + r) ** years[i]!, 0);
      let lo = -0.99;
      let hi = 10;
      let fLo = npv(lo);
      if (fLo * npv(hi) > 0) return null;
      for (let i = 0; i < 200; i++) {
        const mid = (lo + hi) / 2;
        const fMid = npv(mid);
        if (Math.abs(fMid) < 1e-7) return mid;
        if (fLo * fMid < 0) hi = mid;
        else {
          lo = mid;
          fLo = fMid;
        }
      }
      return (lo + hi) / 2;
    };
    const cases = [
      [{ date: '2025-01-01', amount: -100 }, { date: '2026-01-01', amount: 110 }],
      [{ date: '2025-01-01', amount: -100 }, { date: '2025-07-02', amount: 50 }, { date: '2026-01-01', amount: 62 }],
      [{ date: '2019-05-20', amount: -5000 }, { date: '2021-02-03', amount: -2500 }, { date: '2022-11-30', amount: 1800 }, { date: '2026-03-11', amount: 4100 }],
      [{ date: '2026-01-01', amount: -1000 }, { date: '2026-03-11', amount: 1040 }],
    ];
    for (const flows of cases) {
      expect(before(flows)).not.toBeNull();
      expect(xirr(flows)).toBe(before(flows));
    }
    expect(xirr(cases[0]!)).toBeCloseTo(0.1, 6);
  });

  it('sin tiempo entre los flujos o sin signos distintos no hay TIR', () => {
    expect(xirr([{ date: '2026-03-01', amount: -1000 }, { date: '2026-03-01', amount: 1070 }])).toBeNull();
    expect(xirr([{ date: '2026-03-01', amount: -1000 }, { date: '2026-03-11', amount: -5 }])).toBeNull();
  });
});

describe('qué TIR se enseña', () => {
  it('con un año o más, la anual; con menos, la del periodo sin anualizar', () => {
    expect(shownReturn(0.1, 365)).toEqual({ value: 0.1, annual: true });
    expect(shownReturn(0.21, 730)).toEqual({ value: 0.21, annual: true });
    expect(shownReturn(0.21, 182).value).toBeCloseTo(1.21 ** (182 / 365) - 1, 12);
    expect(shownReturn(null, 10)).toEqual({ value: null, annual: false });
  });

  it('una cifra fuera de −99 %…+1000 % no se enseña', () => {
    // Dos años de historia con 10 € y casi todo el dinero metido hace 10 días: la TIR anual sale en miles por cien.
    const rate = xirr([{ date: '2024-03-11', amount: -10 }, { date: '2026-03-01', amount: -10_000 }, { date: '2026-03-11', amount: 12_512.5 }]);
    expect(rate).toBeGreaterThan(10);
    expect(shownReturn(rate, 730)).toEqual({ value: null, annual: true });
    expect(shownReturn(10, 365).value).toBe(10);
    expect(shownReturn(-0.995, 365).value).toBeNull();
  });
});

describe('TIR del resumen de la cartera', () => {
  const summary = (inputs: OperationInput[], price: number, today: string) => valueCartera({
    ledger: computeLedger(ops(inputs)),
    instruments: [{ ticker: 'AAA', symbol: 'AAA', name: null, sector: null, currency: 'EUR', isin: null, notes: null, kind: null }],
    quotes: { AAA: { symbol: 'AAA', price, currency: 'EUR' } as never },
    fx: {},
    today,
  }).summary;

  it('una cartera de 10 días con +7 % lleva su TIR (antes, vacía)', () => {
    const s = summary([{ date: '2026-03-01', ticker: 'AAA', type: 'buy', shares: 10, amountEur: 1000 }], 107, '2026-03-11');
    expect(s.flowDays).toBe(10);
    // El resumen la enseña sin anualizar: (1 + TIR)^(días/365) − 1.
    expect((1 + s.xirr!) ** (s.flowDays! / 365) - 1).toBeCloseTo(0.07, 9);
  });

  it('con más de un año, una TIR anual disparatada sigue sin enseñarse', () => {
    const s = summary([
      { date: '2024-03-11', ticker: 'AAA', type: 'buy', shares: 0.1, amountEur: 10 },
      { date: '2026-03-01', ticker: 'AAA', type: 'buy', shares: 100, amountEur: 10_000 },
    ], 125, '2026-03-11');
    expect(s.flowDays).toBe(730);
    expect(s.xirr).toBeNull();
  });
});

describe('P2-7: última sesión', () => {
  const FRI = '2026-12-18T16:35:00Z';
  const day = (inputs: OperationInput[], quote: object, today: string) => {
    const r = valueCartera({
      ledger: computeLedger(ops(inputs)),
      instruments: [{ ticker: 'AAA', symbol: 'AAA', name: null, sector: null, currency: 'EUR', isin: null, notes: null, kind: null }],
      quotes: { AAA: { symbol: 'AAA', price: 10.1, previousClose: 9, currency: 'EUR', stale: false, ...quote } as never },
      fx: {},
      today,
    });
    return r.summary.dayChangeEur;
  };
  const bought = (date: string, shares = 100, amountEur = 1000): OperationInput => ({ date, ticker: 'AAA', type: 'buy', shares, amountEur });

  it('comprado el viernes a 10 y cerrado a 10,10: +10 € el viernes, el fin de semana, un festivo y el lunes antes de abrir', () => {
    // Antes, desde el sábado: 100 × (10,10 − 9) = +110 €.
    for (const today of ['2026-12-18', '2026-12-19', '2026-12-20', '2026-12-21'])
      expect(day([bought('2026-12-18')], { priceTime: FRI, marketState: 'CLOSED' }, today), today).toBe(10);
    expect(day([bought('2026-12-18')], { priceTime: FRI, marketState: 'PRE', extPrice: 11 }, '2026-12-21')).toBe(10);
  });

  it('con la bolsa abierta el lunes, la compra del viernes ya cuenta desde el cierre anterior', () => {
    expect(day([bought('2026-12-18')], { price: 10.3, previousClose: 10.1, priceTime: '2026-12-21T09:00:00Z', marketState: 'REGULAR' }, '2026-12-21')).toBe(20);
  });

  it('lo comprado después de la sesión del precio no suma nada de esa sesión', () => {
    // 50 de antes (+55 €) y 100 apuntadas el lunes con el precio aún del viernes.
    expect(day([bought('2026-01-05', 50, 400), bought('2026-12-21')], { priceTime: FRI }, '2026-12-21')).toBe(55);
  });

  it('un fondo usa la fecha de su valor liquidativo, y sin fecha del precio se toma hoy', () => {
    expect(day([bought('2026-12-17')], { asOf: '2026-12-17' }, '2026-12-21')).toBe(10);
    expect(day([bought('2026-12-21')], {}, '2026-12-21')).toBe(10);
  });
});

describe('383h: «Hoy» solo si todo lo que suma es de hoy', () => {
  const row = (quote: object | null, dayChangeEur: number | null = 5) => ({ quote, dayChangeEur }) as never;
  const TODAY = '2026-12-29';
  const madrid = row({ price: 7, priceTime: '2026-12-29T09:00:00Z' });
  const nvidia = row({ price: 131, priceTime: '2026-12-28T21:00:00Z' });

  it('por la mañana, con EE. UU. aún en la sesión de ayer, no es de hoy; con su bolsa abierta, sí', () => {
    expect(dayLabel([madrid, nvidia], TODAY)).toBe('Última sesión');
    expect(dayLabel([madrid], TODAY)).toBe('Hoy');
    expect(dayLabel([nvidia], TODAY)).toBe('Última sesión');
    expect(dayLabel([madrid, row({ price: 131, priceTime: '2026-12-29T15:00:00Z' })], TODAY)).toBe('Hoy');
  });

  it('un fondo con el valor liquidativo de otro día tampoco es de hoy', () => {
    expect(dayLabel([madrid, row({ price: 60, asOf: '2026-12-28' })], TODAY)).toBe('Última sesión');
  });

  it('lo que no tiene variación no cuenta, y un precio sin fecha se toma por el de hoy', () => {
    expect(dayLabel([madrid, row({ price: 131, priceTime: '2026-12-28T21:00:00Z' }, null), row(null, null)], TODAY)).toBe('Hoy');
    expect(dayLabel([row({ price: 7 })], TODAY)).toBe('Hoy');
    expect(dayLabel([], TODAY)).toBe('Última sesión');
  });
});
