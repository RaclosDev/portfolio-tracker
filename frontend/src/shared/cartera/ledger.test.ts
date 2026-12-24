import { describe, expect, it } from 'vitest';
import { addMonths, averageNativePrice, computeLedger, sortOperations, withKinds } from './ledger.ts';
import { operationInputSchema, type Operation, type OperationInput } from './schemas.ts';
import { brokerWithholdsInSpain, computeTaxYears, savingsBrackets, savingsTax, treatyRate } from './tax.ts';
import { valueCartera, xirr } from './view.ts';

let nextId = 1;
const op = (o: OperationInput): Operation => ({ id: nextId++, ...operationInputSchema.parse(o) });
const buy = (date: string, ticker: string, shares: number, amountEur: number, extra: Partial<OperationInput> = {}) =>
  op({ date, ticker, type: 'buy', shares, amountEur, ...extra });
const sell = (date: string, ticker: string, shares: number, amountEur: number, extra: Partial<OperationInput> = {}) =>
  op({ date, ticker, type: 'sell', shares, amountEur, ...extra });
const r2 = (n: number) => Math.round(n * 100) / 100;

describe('addMonths', () => {
  it('suma y resta meses ajustando al último día', () => {
    expect(addMonths('2026-06-12', 2)).toBe('2026-08-12');
    expect(addMonths('2026-01-15', -2)).toBe('2025-11-15');
    expect(addMonths('2026-12-31', 2)).toBe('2027-02-28');
  });
});

describe('FIFO', () => {
  it('vende primero las acciones más antiguas y calcula el resultado', () => {
    const l = computeLedger([
      buy('2020-01-10', 'AAA', 100, 1000),
      buy('2021-01-10', 'AAA', 100, 2000),
      sell('2022-05-01', 'AAA', 150, 3300),
    ]);
    const t = l.byTicker.get('AAA')!;
    const sale = t.sales[0]!;
    expect(sale.matches.map((m) => [m.shares, r2(m.costEur)])).toEqual([
      [100, 1000],
      [50, 1000],
    ]);
    expect(r2(sale.gainEur)).toBe(1300);
    expect(t.shares).toBe(50);
    expect(r2(t.costEur)).toBe(1000);
    expect(t.closedLots).toHaveLength(1);
    expect(l.issues).toEqual([]);
  });

  it('avisa si se vende más de lo que hay', () => {
    const l = computeLedger([buy('2020-01-10', 'AAA', 10, 100), sell('2020-02-10', 'AAA', 20, 300)]);
    expect(l.issues).toHaveLength(1);
    expect(l.issues[0]!.message).toMatch(/solo hay 10/);
  });

  it('al vender más de lo que hay cuenta todo lo cobrado, y el resultado cuadra con la caja', () => {
    // 10 acciones compradas por 100 € y 20 vendidas por 300 €: falta una compra. Mientras se corrige, las 10 que
    // sobran salen a coste cero: 300 € − 100 € = 200 €, lo mismo que ha entrado menos lo que ha salido.
    const l = computeLedger([buy('2020-01-10', 'AAA', 10, 100), sell('2020-02-10', 'AAA', 20, 300)]);
    const t = l.byTicker.get('AAA')!;
    expect(t.sales[0]).toMatchObject({ shares: 20, proceedsEur: 300, costEur: 100, gainEur: 200 });
    expect(t.realizedEur).toBe(l.cashFlows.reduce((sum, f) => sum + f.amount, 0));
    expect(t.soldShares).toBe(10);
  });

  it('el mismo día procesa la compra antes que la venta', () => {
    const s = sell('2024-03-01', 'AAA', 10, 120);
    const b = buy('2024-03-01', 'AAA', 10, 100);
    expect(computeLedger([s, b]).issues).toEqual([]);
  });

  it('el «orden en el día» decide qué va antes entre operaciones de la misma fecha', () => {
    // Tenía 10 a 10 €; ese día vende 10 a 15 € (1.º) y recompra 10 a 12 € (2.º).
    const ops = [
      buy('2024-01-01', 'AAA', 10, 100),
      buy('2024-03-01', 'AAA', 10, 120, { dayOrder: 2 }),
      sell('2024-03-01', 'AAA', 10, 150, { dayOrder: 1 }),
    ];
    const t = computeLedger(ops).byTicker.get('AAA')!;
    expect(r2(t.sales[0]!.gainEur)).toBe(50); // vende el lote de 100 €, no el recién comprado
    expect(r2(t.costEur)).toBe(120);
    // Sin número, se aplica la regla por defecto: compra antes que venta (FIFO igual, el lote antiguo).
    expect(sortOperations(ops.map((o) => ({ ...o, dayOrder: null }))).map((o) => o.type)).toEqual(['buy', 'buy', 'sell']);
    expect(sortOperations(ops).map((o) => o.type)).toEqual(['buy', 'sell', 'buy']);
  });

  it('el FIFO es global aunque haya varios brókers', () => {
    const l = computeLedger([
      buy('2020-01-01', 'CASH', 100, 50, { broker: 'ING' }),
      buy('2021-01-01', 'CASH', 100, 70, { broker: 'MyInvestor' }),
      sell('2022-01-01', 'CASH', 100, 80, { broker: 'MyInvestor' }),
    ]);
    const t = l.byTicker.get('CASH')!;
    expect(t.sales[0]!.matches[0]!.lotId).toBe(t.closedLots[0]!.id);
    expect(r2(t.sales[0]!.gainEur)).toBe(30);
    expect(t.sharesByBroker).toEqual({ ING: 100 });
  });
});

describe('scrip, splits, primas y derechos', () => {
  it('reparte las acciones liberadas entre los lotes en proporción y conserva la antigüedad', () => {
    const l = computeLedger([
      buy('2020-01-01', 'TEF', 100, 1000),
      buy('2021-01-01', 'TEF', 300, 1200),
      op({ date: '2021-06-01', ticker: 'TEF', type: 'scrip', shares: 20, amountEur: 0 }),
    ]);
    const lots = l.byTicker.get('TEF')!.openLots;
    expect(lots.map((x) => x.shares)).toEqual([105, 315]);
    expect(lots.map((x) => x.date)).toEqual(['2020-01-01', '2021-01-01']);
    expect(r2(l.byTicker.get('TEF')!.costEur)).toBe(2200);
  });

  it('el scrip con lote (columna «Lote» del Excel) va entero a esa compra', () => {
    const l = computeLedger([
      op({ date: '2020-01-01', ticker: 'TEF', type: 'buy', shares: 100, amountEur: 1000, sourceRef: 1 }),
      op({ date: '2021-01-01', ticker: 'TEF', type: 'buy', shares: 300, amountEur: 1200, sourceRef: 5 }),
      op({ date: '2021-01-01', ticker: 'TEF', type: 'scrip', shares: 20, amountEur: 0, lotRef: 5 }),
      sell('2022-01-01', 'TEF', 100, 900),
    ]);
    const t = l.byTicker.get('TEF')!;
    // Se vende el primer lote entero (sin scrip): coste 1000.
    expect(r2(t.sales[0]!.costEur)).toBe(1000);
    expect(t.openLots.map((x) => x.shares)).toEqual([320]);
  });

  it('aplica los splits a los lotes abiertos', () => {
    const l = computeLedger([
      buy('2020-01-01', 'X', 10, 1000),
      op({ date: '2021-01-01', ticker: 'X', type: 'split', splitRatio: 4, amountEur: 0 }),
      sell('2022-01-01', 'X', 20, 600),
    ]);
    const t = l.byTicker.get('X')!;
    expect(t.shares).toBe(20);
    expect(r2(t.sales[0]!.gainEur)).toBe(100);
  });

  it('la prima de emisión reduce el coste fiscal y el exceso es rendimiento', () => {
    const l = computeLedger([
      buy('2020-01-01', 'COL', 10, 100),
      op({ date: '2021-01-01', ticker: 'COL', type: 'issue_premium', amountEur: 30 }),
      op({ date: '2022-01-01', ticker: 'COL', type: 'issue_premium', amountEur: 90 }),
    ]);
    const t = l.byTicker.get('COL')!;
    expect(r2(t.taxCostEur)).toBe(0);
    expect(r2(t.costEur)).toBe(100);
    expect(l.income.map((i) => [r2(i.costReductionEur), r2(i.rcmEur)])).toEqual([
      [30, 0],
      [70, 20],
    ]);
    expect(r2(t.otherIncomeEur)).toBe(120);
  });

  it('la prima de emisión se reparte por acción y no por coste, y el exceso de cada lote es rendimiento', () => {
    const l = computeLedger([
      buy('2020-01-01', 'COL', 10, 10),
      buy('2020-06-01', 'COL', 10, 200),
      op({ date: '2021-01-01', ticker: 'COL', type: 'issue_premium', amountEur: 60 }),
    ]);
    const t = l.byTicker.get('COL')!;
    expect(t.openLots.map((x) => r2(x.taxCostEur))).toEqual([0, 170]);
    expect(l.income.map((i) => [r2(i.costReductionEur), r2(i.rcmEur)])).toEqual([[40, 20]]);
  });

  it('la prima de emisión resta lo mismo por acción a lotes de distinto coste', () => {
    const l = computeLedger([
      buy('2020-01-01', 'COL', 10, 100),
      buy('2020-06-01', 'COL', 10, 300),
      op({ date: '2021-01-01', ticker: 'COL', type: 'issue_premium', amountEur: 20 }),
    ]);
    const t = l.byTicker.get('COL')!;
    expect(t.openLots.map((x) => r2(x.taxCostEur))).toEqual([90, 290]);
    expect(l.income.map((i) => [r2(i.costReductionEur), r2(i.rcmEur)])).toEqual([[20, 0]]);
  });

  it('la venta de derechos es ganancia desde 2017 y reducía el coste antes', () => {
    const l = computeLedger([
      buy('2015-01-01', 'REP', 10, 100),
      op({ date: '2016-06-01', ticker: 'REP', type: 'rights_sale', amountEur: 5 }),
      op({ date: '2021-01-07', ticker: 'REP', type: 'rights_sale', amountEur: 0, fees: 6.24 }),
    ]);
    const [old, recent] = l.income;
    expect(r2(old!.costReductionEur)).toBe(5);
    expect(r2(recent!.gainEur)).toBe(-6.24);
    expect(r2(l.byTicker.get('REP')!.taxCostEur)).toBe(95);
  });
});

describe('regla de los dos meses', () => {
  it('aplaza la pérdida si se recompra en los dos meses siguientes y la integra al vender', () => {
    const l = computeLedger([
      buy('2026-01-10', 'CLNX', 100, 3000),
      sell('2026-06-12', 'CLNX', 100, 2500),
      buy('2026-07-08', 'CLNX', 100, 2400),
      sell('2026-10-30', 'CLNX', 100, 2600),
    ]);
    const [first, second] = l.byTicker.get('CLNX')!.sales;
    expect(r2(first!.taxGainEur)).toBe(-500);
    expect(r2(first!.deferredLossEur)).toBe(500);
    expect(r2(first!.computableEur)).toBe(0);
    expect(r2(second!.releasedLossEur)).toBe(500);
    expect(r2(second!.computableEur)).toBe(-300);
    // El resultado económico no cambia.
    expect(r2(first!.gainEur + second!.gainEur)).toBe(-300);
  });

  it('una misma recompra posterior no aplaza dos pérdidas', () => {
    const l = computeLedger([
      buy('2025-12-01', 'X', 100, 2000),
      sell('2026-03-02', 'X', 50, 800),
      sell('2026-03-03', 'X', 50, 800),
      buy('2026-03-10', 'X', 50, 700),
    ]);
    const [a, b] = l.sales;
    expect(r2(a!.deferredLossEur)).toBe(200);
    expect(r2(b!.deferredLossEur)).toBe(0);
    expect(r2(b!.computableEur)).toBe(-200);
    expect(r2(l.byTicker.get('X')!.openLots[0]!.deferredLossEur)).toBe(200);
  });

  it('una misma compra anterior no aplaza dos pérdidas', () => {
    const l = computeLedger([
      buy('2025-12-01', 'Y', 100, 2000),
      buy('2026-02-20', 'Y', 50, 1000),
      sell('2026-03-02', 'Y', 50, 800),
      sell('2026-03-03', 'Y', 50, 800),
    ]);
    const [a, b] = l.sales;
    expect(r2(a!.deferredLossEur)).toBe(200);
    expect(r2(b!.deferredLossEur)).toBe(0);
  });

  it('cuenta las compras de los dos meses anteriores que siguen en cartera (solo en proporción)', () => {
    const l = computeLedger([
      buy('2026-01-02', 'FDR', 100, 2000),
      buy('2026-05-13', 'FDR', 50, 900),
      sell('2026-06-11', 'FDR', 100, 1800),
    ]);
    const sale = l.sales[0]!;
    expect(r2(sale.taxGainEur)).toBe(-200);
    expect(r2(sale.deferredLossEur)).toBe(100);
    expect(r2(sale.computableEur)).toBe(-100);
  });

  it('no aplica si la recompra es más tarde de dos meses', () => {
    const l = computeLedger([
      buy('2026-01-10', 'X', 10, 100),
      sell('2026-03-01', 'X', 10, 80),
      buy('2026-05-02', 'X', 10, 80),
    ]);
    expect(l.sales[0]!.deferredLossEur).toBe(0);
  });

  it('límites exactos: el mismo día dos meses antes y dos meses después sí cuentan; un día más, no', () => {
    const back = (buyDate: string) =>
      computeLedger([buy('2026-01-02', 'B', 100, 2000), buy(buyDate, 'B', 50, 900), sell('2026-06-12', 'B', 100, 1800)]).sales[0]!.deferredLossEur;
    expect(r2(back('2026-04-12'))).toBe(100);
    expect(back('2026-04-11')).toBe(0);
    const fwd = (buyDate: string) =>
      computeLedger([buy('2026-01-10', 'F', 100, 3000), sell('2026-06-12', 'F', 100, 2500), buy(buyDate, 'F', 100, 2400)]).sales[0]!.deferredLossEur;
    expect(r2(fwd('2026-08-12'))).toBe(500);
    expect(fwd('2026-08-13')).toBe(0);
  });

  describe('plazo según el tipo de valor (art. 33.5.f y g)', () => {
    const fundOf = (ticker: string) => [{ ticker, symbol: ticker, isin: null, kind: 'FUND' as const }];
    // Pérdida de 20 € el 1/3/2026 y recompra posterior de las mismas participaciones.
    const rebuy = (rebuyDate: string, instruments: Parameters<typeof computeLedger>[1]) =>
      computeLedger([buy('2026-01-10', 'F', 10, 100), sell('2026-03-01', 'F', 10, 80), buy(rebuyDate, 'F', 10, 80)], instruments).sales[0]!.deferredLossEur;

    it('en un fondo la recompra cuenta hasta un año después, con el límite exacto', () => {
      expect(r2(rebuy('2026-12-01', fundOf('F')))).toBe(20);
      expect(r2(rebuy('2027-03-01', fundOf('F')))).toBe(20);
      expect(rebuy('2027-03-02', fundOf('F'))).toBe(0);
    });

    it('en una acción o un ETF sigue siendo de dos meses', () => {
      expect(rebuy('2026-12-01', [])).toBe(0);
      expect(rebuy('2026-12-01', [{ ticker: 'F', symbol: 'F', isin: null, kind: 'ETF' }])).toBe(0);
      expect(r2(rebuy('2026-04-30', []))).toBe(20);
    });

    it('en un fondo la compra de hasta un año antes también aplaza la pérdida', () => {
      const back = (buyDate: string) =>
        computeLedger([buy('2025-02-01', 'F', 100, 2000), buy(buyDate, 'F', 50, 900), sell('2026-03-01', 'F', 100, 1800)], fundOf('F')).sales[0]!.deferredLossEur;
      expect(r2(back('2025-03-01'))).toBe(100);
      expect(back('2025-02-28')).toBe(0);
    });

    it('sin tipo, un ISIN a secas no hace fondo a un valor; el código de Morningstar sí (C2)', () => {
      // IE00B4L5Y983 es el iShares Core MSCI World, un ETF: antes pasaba por fondo y la recompra contaba un año.
      expect(rebuy('2026-12-01', [{ ticker: 'F', symbol: 'IE00B4L5Y983', isin: null }])).toBe(0);
      expect(r2(rebuy('2026-12-01', [{ ticker: 'F', symbol: '0P00016YQ5.F', isin: null }]))).toBe(20);
    });

    it('manda el tipo guardado en el valor, por encima de la cotización y de la deducción (C2)', () => {
      const quotes = { 'IE00B4L5Y983': { quoteType: 'ETF' } };
      const stored = (kind: 'FUND' | 'ETF' | null) => withKinds([{ ticker: 'F', symbol: 'IE00B4L5Y983', isin: null, name: null, sector: null, currency: 'EUR', notes: null, kind }], quotes);
      expect(r2(rebuy('2026-12-01', stored('FUND')))).toBe(20);
      expect(rebuy('2026-12-01', stored('ETF'))).toBe(0);
      expect(rebuy('2026-12-01', stored(null))).toBe(0);
      expect(stored(null)[0]!.kindSource).toBe('quote');
    });
  });

  it('addMonths ajusta al último día del mes y cruza de año', () => {
    expect(addMonths('2026-12-31', 2)).toBe('2027-02-28');
    expect(addMonths('2027-12-31', 2)).toBe('2028-02-29');
    expect(addMonths('2026-01-31', -2)).toBe('2025-11-30');
    expect(addMonths('2026-03-31', -2)).toBe('2026-01-31');
  });
});

describe('Renta', () => {
  it('escala del ahorro', () => {
    expect(savingsTax(6000)).toBeCloseTo(1140);
    expect(savingsTax(10_000)).toBeCloseTo(1140 + 840);
  });

  it('usa la escala de cada año: una base de 10.000 € da 2.030 € en 2015', () => {
    expect(savingsTax(10_000, 2015)).toBeCloseTo(2030);
    expect(savingsTax(10_000, 2007)).toBeCloseTo(1800);
    expect(savingsTax(10_000, 2010)).toBeCloseTo(1980);
    expect(savingsTax(10_000, 2013)).toBeCloseTo(2260);
    expect(savingsTax(10_000, 2018)).toBeCloseTo(1980);
    expect(savingsTax(250_000, 2021)).toBeCloseTo(57_880);
    expect(savingsTax(350_000, 2023)).toBeCloseTo(85_880);
    expect(savingsTax(350_000, 2025)).toBeCloseTo(86_880);
    // Sin año se usa la escala vigente, y un año futuro mantiene la última.
    expect(savingsTax(350_000)).toBeCloseTo(86_880);
    expect(savingsTax(350_000, 2031)).toBeCloseTo(86_880);
    expect(savingsBrackets(2015)).toHaveLength(3);
  });

  it('la cuota estimada de cada informe anual usa la escala de su año', () => {
    const l = computeLedger([buy('2014-01-01', 'H', 10, 1000), sell('2015-06-01', 'H', 10, 11_000)]);
    const y = computeTaxYears(l, 2015).find((x) => x.year === 2015)!;
    expect(r2(y.taxBase)).toBe(10_000);
    expect(r2(y.taxEstimate)).toBe(2030);
    const l2 = computeLedger([buy('2024-01-01', 'H', 10, 1000), sell('2025-06-01', 'H', 10, 11_000)]);
    expect(r2(computeTaxYears(l2, 2025).find((x) => x.year === 2025)!.taxEstimate)).toBe(1980);
  });

  it('en 2013 y 2014 lo vendido con un año o menos va a la base general, no a la del ahorro', () => {
    const l = computeLedger([buy('2012-01-01', 'S', 10, 1000), buy('2013-03-01', 'S', 10, 1000), sell('2013-09-01', 'S', 15, 3000)]);
    const y = computeTaxYears(l, 2013).find((x) => x.year === 2013)!;
    // 10 acciones de 2012: +1.000 € al ahorro. 5 de 2013 (menos de un año): +500 € a la base general.
    expect(r2(y.gpBalance)).toBe(1000);
    expect(r2(y.shortTermBalance)).toBe(500);
    expect(r2(y.gpBase)).toBe(1000);
    expect(r2(y.taxEstimate)).toBe(210);
    // La misma venta en 2015 ya iba entera a la base del ahorro.
    const l15 = computeLedger([buy('2014-01-01', 'S', 10, 1000), buy('2015-03-01', 'S', 10, 1000), sell('2015-09-01', 'S', 15, 3000)]);
    const y15 = computeTaxYears(l15, 2015).find((x) => x.year === 2015)!;
    expect(y15.shortTermBalance).toBe(0);
    expect(r2(y15.gpBase)).toBe(1500);
  });

  it('un año de antigüedad exacto sigue siendo corto; un día más, largo', () => {
    const at = (sellDate: string) => computeTaxYears(computeLedger([buy('2013-09-01', 'S', 10, 1000), sell(sellDate, 'S', 10, 1500)]), 2014).find((x) => x.year === 2014)!;
    expect(r2(at('2014-09-01').shortTermBalance)).toBe(500);
    expect(at('2014-09-01').gpBase).toBe(0);
    expect(at('2014-09-02').shortTermBalance).toBe(0);
    expect(r2(at('2014-09-02').gpBase)).toBe(500);
  });

  it('compensa con el 25 % de los dividendos y arrastra el resto cuatro años', () => {
    const l = computeLedger([
      buy('2022-01-01', 'A', 100, 10_000),
      op({ date: '2022-06-01', ticker: 'A', type: 'dividend', amountEur: 400, withholdingEs: 76 }),
      sell('2022-12-01', 'A', 100, 9_000),
      buy('2023-01-01', 'B', 100, 1000),
      sell('2025-01-01', 'B', 100, 2500),
    ]);
    const years = computeTaxYears(l, 2025);
    const y22 = years.find((y) => y.year === 2022)!;
    expect(r2(y22.crossCompensation)).toBe(100);
    expect(r2(y22.rcmBase)).toBe(300);
    expect(y22.carriedPending).toEqual([{ year: 2022, amount: 900 }]);
    expect(y22.withholdingEs).toBe(76);
    const y25 = years.find((y) => y.year === 2025)!;
    expect(y25.carriedUsed).toEqual([{ year: 2022, amount: 900 }]);
    expect(r2(y25.gpBase)).toBe(600);
  });

  it('arrastra cuatro años el saldo negativo de RCM y lo compensa con RCM posterior', () => {
    const l = computeLedger([
      buy('2022-01-01', 'R', 100, 1000),
      op({ date: '2022-06-01', ticker: 'R', type: 'dividend', amountEur: 10, fees: 60 }),
      op({ date: '2023-06-01', ticker: 'R', type: 'dividend', amountEur: 100 }),
    ]);
    const years = computeTaxYears(l, 2023);
    const y22 = years.find((y) => y.year === 2022)!;
    expect(y22.carriedPending).toEqual([{ year: 2022, amount: 50, kind: 'rcm' }]);
    const y23 = years.find((y) => y.year === 2023)!;
    expect(y23.carriedUsed).toEqual([{ year: 2022, amount: 50, kind: 'rcm' }]);
    expect(r2(y23.rcmBase)).toBe(50);
    expect(y23.carriedPending).toEqual([]);
  });

  it('estima la retención del 19 % de los dividendos importados desde 2026 si el bróker es español', () => {
    const l = computeLedger([
      buy('2025-01-01', 'TEF', 1000, 4000),
      op({ date: '2025-06-01', ticker: 'TEF', type: 'dividend', amountEur: 150, source: 'excel', broker: 'ING' }),
      op({ date: '2026-06-18', ticker: 'TEF', type: 'dividend', amountEur: 150, source: 'excel', broker: 'ING' }),
    ]);
    const years = computeTaxYears(l, 2026);
    expect(years.find((y) => y.year === 2025)!.withholdingEs).toBe(0);
    const y26 = years.find((y) => y.year === 2026)!;
    expect(y26.withholdingEsEstimated).toBe(28.5);
    expect(y26.rcmLines[0]!.estimated).toBe(true);
  });

  it('no estima retención si el bróker es extranjero o no se sabe cuál es', () => {
    for (const broker of ['Interactive Brokers', 'Trade Republic', 'Degiro', undefined]) {
      const l = computeLedger([
        buy('2025-01-01', 'TEF', 1000, 4000),
        op({ date: '2026-06-18', ticker: 'TEF', type: 'dividend', amountEur: 150, source: 'excel', broker }),
      ]);
      const y26 = computeTaxYears(l, 2026).find((y) => y.year === 2026)!;
      expect(y26.withholdingEs, String(broker)).toBe(0);
      expect(y26.withholdingEsEstimated).toBe(0);
      expect(y26.rcmLines[0]!.estimated).toBe(false);
    }
  });

  it('una retención apuntada manda sobre la estimación, también con un bróker español', () => {
    const l = computeLedger([
      buy('2025-01-01', 'TEF', 1000, 4000),
      op({ date: '2026-06-18', ticker: 'TEF', type: 'dividend', amountEur: 150, source: 'excel', broker: 'ING', withholdingEs: 20 }),
    ]);
    const y26 = computeTaxYears(l, 2026).find((y) => y.year === 2026)!;
    expect(y26.withholdingEs).toBe(20);
    expect(y26.withholdingEsEstimated).toBe(0);
  });

  it('reconoce los depositarios españoles por su nombre, con tildes, mayúsculas y sufijos', () => {
    for (const b of ['ING', 'ing direct', 'MyInvestor', 'Renta 4 Banco', 'Bankinter', 'Self Bank', 'Banco Santander', 'BBVA', 'Openbank'])
      expect(brokerWithholdsInSpain(b), b).toBe(true);
    for (const b of ['Interactive Brokers', 'Degiro', 'Trade Republic', 'Scalable', 'Revolut', 'Ping', '', null, undefined])
      expect(brokerWithholdsInSpain(b), String(b)).toBe(false);
  });

  it('descuenta de la cuota la retención de la venta de derechos', () => {
    const l = computeLedger([
      buy('2022-01-01', 'REP', 10, 100),
      op({ date: '2022-06-01', ticker: 'REP', type: 'rights_sale', amountEur: 100, withholdingEs: 19 }),
    ]);
    const y = computeTaxYears(l, 2022).find((x) => x.year === 2022)!;
    expect(r2(y.gains)).toBe(100);
    expect(r2(y.taxEstimate)).toBe(19);
    expect(y.withholdingEs).toBe(19);
    expect(r2(y.balanceEstimate)).toBe(0);
  });

  it('no estima retención en la venta de derechos importada sin retención', () => {
    const l = computeLedger([
      buy('2025-01-01', 'REP', 10, 100),
      op({ date: '2026-06-01', ticker: 'REP', type: 'rights_sale', amountEur: 100, source: 'excel' }),
    ]);
    const y = computeTaxYears(l, 2026).find((x) => x.year === 2026)!;
    expect(y.withholdingEs).toBe(0);
    expect(y.withholdingEsEstimated).toBe(0);
  });

  it('la doble imposición solo deduce lo retenido hasta el tipo del convenio', () => {
    // Alemania retiene el 26,375 % y el convenio permite el 15 %: se deducen 150 €, no 190 €.
    const l = computeLedger(
      [
        buy('2022-01-01', 'SAP', 10, 1000),
        op({ date: '2022-06-01', ticker: 'SAP', type: 'dividend', amountEur: 1000, withholdingForeign: 263.75 }),
      ],
      [{ ticker: 'SAP', symbol: null, isin: 'DE0007164600' }],
    );
    const y = computeTaxYears(l, 2022).find((x) => x.year === 2022)!;
    expect(r2(y.taxEstimate)).toBe(190);
    expect(r2(y.foreignDeduction)).toBe(150);
    expect(r2(y.balanceEstimate)).toBe(40);
  });

  it('la deducción por doble imposición no deja la cuota por debajo de cero', () => {
    // Dividendo de EE. UU. de 1.000 € (150 € retenidos) y 250 € de pérdidas: la cuota es 142,50 €.
    const l = computeLedger(
      [
        buy('2022-01-01', 'KO', 10, 1000),
        op({ date: '2022-06-01', ticker: 'KO', type: 'dividend', amountEur: 1000, withholdingForeign: 150 }),
        buy('2022-01-01', 'XYZ', 10, 1000),
        sell('2022-12-01', 'XYZ', 10, 750),
      ],
      [{ ticker: 'KO', symbol: null, isin: 'US1912161007' }],
    );
    const y = computeTaxYears(l, 2022).find((x) => x.year === 2022)!;
    expect(r2(y.taxEstimate)).toBe(142.5);
    expect(r2(y.foreignDeduction)).toBe(142.5);
    expect(r2(y.balanceEstimate)).toBe(0);
  });

  it('sin ISIN se aplica el tipo general del convenio', () => {
    const l = computeLedger([
      buy('2022-01-01', 'SAP', 10, 1000),
      op({ date: '2022-06-01', ticker: 'SAP', type: 'dividend', amountEur: 1000, withholdingForeign: 263.75 }),
    ]);
    const y = computeTaxYears(l, 2022).find((x) => x.year === 2022)!;
    expect(r2(y.foreignDeduction)).toBe(150);
  });

  it('el tipo del convenio sale del prefijo del ISIN', () => {
    expect(treatyRate('US0378331005')).toBe(0.15);
    expect(treatyRate('CH0012005267')).toBe(0.15);
    expect(treatyRate('NL0010273215')).toBe(0.15);
    expect(treatyRate('GB0002634946')).toBe(0);
    expect(treatyRate('IE00B4L5Y983')).toBe(0);
    expect(treatyRate('fr0000120271')).toBe(0.15);
    expect(treatyRate('ZZ0000000000')).toBe(0.15);
    expect(treatyRate(null)).toBe(0.15);
  });
});

describe('valoración', () => {
  it('suma latente, realizada y cobros, y el total cuadra con la caja', () => {
    const l = computeLedger([
      buy('2024-01-01', 'IBM', 10, 1800, { fxRate: 1.1, price: 195 }),
      buy('2024-01-01', 'TEF', 100, 400),
      sell('2025-01-01', 'TEF', 100, 450),
      op({ date: '2024-06-01', ticker: 'TEF', type: 'dividend', amountEur: 30 }),
    ]);
    const v = valueCartera({
      ledger: l,
      instruments: [
        { ticker: 'IBM', symbol: 'IBM', name: 'IBM', sector: 'Tecnología', currency: 'USD', isin: null, notes: null, kind: null },
        { ticker: 'TEF', symbol: 'TEF.MC', name: 'Telefónica', sector: null, currency: 'EUR', isin: null, notes: null, kind: null },
      ],
      quotes: {
        IBM: { symbol: 'IBM', name: 'IBM', currency: 'USD', price: 220, changePct: 0.01, previousClose: 217.8, low52: null, high52: null, quoteType: 'EQUITY', exchange: null, marketState: null, fetchedAt: '', stale: false },
      },
      fx: { EUR: 1, USD: 1.1 },
      today: '2026-01-01',
    });
    expect(v.open).toHaveLength(1);
    expect(v.closed.map((c) => c.ticker)).toEqual(['TEF']);
    expect(r2(v.summary.valueEur)).toBe(2000);
    expect(r2(v.summary.unrealizedEur)).toBe(200);
    expect(r2(v.summary.realizedEur)).toBe(50);
    expect(r2(v.summary.incomeEur)).toBe(30);
    // Total = caja recibida + valor hoy − caja invertida.
    expect(r2(v.summary.totalEur)).toBe(r2(450 + 30 + 2000 - 1800 - 400));
    expect(v.summary.xirr).toBeGreaterThan(0);
    expect(v.bySector.map((x) => [x.sector, r2(x.valueEur)])).toEqual([['Tecnología', 2000]]);
  });

  it('TIR de un caso sencillo', () => {
    expect(xirr([{ date: '2024-01-01', amount: -100 }, { date: '2025-01-01', amount: 110 }])).toBeCloseTo(0.1, 2);
  });
});

describe('auditoría 20-dic, segunda tanda', () => {
  it('C5: la regla de recompra se aplica lote a lote, también si la venta gana en total (DGT V0279-25)', () => {
    // Lote A: 10 por 500 € (+600 €). Lote B: 10 por 1.500 € (−400 €). Venta de las 20 por 2.200 €: +200 € netos.
    const l = computeLedger([
      buy('2026-01-02', 'LOT', 10, 500),
      buy('2026-02-02', 'LOT', 10, 1500),
      sell('2026-03-02', 'LOT', 20, 2200),
      buy('2026-04-01', 'LOT', 10, 1000),
    ]);
    const sale = l.sales[0]!;
    expect(r2(sale.taxGainEur)).toBe(200);
    // Antes no se aplazaba nada (se declaraban +200 €). La pérdida del lote B queda aplazada: se declaran +600 €.
    expect(r2(sale.deferredLossEur)).toBe(400);
    expect(r2(sale.computableEur)).toBe(600);
    expect(r2(l.byTicker.get('LOT')!.openLots[0]!.taxCostEur)).toBe(1400);
  });

  it('C5: la recompra solo cubre las acciones de los lotes con pérdida', () => {
    // A: 10 por 500 € (+600 €). B: 10 por 2.000 € (−900 €). Venta de 20 por 2.200 €: −300 € netos. Se recompran 20.
    const l = computeLedger([
      buy('2026-01-02', 'MIX', 10, 500),
      buy('2026-02-02', 'MIX', 10, 2000),
      sell('2026-03-02', 'MIX', 20, 2200),
      buy('2026-04-01', 'MIX', 20, 2000),
    ]);
    const sale = l.sales[0]!;
    expect(r2(sale.taxGainEur)).toBe(-300);
    // Antes: se aplazaban los 300 € netos (0 a declarar). Ahora: el lote A tributa (+600 €) y la pérdida de B se aplaza.
    expect(r2(sale.deferredLossEur)).toBe(900);
    expect(r2(sale.computableEur)).toBe(600);
    expect(sale.deferredBy).toHaveLength(1);
  });

  it('C5: con recompra parcial se aplaza la pérdida media por acción de los lotes con pérdida', () => {
    // A: 10 por 500 € (+600 €). B: 10 por 1.500 € (−400 €, −40 € por acción). Se recompran 5: se aplazan 200 €.
    const l = computeLedger([
      buy('2026-01-02', 'PAR', 10, 500),
      buy('2026-02-02', 'PAR', 10, 1500),
      sell('2026-03-02', 'PAR', 20, 2200),
      buy('2026-04-01', 'PAR', 5, 500),
    ]);
    expect(r2(l.sales[0]!.deferredLossEur)).toBe(200);
    expect(r2(l.sales[0]!.computableEur)).toBe(400);
  });

  it('C5: si todos los lotes pierden, el resultado es el de siempre', () => {
    const l = computeLedger([
      buy('2026-01-02', 'ALL', 10, 1200),
      buy('2026-02-02', 'ALL', 10, 1500),
      sell('2026-03-02', 'ALL', 20, 2000),
      buy('2026-04-01', 'ALL', 10, 1000),
    ]);
    // −700 € en 20 acciones: la recompra de 10 aplaza 350 €.
    expect(r2(l.sales[0]!.deferredLossEur)).toBe(350);
    expect(r2(l.sales[0]!.computableEur)).toBe(-350);
  });

  it('C13: el scrip no es recompra (DGT V0679-16)', () => {
    const l = computeLedger([
      buy('2025-11-02', 'SCR', 100, 2000),
      sell('2026-03-02', 'SCR', 50, 800),
      op({ date: '2026-03-20', ticker: 'SCR', type: 'scrip', shares: 5, amountEur: 0 }),
    ]);
    expect(l.sales[0]!.deferredLossEur).toBe(0);
    expect(r2(l.sales[0]!.computableEur)).toBe(-200);
  });

  it('C2: una acción importada con el ISIN como ticker no pasa por fondo (caso de la auditoría)', () => {
    // «APPLE INC», sin cotización: venta con pérdida de 2.000 € en marzo de 2024 y recompra en septiembre.
    const apple = [{ ticker: 'US0378331005', symbol: null, isin: 'US0378331005', name: 'APPLE INC' }];
    const l = computeLedger([
      buy('2023-01-10', 'US0378331005', 10, 10_000),
      sell('2024-03-01', 'US0378331005', 10, 8000),
      buy('2024-09-02', 'US0378331005', 10, 7000),
      sell('2025-05-02', 'US0378331005', 10, 7500),
    ], apple);
    // Antes: 2024 = 0 y 2025 = −1.500 € (plazo de un año de los fondos). Ahora: dos meses.
    expect(l.sales.map((s) => r2(s.computableEur))).toEqual([-2000, 500]);
    const t = l.byTicker.get('US0378331005')!;
    expect(t.kind).toBe('EQUITY');
    // Es una deducción (sin tipo guardado ni cotización): la Renta pide confirmarla.
    expect(t.kindGuessed).toBe(true);
    expect(computeLedger([buy('2023-01-10', 'X', 1, 1)], [{ ticker: 'X', symbol: null, isin: null, kind: 'EQUITY' }]).byTicker.get('X')!.kindGuessed).toBe(false);
  });

  it('C20: el ticker canónico se elige por código de carácter, como String.compareTo en el servidor', () => {
    const isin = 'IE00B4L5Y983';
    // localeCompare pone «A_B» antes que «AA» (salta el guion bajo); compareTo, al revés («A» 65 < «_» 95).
    const l = computeLedger([buy('2026-01-02', 'A_B', 1, 10), buy('2026-01-03', 'AA', 1, 10)], [
      { ticker: 'A_B', symbol: 'X1', isin },
      { ticker: 'AA', symbol: 'X2', isin },
    ]);
    expect(l.tickers.map((t) => t.ticker)).toEqual(['AA']);
  });
});

describe('regla de recompra: excepción de la compra única (DGT V0279-25)', () => {
  const fundOf = (ticker: string) => [{ ticker, symbol: ticker, isin: null, kind: 'FUND' as const }];

  it('comprar 100 y vender 50 con pérdida al mes: lo que queda de esa compra no es recompra', () => {
    const l = computeLedger([buy('2026-03-02', 'UNA', 100, 2000), sell('2026-04-01', 'UNA', 50, 800)]);
    // Antes se aplazaban los 200 € (las 50 que quedan contaban como recompra). Ahora cuentan este año.
    expect(r2(l.sales[0]!.taxGainEur)).toBe(-200);
    expect(l.sales[0]!.deferredLossEur).toBe(0);
    expect(r2(l.sales[0]!.computableEur)).toBe(-200);
    expect(l.byTicker.get('UNA')!.openLots[0]!.deferredLossEur).toBe(0);
  });

  it('cada venta de esa misma compra sigue la excepción', () => {
    const l = computeLedger([buy('2026-03-02', 'UNA', 100, 2000), sell('2026-03-20', 'UNA', 50, 800), sell('2026-04-01', 'UNA', 25, 400)]);
    expect(l.sales.map((s) => s.deferredLossEur)).toEqual([0, 0]);
    expect(l.sales.map((s) => r2(s.computableEur))).toEqual([-200, -100]);
  });

  it('una compra en los dos meses siguientes sí aplaza la pérdida', () => {
    const l = computeLedger([buy('2026-03-02', 'UNA', 100, 2000), sell('2026-04-01', 'UNA', 50, 800), buy('2026-05-04', 'UNA', 50, 700)]);
    expect(r2(l.sales[0]!.deferredLossEur)).toBe(200);
  });

  it('con dos compras en el plazo no hay excepción', () => {
    const l = computeLedger([buy('2026-03-02', 'DOS', 50, 1000), buy('2026-03-16', 'DOS', 50, 1000), sell('2026-04-01', 'DOS', 50, 800)]);
    // Se vende el lote del 2 de marzo; el del 16 es una recompra anterior.
    expect(r2(l.sales[0]!.deferredLossEur)).toBe(200);
  });

  it('con acciones al empezar el plazo no hay excepción', () => {
    const l = computeLedger([buy('2025-10-01', 'PRE', 100, 2000), buy('2026-03-02', 'PRE', 50, 1000), sell('2026-04-01', 'PRE', 50, 800)]);
    expect(r2(l.sales[0]!.deferredLossEur)).toBe(200);
  });

  it('las acciones vendidas antes de empezar el plazo no cuentan', () => {
    const l = computeLedger([
      buy('2025-06-02', 'VIE', 100, 1000),
      sell('2025-08-01', 'VIE', 100, 1500),
      buy('2026-03-02', 'VIE', 100, 2000),
      sell('2026-04-01', 'VIE', 50, 800),
    ]);
    expect(l.sales[1]!.deferredLossEur).toBe(0);
  });

  it('límite: la compra del mismo día dos meses antes está en el plazo; si había acciones el día anterior, no hay excepción', () => {
    expect(computeLedger([buy('2026-04-12', 'LIM', 100, 2000), sell('2026-06-12', 'LIM', 50, 800)]).sales[0]!.deferredLossEur).toBe(0);
    const held = computeLedger([buy('2026-04-11', 'LIM', 10, 200), buy('2026-04-12', 'LIM', 100, 2000), sell('2026-06-12', 'LIM', 60, 1000)]);
    // Vende las 10 del 11 de abril y 50 del 12 (pérdida de 200 €): las 50 que quedan del 12 sí son recompra.
    expect(r2(held.sales[0]!.taxGainEur)).toBe(-200);
    expect(r2(held.sales[0]!.deferredLossEur)).toBe(r2(200 * 50 / 60));
  });

  it('en un fondo (un año, art. 33.5.g) no se aplica: la DGT la da para los dos meses de lo que cotiza', () => {
    const l = computeLedger([buy('2026-03-02', 'F', 100, 2000), sell('2026-04-01', 'F', 50, 800)], fundOf('F'));
    expect(r2(l.sales[0]!.deferredLossEur)).toBe(200);
  });
});

describe('regla de recompra: split y scrip', () => {
  const split = (date: string, ticker: string, splitRatio: number) => op({ date, ticker, type: 'split', splitRatio, amountEur: 0 });

  it('split entre la venta y la recompra: la pérdida pendiente se reparte entre las acciones nuevas', () => {
    // Se venden 10 perdiendo 100 € (10 € por acción). Tras el 2×1 son 20 a 5 €: recomprar 10 aplaza 50 €.
    const l = computeLedger([
      buy('2025-01-10', 'SPL', 10, 1000), sell('2026-03-02', 'SPL', 10, 900), split('2026-03-10', 'SPL', 2), buy('2026-04-01', 'SPL', 10, 450),
    ]);
    expect(r2(l.sales[0]!.deferredLossEur)).toBe(50);
    // Y recomprar 20 la aplaza entera, no solo la de 10.
    const all = computeLedger([
      buy('2025-01-10', 'SPL', 10, 1000), sell('2026-03-02', 'SPL', 10, 900), split('2026-03-10', 'SPL', 2), buy('2026-04-01', 'SPL', 30, 1350),
    ]);
    expect(r2(all.sales[0]!.deferredLossEur)).toBe(100);
  });

  it('split después de usar un lote como recompra: sus acciones siguen usadas y no aplazan otra pérdida', () => {
    const l = computeLedger([
      buy('2025-01-10', 'USD', 20, 2000),
      buy('2026-03-01', 'USD', 10, 900),
      sell('2026-03-02', 'USD', 10, 900), // −100 €: la aplazan las 10 del 1 de marzo, que quedan usadas.
      split('2026-03-10', 'USD', 2),
      sell('2026-03-20', 'USD', 20, 900), // −100 €: esas mismas acciones, ahora 20, no pueden aplazarla.
    ]);
    expect(l.sales.map((s) => r2(s.deferredLossEur))).toEqual([100, 0]);
  });

  it('P3-12: las acciones liberadas de un lote reciente no son recompra (DGT V0679-16)', () => {
    // 100 antiguas y 20 recientes, y un scrip de 12 (10 y 2). Se venden las 110 antiguas: la recompra son 20, no 22.
    const l = computeLedger([
      buy('2025-01-10', 'LIB', 100, 2200),
      buy('2026-02-10', 'LIB', 20, 300),
      op({ date: '2026-02-20', ticker: 'LIB', type: 'scrip', shares: 12, amountEur: 0 }),
      sell('2026-03-02', 'LIB', 110, 1100),
    ]);
    expect(r2(l.sales[0]!.taxGainEur)).toBe(-1100);
    expect(r2(l.sales[0]!.deferredLossEur)).toBe(200);
  });

  it('P3-12: lo mismo con el scrip asignado a su compra y un split después', () => {
    const l = computeLedger([
      buy('2025-01-10', 'LIB', 100, 2000),
      buy('2026-02-10', 'LIB', 20, 300, { sourceRef: 7 }),
      op({ date: '2026-02-20', ticker: 'LIB', type: 'scrip', shares: 2, amountEur: 0, lotRef: 7 }),
      split('2026-02-25', 'LIB', 2),
      sell('2026-03-02', 'LIB', 200, 1000),
    ]);
    // −1.000 € en 200 acciones (5 € por acción): las recompradas son 40.
    expect(r2(l.sales[0]!.deferredLossEur)).toBe(200);
  });
});

describe('P2-10: precio medio en la unidad de la cotización', () => {
  const avg = (o: Partial<OperationInput>, currency: string, amountEur = 612.94) =>
    averageNativePrice(computeLedger([buy('2026-01-10', 'VOD', 100, amountEur, o)]).tickers[0]!, currency, null)!;

  it('una compra a 5,20 £ de un valor que cotiza en peniques da 520', () => {
    expect(avg({ price: 5.2, fxRate: 0.8484 }, 'GBp')).toBeCloseTo(520, 1);
    expect(avg({ price: 5.2, fxRate: 0.8484 }, 'GBX')).toBeCloseTo(520, 1);
    // Importada sin cambio (1): el coste sale del precio.
    expect(avg({ price: 5.2 }, 'GBp')).toBeCloseTo(520, 6);
  });

  it('apuntada ya en peniques no se multiplica otra vez, y cotizando en libras se pasa a libras', () => {
    expect(avg({ price: 520, fxRate: 84.84 }, 'GBp')).toBeCloseTo(520, 1);
    expect(avg({ price: 520, fxRate: 84.84 }, 'GBP')).toBeCloseTo(5.2, 3);
    expect(avg({ price: 5.2, fxRate: 0.8484 }, 'GBP')).toBeCloseTo(5.2, 3);
  });

  it('las demás divisas no cambian, aunque un euro valga más de 40 unidades', () => {
    expect(avg({ price: 1000, fxRate: 160 }, 'JPY', 625)).toBeCloseTo(1000, 6);
  });
});

describe('mismo ISIN en dos bolsas de distinta divisa', () => {
  const list = (a: string, b: string) => [
    { ticker: 'ASML', symbol: 'ASML', isin: 'NL0010273215', currency: b },
    { ticker: 'ASML.AS', symbol: 'ASML.AS', isin: 'NL0010273215', currency: a },
  ];
  // 10 a 600 € en Ámsterdam (sin cambio) y 10 a 700 $ en Nueva York, a 1,10.
  const both = () => [
    buy('2026-01-10', 'ASML.AS', 10, 6000, { price: 600 }),
    buy('2026-02-10', 'ASML', 10, 6363.64, { price: 700, fxRate: 1.1 }),
  ];

  it('el lote de la otra divisa va con el cambio de hoy, no como si sus euros fueran dólares', () => {
    const t = computeLedger(both(), list('EUR', 'USD')).tickers[0]!;
    expect(averageNativePrice({ openLots: [t.openLots[0]!] }, 'USD', 1.2)).toBeCloseTo(720, 6);
    expect(averageNativePrice({ openLots: [t.openLots[1]!] }, 'USD', 1.2)).toBeCloseTo(700, 2);
    expect(averageNativePrice(t, 'USD', 1.2)).toBeCloseTo(710, 2);
    expect(averageNativePrice(t, 'USD', null)).toBeNull();
    // Cotizando en euros sale del coste, como siempre.
    expect(averageNativePrice(t, 'EUR', 1)).toBeCloseTo(618.18, 2);
    expect(t.costEur).toBeCloseTo(12363.64, 2);
  });

  it('libras y peniques son la misma divisa, y un valor en euros comprado con cambio lleva la de su cotización', () => {
    const gb = computeLedger([buy('2026-01-10', 'ASML.AS', 100, 612.94, { price: 5.2, fxRate: 0.8484 })], list('GBP', 'GBp')).tickers[0]!;
    expect(averageNativePrice(gb, 'GBp', null)).toBeCloseTo(520, 1);
    const eur = computeLedger([buy('2026-01-10', 'ASML.AS', 10, 1000, { price: 110, fxRate: 1.1 })], list('EUR', 'USD')).tickers[0]!;
    expect(averageNativePrice(eur, 'USD', 1.2)).toBeCloseTo(110, 6);
  });

  it('una sola bolsa no cambia, aunque su divisa guardada no sea la de la cotización', () => {
    const t = computeLedger([buy('2026-01-10', 'ASML.AS', 10, 1000, { price: 110 })], list('EUR', 'USD').slice(1)).tickers[0]!;
    expect(averageNativePrice(t, 'USD', 1.2)).toBeCloseTo(110, 6);
  });
});
