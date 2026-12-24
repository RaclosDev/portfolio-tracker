/**
 * Lista cerrada de casos de la Renta y de las ganancias. El número es el de la lista (R01…) y cada resultado está
 * calculado a mano, no copiado de la app. Las reglas: LIRPF (arts. 33.3.a, 33.5.f y g, 37.1.a, 37.2, 49, 66, 80 y 94) y
 * Manual práctico de Renta 2025 de la AEAT (caps. 11 y 12).
 */
import { afterEach, describe, expect, it } from 'vitest';
import { matchesKind } from './kind.ts';
import { averageNativePrice, computeLedger, type LedgerInstrument } from './ledger.ts';
import { operationInputSchema, type Operation, type OperationInput } from './schemas.ts';
import { simulateSale } from './simulate.ts';
import { computeTaxYears, crossCompensationPct, savingsTax } from './tax.ts';
import { xirr } from './view.ts';

type Extra = Partial<OperationInput>;
const parse = (inputs: OperationInput[]): Operation[] => inputs.map((o, i) => ({ id: i + 1, ...operationInputSchema.parse(o) }));
const buy = (date: string, shares: number, amountEur: number, x: Extra = {}): OperationInput => ({ date, ticker: 'X', type: 'buy', shares, amountEur, ...x });
const sell = (date: string, shares: number, amountEur: number, x: Extra = {}): OperationInput => ({ date, ticker: 'X', type: 'sell', shares, amountEur, ...x });
const cash = (type: OperationInput['type'], date: string, amountEur: number, x: Extra = {}): OperationInput => ({ date, ticker: 'X', type, amountEur, ...x });
const split = (date: string, splitRatio: number): OperationInput => ({ date, ticker: 'X', type: 'split', splitRatio, amountEur: 0 });
const scrip = (date: string, shares: number): OperationInput => ({ date, ticker: 'X', type: 'scrip', shares, amountEur: 0 });
const out = (date: string, ticker: string, shares: number, amountEur: number, transferRef: string): OperationInput => ({ date, ticker, type: 'transfer_out', shares, amountEur, transferRef });
const into = (date: string, ticker: string, shares: number, amountEur: number, transferRef: string): OperationInput => ({ date, ticker, type: 'transfer_in', shares, amountEur, transferRef });
const fund = (ticker: string): LedgerInstrument => ({ ticker, symbol: null, isin: null, kind: 'FUND' });
const FUNDS = ['X', 'F', 'G', 'H'].map(fund);
const book = (inputs: OperationInput[], instruments: LedgerInstrument[] = []) => computeLedger(parse(inputs), instruments);
const taxes = (inputs: OperationInput[], year: number, instruments: LedgerInstrument[] = []) =>
  computeTaxYears(book(inputs, instruments), year).find((y) => y.year === year)!;
/** Un año con un resultado de ventas y otro de dividendos, sin más. */
const gain = (year: number, eur: number): OperationInput[] => [
  buy(`${year - 3}-01-02`, 1, 100_000, { ticker: `V${year}` }), sell(`${year}-06-01`, 1, 100_000 + eur, { ticker: `V${year}` })];
const dividend = (year: number, eur: number): OperationInput =>
  eur >= 0 ? cash('dividend', `${year}-06-02`, eur, { ticker: 'D' }) : cash('dividend', `${year}-06-02`, 0, { ticker: 'D', fees: -eur });

describe('FIFO, comisiones, divisas y céntimos', () => {
  it('R01 varios brókeres: se vende lo más antiguo, esté donde esté', () => {
    const s = book([buy('2023-01-10', 10, 1000, { broker: 'ING' }), buy('2023-02-10', 10, 1200, { broker: 'DEGIRO' }), sell('2024-05-10', 15, 1800, { broker: 'DEGIRO' })]).sales[0]!;
    expect([s.taxCostEur, s.gainEur]).toEqual([1600, 200]);
  });
  it('R02 el mismo ISIN en dos bolsas es un solo FIFO', () => {
    const isin = 'IE00B4L5Y983';
    const l = book([buy('2023-01-10', 10, 1000, { ticker: 'IWDA' }), buy('2023-02-10', 10, 1500, { ticker: 'EUNL' }), sell('2024-05-10', 10, 1600, { ticker: 'EUNL' })],
      [{ ticker: 'IWDA', symbol: 'IWDA.AS', isin }, { ticker: 'EUNL', symbol: 'EUNL.DE', isin }]);
    expect([l.tickers.length, l.sales[0]!.gainEur, l.tickers[0]!.costEur]).toEqual([1, 600, 1500]);
  });
  it('R03 el mismo día, sin orden, la compra va antes que la venta aunque se apuntara después', () => {
    const l = book([sell('2024-05-10', 5, 600), buy('2024-05-10', 5, 500)]);
    expect([l.sales[0]!.gainEur, l.issues.length, l.tickers[0]!.shares]).toEqual([100, 0, 0]);
  });
  it('R04 con «orden en el día», vender perdiendo y recomprar ese mismo día aplaza la pérdida', () => {
    const s = book([buy('2023-01-10', 10, 1000), sell('2024-05-10', 10, 700, { dayOrder: 1 }), buy('2024-05-10', 10, 700, { dayOrder: 2 })]).sales[0]!;
    expect([s.taxGainEur, s.deferredLossEur, s.computableEur]).toEqual([-300, 300, 0]);
  });
  it('R05 tres compras el mismo día: por orden de alta', () => {
    const s = book([buy('2023-01-10', 1, 10), buy('2023-01-10', 1, 20), buy('2023-01-10', 1, 30), sell('2024-05-10', 2, 100)]).sales[0]!;
    expect(s.taxCostEur).toBe(30);
  });
  it('R06 las comisiones de compra suben el coste y las de venta bajan lo cobrado', () => {
    // 10 × 100 + 5 de compra; 10 × 120 − 6 de venta.
    expect(book([buy('2023-01-10', 10, 1005, { price: 100, fees: 5 }), sell('2024-05-10', 10, 1194, { price: 120, fees: 6 })]).sales[0]!.taxGainEur).toBe(189);
  });
  it('R07 cada importe va al cambio de su día: el mismo precio en dólares puede dar ganancia en euros', () => {
    // 1.000 $ a 1,25 son 800 €; 1.000 $ a 1,00 son 1.000 €.
    const s = book([buy('2023-01-10', 10, 800, { price: 100, fxRate: 1.25 }), sell('2024-05-10', 10, 1000, { price: 100, fxRate: 1 })]).sales[0]!;
    expect(s.taxGainEur).toBe(200);
  });
  it('R08 peniques: la comisión del cobro pasa a euros con su cambio y el precio medio sale en peniques', () => {
    const l = book([buy('2023-01-10', 100, 611.76, { price: 5.2, fxRate: 0.85 }), cash('dividend', '2024-05-10', 100, { fees: 170, fxRate: 85 })]);
    expect(l.income[0]!.rcmEur).toBe(98);
    expect(averageNativePrice(l.tickers[0]!, 'GBp', 85)).toBeCloseTo(520, 1);
  });
  it('R09 sin cambio apuntado se cuenta uno a uno y el importe en euros manda', () => {
    const l = book([buy('2023-01-10', 10, 900, { price: 100 }), cash('dividend', '2024-05-10', 10, { fees: 1 }), sell('2024-06-10', 10, 950)]);
    expect([l.income[0]!.rcmEur, l.sales[0]!.taxGainEur]).toEqual([9, 50]);
  });
  it('R10 fracciones: 0,333 + 0,333 + 0,334 se venden enteras sin dejar resto', () => {
    const l = book([buy('2023-01-10', 0.333, 33.33), buy('2023-01-11', 0.333, 33.33), buy('2023-01-12', 0.334, 33.34), sell('2024-05-10', 1, 120)]);
    expect([l.sales[0]!.taxCostEur, l.tickers[0]!.shares, l.tickers[0]!.costEur, l.issues.length]).toEqual([100, 0, 0, 0]);
  });
  it('R11 céntimos: tres ventas de un tercio suman justo el coste', () => {
    const costs = book([buy('2023-01-10', 3, 100), sell('2024-05-10', 1, 40), sell('2024-05-11', 1, 40), sell('2024-05-12', 1, 40)]).sales.map((s) => s.taxCostEur);
    expect(costs).toEqual([33.33, 33.34, 33.33]);
  });
  it('R12 venta parcial, total y reapertura: la posición nueva no arrastra nada', () => {
    const l = book([buy('2020-01-10', 10, 1000), sell('2021-05-10', 4, 500), sell('2021-06-10', 6, 900), buy('2023-01-10', 5, 700)]);
    expect(l.sales.map((s) => s.gainEur)).toEqual([100, 300]);
    expect(l.tickers[0]).toMatchObject({ shares: 5, costEur: 700, taxCostEur: 700, cycleStart: '2023-01-10', realizedEur: 400 });
  });
  it('R13 vender más de lo que hay avisa y lo de más sale a coste cero', () => {
    const l = book([buy('2023-01-10', 10, 1000), sell('2024-05-10', 12, 1500)]);
    expect([l.issues.length, l.sales[0]!.taxGainEur]).toEqual([1, 500]);
  });
});

describe('regla de los dos meses (art. 33.5.f y g)', () => {
  /** 100 acciones a 10 €, vendidas a 8 €: 200 € de pérdida. */
  const base = (date: string) => [buy('2020-01-10', 100, 1000), sell(date, 100, 800)];
  const deferred = (date: string, rebuy: string, kind?: LedgerInstrument[]) => book([...base(date), buy(rebuy, 100, 850)], kind).sales[0]!.deferredLossEur;

  it('R14 límite exacto después, también a fin de mes y en año bisiesto', () => {
    expect([deferred('2025-01-15', '2025-03-15'), deferred('2025-01-15', '2025-03-16')]).toEqual([200, 0]);
    expect([deferred('2025-01-31', '2025-03-31'), deferred('2025-01-31', '2025-04-01')]).toEqual([200, 0]);
    expect([deferred('2025-12-31', '2026-02-28'), deferred('2025-12-31', '2026-03-01')]).toEqual([200, 0]);
    expect([deferred('2027-12-31', '2028-02-29'), deferred('2027-12-31', '2028-03-01')]).toEqual([200, 0]);
  });
  it('R15 límite exacto antes: cuenta la compra de dos meses justos, no la de un día más', () => {
    const prior = (day: string) => book([buy('2020-01-10', 100, 1000), buy(day, 50, 400), sell('2025-04-30', 100, 800)]).sales[0]!.deferredLossEur;
    // Quedan las 50 recientes: aplazan la mitad de los 200 €.
    expect([prior('2025-02-28'), prior('2025-02-27')]).toEqual([100, 0]);
  });
  it('R16 recompra parcial: 40 de 100 aplazan 80 € y cuentan 120 €', () => {
    const l = book([...base('2025-01-15'), buy('2025-02-15', 40, 340)]);
    expect([l.sales[0]!.deferredLossEur, l.sales[0]!.computableEur]).toEqual([80, -120]);
    expect(l.tickers[0]).toMatchObject({ costEur: 340, taxCostEur: 420 });
  });
  it('R17 vender lo recomprado sin volver a comprar libera la pérdida, también por partes', () => {
    const l = book([...base('2025-01-15'), buy('2025-02-15', 100, 850), sell('2025-08-15', 40, 400), sell('2025-09-15', 60, 600)]);
    // 40 × 8,50 = 340 + 80 aplazados = 420; 60 × 8,50 = 510 + 120 = 630.
    expect(l.sales.slice(1).map((s) => [s.taxCostEur, s.releasedLossEur, s.computableEur])).toEqual([[420, 80, -20], [630, 120, -30]]);
    expect(l.sales.reduce((n, s) => n + s.computableEur, 0)).toBe(-50);
  });
  it('R18 encadenada: la segunda pérdida se aplaza con la primera dentro', () => {
    const l = book([...base('2025-01-15'), buy('2025-02-15', 100, 800), sell('2025-04-01', 100, 700), buy('2025-05-01', 100, 700)]);
    // La segunda venta pierde 100 € suyos y trae 200 €.
    expect(l.sales.map((s) => s.deferredLossEur)).toEqual([200, 300]);
    expect(l.tickers[0]!.taxCostEur).toBe(1000);
  });
  it('R19 encadenada ganando: con otra recompra la venta no es definitiva, la ganancia se declara y la pérdida vieja sigue aplazada', () => {
    const l = book([...base('2025-01-15'), buy('2025-02-15', 100, 800), sell('2025-04-01', 100, 900), buy('2025-05-01', 100, 900)]);
    // Gana 100 € por sí misma; los 200 € de enero siguen aplazados en las nuevas (900 + 200).
    expect([l.sales[1]!.computableEur, l.sales[1]!.deferredLossEur, l.tickers[0]!.taxCostEur]).toEqual([100, 200, 1100]);
  });
  it('R20 encadenada ganando más de lo aplazado: igual, y con media recompra sigue aplazada la mitad', () => {
    const l = book([...base('2025-01-15'), buy('2025-02-15', 100, 800), sell('2025-04-01', 100, 1100), buy('2025-05-01', 50, 550)]);
    // 300 − 200 = 100 de resultado fiscal; la mitad de los 200 € vuelve a quedar pendiente.
    expect([l.sales[1]!.taxGainEur, l.sales[1]!.deferredLossEur, l.sales[1]!.computableEur]).toEqual([100, 100, 200]);
  });
  it('R21 vender todo sin recomprar: la pérdida cuenta aunque se comprara hace un mes', () => {
    const s = book([buy('2020-01-10', 100, 1000), buy('2025-01-01', 50, 450), sell('2025-02-01', 150, 1200)]).sales[0]!;
    expect([s.deferredLossEur, s.computableEur]).toEqual([0, -250]);
  });
  it('R22 excepción: una sola compra en el plazo y nada antes no es recompra', () => {
    const s = book([buy('2025-01-10', 100, 1000), sell('2025-02-10', 50, 400)]).sales[0]!;
    expect(s.computableEur).toBe(-100);
  });
  it('R23 fondos: el plazo es de un año, con su límite exacto', () => {
    expect([deferred('2025-01-15', '2026-01-15', FUNDS), deferred('2025-01-15', '2026-01-16', FUNDS)]).toEqual([200, 0]);
  });
  it('BME Growth, elegido a mano: un año antes y después, y es una acción en lo demás (R6-A)', () => {
    const growth: LedgerInstrument[] = [{ ticker: 'X', symbol: 'NBI.MC', isin: null, kind: 'GROWTH' }];
    const listed: LedgerInstrument[] = [{ ticker: 'X', symbol: 'NBI.MC', isin: null, kind: 'EQUITY' }];
    expect([deferred('2025-01-15', '2026-01-15', growth), deferred('2025-01-15', '2026-01-16', growth)]).toEqual([200, 0]);
    expect([deferred('2025-01-15', '2025-03-15', listed), deferred('2025-01-15', '2025-03-16', listed)]).toEqual([200, 0]);
    // Comprada once meses antes y vendida a medias: también cuenta.
    const before = (kind: LedgerInstrument[]) => book([buy('2020-01-10', 100, 1000), buy('2024-03-01', 100, 900), sell('2025-02-01', 100, 800)], kind).sales[0]!.deferredLossEur;
    expect([before(growth), before(listed)]).toEqual([200, 0]);
    // La excepción de la compra única es solo del plazo de dos meses (290).
    const sole = (kind: LedgerInstrument[]) => book([buy('2024-07-10', 100, 1000), sell('2025-02-01', 50, 400)], kind).sales[0]!.computableEur;
    expect([sole(growth), sole(listed)]).toEqual([0, -100]);
    expect([matchesKind('GROWTH', 'EQUITY'), matchesKind('EQUITY', 'EQUITY'), matchesKind('ETF', 'EQUITY')]).toEqual([true, true, false]);
    const sim = (instruments: LedgerInstrument[]) => {
      const operations = parse([buy('2024-01-10', 100, 1000)]);
      return simulateSale({ operations, instruments, ticker: 'X', shares: 50, proceedsEur: 400, date: '2025-02-01' });
    };
    expect([sim(growth)!.repurchaseUntil, sim(listed)!.repurchaseUntil]).toEqual(['2026-02-01', '2025-04-01']);
    expect(sim(growth)!.fundWithholdingEur).toBe(0);
  });
  it('lo que se libera y se vuelve a aplazar en el año no sale dos veces en la nota (289)', () => {
    const y = taxes([buy('2020-01-10', 100, 1000), sell('2026-01-15', 100, 800), buy('2026-02-15', 100, 800), sell('2026-04-01', 100, 900), buy('2026-05-01', 100, 900)], 2026);
    expect([y.deferred, y.released]).toEqual([200, 0]);
    const next = taxes([buy('2020-01-10', 100, 1000), sell('2025-01-15', 100, 800), buy('2025-02-15', 100, 800), sell('2026-04-01', 100, 900)], 2026);
    expect([next.deferred, next.released]).toEqual([0, 200]);
  });
  it('R24 muchas recompras pequeñas: los céntimos aplazados suman justo la pérdida, ni uno más', () => {
    const l = book([buy('2020-01-10', 6, 100), sell('2025-01-15', 6, 90), ...[1, 2, 3, 4, 5, 6].map((d) => buy(`2025-02-0${d}`, 1, 15))]);
    expect([l.sales[0]!.deferredLossEur, l.sales[0]!.computableEur]).toEqual([10, 0]);
    expect(l.tickers[0]!.openLots.reduce((n, x) => n + x.deferredLossEur, 0)).toBeCloseTo(10, 9);
  });
  it('R25 lo mismo con las compras de antes de la venta', () => {
    const l = book([buy('2020-01-10', 6, 100), ...[1, 2, 3, 4, 5, 6].map((d) => buy(`2025-01-0${d}`, 1, 15)), sell('2025-01-15', 6, 90)]);
    expect([l.sales[0]!.deferredLossEur, l.sales[0]!.computableEur]).toEqual([10, 0]);
  });
  it('R26 una venta que gana en total pero pierde en un lote aplaza la de ese lote', () => {
    // Lote 1: 500 − 300 = +200; lote 2: 500 − 600 = −100.
    const s = book([buy('2020-01-10', 50, 300), buy('2020-02-10', 50, 600), sell('2025-01-15', 100, 1000), buy('2025-02-15', 50, 500)]).sales[0]!;
    expect([s.taxGainEur, s.deferredLossEur, s.computableEur]).toEqual([100, 100, 200]);
  });
  it('R73 un lote vendido al precio de compra no pierde: su redondeo no rebaja lo aplazado', () => {
    // 60 € por 18: las 10 antiguas dan 33,33 y pierden 166,67. Las otras 8 cuestan 26,67 (50 × 8/15) y dan 26,667: a la par.
    // Quedan 7 de la compra reciente: 7 de las 10 que pierden aplazan 116,67 €.
    const s = book([buy('2020-01-10', 10, 200), buy('2024-12-20', 15, 50), sell('2025-01-15', 18, 60)]).sales[0]!;
    expect(s.deferredLossEur).toBeCloseTo(116.67, 1);
  });
  it('R27 split entre la venta y la recompra: 100 viejas son 200 nuevas', () => {
    const l = book([buy('2020-01-10', 150, 1500), sell('2025-01-15', 100, 800), split('2025-01-20', 2), buy('2025-02-15', 100, 420)]);
    expect(l.sales[0]!.deferredLossEur).toBe(100);
  });
  it('R28 las acciones liberadas no son recompra', () => {
    expect(book([buy('2020-01-10', 200, 2000), sell('2025-01-15', 100, 800), scrip('2025-01-20', 10)]).sales[0]!.deferredLossEur).toBe(0);
  });
  it('R29 vendida en diciembre y recomprada en enero: no cuenta en el año de la venta', () => {
    const l = [buy('2020-01-10', 100, 1000), sell('2025-12-20', 100, 800), buy('2026-01-10', 100, 850)];
    expect([taxes(l, 2025).gpBalance, taxes(l, 2025).deferred, taxes(l, 2025).carriedPending]).toEqual([0, 200, []]);
  });
  it('R30 fondo que traspasa parte de lo que ya aplazaba: lo que queda libre es proporcional', () => {
    // La compra de 100 aplaza con 50; sale la mitad: de las 50 que quedan, 25 siguen libres.
    const l = book([buy('2020-01-10', 100, 1000, { ticker: 'F' }), buy('2025-01-10', 100, 1000, { ticker: 'F' }), sell('2025-02-10', 50, 400, { ticker: 'F' }), sell('2025-02-11', 50, 500, { ticker: 'F' }),
      out('2025-03-01', 'F', 50, 500, 'T'), into('2025-03-03', 'G', 50, 500, 'T'), sell('2025-03-10', 20, 100, { ticker: 'F' })], FUNDS);
    // Quedan 30 en F tras la última venta, con 15 usadas: aplaza 15 de las 20 que pierden (100 + 20 × 1 € aplazado = 120 €).
    expect(l.sales[2]).toMatchObject({ taxCostEur: 220, deferredLossEur: 90 });
  });
  it('R31 lo que aplaza una pérdida la sigue aplazando tras un traspaso: no aplaza otra en el fondo nuevo', () => {
    const l = book([buy('2020-01-10', 100, 1000, { ticker: 'F' }), buy('2020-01-10', 100, 1000, { ticker: 'G' }), buy('2025-01-10', 100, 1000, { ticker: 'F' }), sell('2025-02-10', 100, 800, { ticker: 'F' }),
      out('2025-03-01', 'F', 100, 900, 'T'), into('2025-03-03', 'G', 100, 900, 'T'), sell('2025-03-10', 100, 900, { ticker: 'G' })], FUNDS);
    expect(l.sales.map((s) => s.deferredLossEur)).toEqual([200, 0]);
  });
});

describe('compensación (art. 49), escala y retenciones', () => {
  it('R32 la pérdida del año resta hasta el 25 % de los rendimientos y el resto queda pendiente', () => {
    const y = taxes([...gain(2025, -1000), dividend(2025, 400)], 2025);
    expect([y.crossCompensation, y.rcmBase, y.taxEstimate]).toEqual([100, 300, 57]);
    expect(y.carriedPending).toEqual([{ year: 2025, amount: 900 }]);
  });
  it('R33 al revés: un rendimiento negativo resta hasta el 25 % de las ganancias', () => {
    const y = taxes([...gain(2025, 1000), dividend(2025, -400)], 2025);
    expect([y.crossCompensation, y.gpBase]).toEqual([250, 750]);
    expect(y.carriedPending).toEqual([{ year: 2025, amount: 150, kind: 'rcm' }]);
  });
  it('R34 cuatro años justos: la de 2020 se usa en 2024 y ya no en 2025', () => {
    expect(taxes([...gain(2020, -500), ...gain(2024, 800)], 2024).taxBase).toBe(300);
    expect(taxes([...gain(2020, -500), ...gain(2025, 800)], 2025).taxBase).toBe(800);
    expect(taxes([...gain(2020, -500), ...gain(2025, 800)], 2024).carriedPending).toEqual([]);
  });
  it('R35 se gasta primero la más antigua', () => {
    const y = taxes([...gain(2022, -300), ...gain(2023, -300), ...gain(2025, 400)], 2025);
    expect(y.carriedUsed).toEqual([{ year: 2022, amount: 300 }, { year: 2023, amount: 100 }]);
    expect(y.carriedPending).toEqual([{ year: 2023, amount: 200 }]);
  });
  it('R36 el 25 % es uno solo entre lo del año y lo pendiente', () => {
    const y = taxes([...gain(2024, -1000), ...gain(2025, -60), dividend(2025, 400)], 2025);
    // Cupo de 100: 60 del año y 40 de 2024.
    expect([y.crossCompensation, y.carriedUsed, y.rcmBase]).toEqual([60, [{ year: 2024, amount: 40 }], 300]);
  });
  it('R37 el porcentaje cruzado de cada año', () => {
    expect([2014, 2015, 2016, 2017, 2018, 2026].map(crossCompensationPct)).toEqual([0, 0.1, 0.15, 0.2, 0.25, 0.25]);
  });
  it('R38 la escala de cada año sobre 350.000 €', () => {
    // 2025: 71.880 + 50.000 × 30 %. 2023: 71.880 + 50.000 × 28 %. 2021: 44.880 + 150.000 × 26 %.
    const at = (year: number) => savingsTax(350_000, year);
    const want: Record<number, number> = { 2008: 63_000, 2011: 73_380, 2013: 93_780, 2015: 81_130, 2020: 79_380, 2021: 83_880, 2023: 85_880, 2025: 86_880, 2026: 86_880 };
    for (const [year, tax] of Object.entries(want)) expect(at(+year), year).toBeCloseTo(tax, 6);
  });
  it('R39 los límites de los tramos: 6.000, 50.000, 200.000 y 300.000 €', () => {
    expect([6000, 50_000, 200_000, 300_000].map((b) => Math.round(savingsTax(b, 2025) * 100) / 100)).toEqual([1140, 10_380, 44_880, 71_880]);
  });
  it('R40 retención en origen: se deduce hasta el 15 % del convenio y la española se resta entera', () => {
    const y = taxes([cash('dividend', '2025-05-10', 100, { withholdingForeign: 30, withholdingEs: 13.3 })], 2025, [{ ticker: 'X', symbol: null, isin: 'US0378331005' }]);
    // 19 de cuota − 15 − 13,30.
    expect([y.taxEstimate, y.foreignDeduction, y.balanceEstimate]).toEqual([19, 15, -9.3]);
  });
  it('R41 la retención estimada redondea el medio céntimo hacia arriba', () => {
    // 42,50 × 19 % = 8,075.
    expect(taxes([cash('dividend', '2026-05-10', 42.5, { source: 'excel', broker: 'ING' })], 2026).withholdingEs).toBe(8.08);
  });
  it('R42 las cifras de la Renta van en céntimos y el resultado es su resta exacta', () => {
    const y = taxes([...gain(2025, 100.03), cash('dividend', '2025-05-10', 33.33, { withholdingForeign: 4.99, withholdingEs: 5.39 })], 2025);
    // (100,03 + 33,33) × 19 % = 25,3384.
    expect([y.taxEstimate, y.foreignDeduction, y.balanceEstimate]).toEqual([25.34, 4.99, 14.96]);
  });
  it('R43 el reembolso de un fondo con retención se descuenta de la cuota', () => {
    const y = taxes([buy('2020-01-10', 10, 1000), sell('2025-05-10', 10, 2000, { withholdingEs: 190 })], 2025, FUNDS);
    expect([y.taxEstimate, y.balanceEstimate]).toEqual([190, 0]);
  });
  it('R44 en 2013 la pérdida aplazada es la del lote que pierde, no se reparte con el que gana', () => {
    // Lote de 2010: +100, al ahorro. Lote de meses: −100, aplazado entero: a la base general no va nada.
    const y = taxes([buy('2010-01-10', 10, 100), buy('2013-01-10', 10, 300), sell('2013-06-10', 20, 400), buy('2013-07-10', 10, 200)], 2013);
    expect([y.shortTermBalance, y.gpBalance]).toEqual([0, 100]);
  });
});

describe('dividendos, primas, derechos y ampliaciones', () => {
  it('R45 dividendo: a la Renta el bruto menos comisiones, y a la rentabilidad también sin lo retenido fuera', () => {
    const i = book([cash('dividend', '2025-05-10', 100, { fees: 2, withholdingForeign: 15, withholdingEs: 16 })]).income[0]!;
    expect([i.rcmEur, i.econEur]).toEqual([98, 83]);
  });
  it('R46 dividendo en especie: su valor es rendimiento, y las acciones recibidas cuestan ese valor', () => {
    const l = book([buy('2020-01-10', 100, 1000), cash('dividend', '2025-05-10', 50), buy('2025-05-10', 5, 50)]);
    expect([l.income[0]!.rcmEur, l.tickers[0]!.costEur, l.tickers[0]!.shares]).toEqual([50, 1050, 105]);
  });
  it('R47 devolución de capital: baja el coste por acción y lo que pasa de cero es rendimiento', () => {
    // 1 € por acción: el lote de 0,50 € baja a cero y sobran 5 €.
    const l = book([buy('2020-01-10', 10, 5), buy('2021-01-10', 10, 100), cash('issue_premium', '2025-05-10', 20)]);
    expect([l.income[0]!.costReductionEur, l.income[0]!.rcmEur, l.tickers[0]!.taxCostEur, l.tickers[0]!.costEur]).toEqual([15, 5, 90, 105]);
  });
  it('R48 la prima que tributa en parte: íntegros − gastos = saldo de rendimientos', () => {
    // 100 − 2 de comisión; 60 bajan el coste y 38 tributan: se declaran 40 íntegros y 2 de gastos.
    const y = taxes([buy('2020-01-10', 10, 60), cash('issue_premium', '2025-05-10', 100, { fees: 2 })], 2025);
    expect([y.rcmGross, y.rcmFees, y.rcmBalance, y.rcmLines[0]!.grossEur]).toEqual([40, 2, 38, 40]);
  });
  it('R49 derechos: el 31-12-2016 aún bajan el coste y el 1-1-2017 ya son ganancia', () => {
    const l = (date: string) => book([buy('2015-01-10', 10, 100), cash('rights_sale', date, 30)]);
    expect([l('2016-12-31').income[0]!.gainEur, l('2016-12-31').tickers[0]!.taxCostEur]).toEqual([0, 70]);
    expect([l('2017-01-01').income[0]!.gainEur, l('2017-01-01').tickers[0]!.taxCostEur]).toEqual([30, 100]);
  });
  it('R50 derechos con comisión y retención: ganancia neta y retención descontada', () => {
    const y = taxes([buy('2020-01-10', 10, 100), cash('rights_sale', '2025-05-10', 30, { fees: 1, withholdingEs: 5.7 })], 2025);
    expect([y.gpBalance, y.withholdingEs]).toEqual([29, 5.7]);
  });
  it('R51 ampliación: lo suscrito es una compra con su fecha y su coste (derechos comprados incluidos)', () => {
    const l = book([buy('2020-01-10', 10, 100), buy('2025-05-10', 5, 40 + 3), sell('2025-12-10', 12, 240)]);
    // 100 + 2/5 de 43 = 117,20.
    expect(l.sales[0]!.taxCostEur).toBe(117.2);
  });
  it('R52 acciones liberadas: reparten el coste y conservan la fecha', () => {
    const l = book([buy('2020-01-10', 10, 100), buy('2022-01-10', 30, 600), scrip('2024-01-10', 4), sell('2025-05-10', 11, 220)]);
    expect(l.sales[0]!.matches).toMatchObject([{ buyDate: '2020-01-10', shares: 11, taxCostEur: 100 }]);
    expect(l.tickers[0]!.openLots.map((x) => [x.shares, x.costEur])).toEqual([[33, 600]]);
  });
  it('R53 liberadas sin acciones antes: coste cero', () => {
    expect(book([scrip('2024-01-10', 4), sell('2025-05-10', 4, 40)]).sales[0]!.taxGainEur).toBe(40);
  });
});

describe('splits, contrasplits y cambio de ISIN', () => {
  it('R54 split antes y después de una venta', () => {
    const l = book([buy('2020-01-10', 10, 100), split('2021-01-10', 2), sell('2022-01-10', 5, 50), split('2023-01-10', 3), sell('2025-05-10', 45, 90)]);
    expect(l.sales.map((s) => s.taxCostEur)).toEqual([25, 75]);
    expect(l.tickers[0]!.shares).toBe(0);
  });
  it('R55 contrasplit 1 por 10 con pico: el coste no cambia y el pico se vende aparte', () => {
    const l = book([buy('2020-01-10', 105, 210), split('2024-01-10', 0.1), sell('2024-01-11', 0.5, 8)]);
    expect([l.sales[0]!.taxCostEur, l.tickers[0]!.costEur]).toEqual([10, 200]);
    expect(l.tickers[0]!.shares).toBeCloseTo(10, 9);
  });
  it('R56 el mismo día el split va antes que la venta', () => {
    const l = book([buy('2020-01-10', 10, 100), sell('2024-01-10', 20, 300), split('2024-01-10', 2)]);
    expect([l.issues.length, l.sales[0]!.taxGainEur]).toEqual([0, 200]);
  });
  it('R57 cambio de ISIN: con el ISIN nuevo en los dos tickers son una sola posición y conservan fecha y coste', () => {
    const isin = 'US30303M1027';
    const ops = [buy('2020-01-10', 10, 100, { ticker: 'FB' }), buy('2023-01-10', 10, 300, { ticker: 'META' }), sell('2025-05-10', 10, 500, { ticker: 'META' })];
    expect(book(ops, [{ ticker: 'FB', symbol: null, isin }, { ticker: 'META', symbol: 'META', isin }]).sales[0]!.taxGainEur).toBe(400);
    // Sin unirlos, cada ticker lleva su propia cuenta.
    expect(book(ops).sales[0]!.taxGainEur).toBe(200);
  });
});

describe('traspasos de fondos (art. 94)', () => {
  it('R58 total: no tributa y conserva coste y antigüedad', () => {
    const l = book([buy('2020-01-10', 10, 1000, { ticker: 'F' }), out('2024-01-10', 'F', 10, 1500, 'T'), into('2024-01-12', 'G', 30, 1500, 'T'), sell('2025-05-10', 30, 1800, { ticker: 'G' })], FUNDS);
    expect(l.sales).toHaveLength(1);
    expect(l.sales[0]).toMatchObject({ taxCostEur: 1000, taxGainEur: 800, matches: [{ buyDate: '2020-01-10' }] });
  });
  it('R59 parcial: el coste se reparte por FIFO entre los dos fondos', () => {
    const l = book([buy('2020-01-10', 10, 1000, { ticker: 'F' }), buy('2021-01-10', 10, 2000, { ticker: 'F' }), out('2024-01-10', 'F', 15, 3000, 'T'), into('2024-01-12', 'G', 30, 3000, 'T')], FUNDS);
    expect([l.byTicker.get('F')!.costEur, l.byTicker.get('G')!.costEur]).toEqual([1000, 2000]);
    expect(l.byTicker.get('G')!.openLots.map((x) => [x.date, x.shares, x.costEur])).toEqual([['2020-01-10', 20, 1000], ['2021-01-10', 10, 1000]]);
  });
  it('R60 encadenado por tres fondos y hacia uno que ya se tenía: manda la fecha de la primera compra', () => {
    const l = book([buy('2020-01-10', 10, 1000, { ticker: 'F' }), buy('2022-01-10', 10, 5000, { ticker: 'H' }), out('2023-01-10', 'F', 10, 1200, 'A'), into('2023-01-12', 'G', 12, 1200, 'A'),
      out('2024-01-10', 'G', 12, 1300, 'B'), into('2024-01-12', 'H', 2, 1300, 'B'), sell('2025-05-10', 2, 1400, { ticker: 'H' })], FUNDS);
    expect([l.issues.length, l.sales[0]!.taxCostEur, l.sales[0]!.matches[0]!.buyDate]).toEqual([0, 1000, '2020-01-10']);
  });
  it('R61 en camino: ni ventas ni coste perdido', () => {
    const l = book([buy('2020-01-10', 10, 1000, { ticker: 'F' }), out('2024-01-10', 'F', 4, 600, 'T')], FUNDS);
    expect([l.sales.length, l.inTransitEur, l.inTransitCostEur, l.tickers[0]!.costEur]).toEqual([0, 600, 400, 600]);
  });
});

describe('registro desordenado, editado o borrado, y bordes del año', () => {
  const list = [buy('2020-01-10', 10, 100), buy('2021-01-10', 10, 200), split('2022-01-10', 2), sell('2023-01-10', 25, 500), scrip('2023-05-10', 5), cash('issue_premium', '2024-01-10', 10), sell('2025-01-10', 5, 80)];
  const figures = (ops: Operation[]) => computeLedger(ops).sales.map((s) => [s.date, s.taxCostEur, s.computableEur]);
  it('R62 el orden en que llegan las operaciones no cambia nada', () => {
    expect(figures(parse(list).reverse())).toEqual(figures(parse(list)));
  });
  it('R63 editar una compra antigua rehace las ventas de después', () => {
    const ops = parse(list);
    ops[0] = { ...ops[0]!, amountEur: 160 };
    // 20 del primer lote (160) + 5 de 20 del segundo (50).
    expect(computeLedger(ops).sales[0]!.taxCostEur).toBe(210);
  });
  it('R64 borrar y deshacer deja las mismas cifras', () => {
    const ops = parse(list);
    const without = ops.filter((o) => o.id !== 2);
    expect(figures(without)).not.toEqual(figures(ops));
    expect(figures([...without, { ...ops[1]!, id: 99 }])).toEqual(figures(ops));
  });
  // La web no lleva los tipos de Node; la zona horaria solo se cambia en la prueba.
  const { env } = (globalThis as unknown as { process: { env: Record<string, string | undefined> } }).process;
  const zone = env.TZ;
  afterEach(() => { if (zone === undefined) delete env.TZ; else env.TZ = zone; });
  it('R65 31 de diciembre y 1 de enero caen en su año en cualquier zona horaria', () => {
    for (const tz of ['Pacific/Kiritimati', 'Pacific/Pago_Pago', 'Europe/Madrid']) {
      env.TZ = tz;
      const y = [buy('2020-01-10', 2, 100), sell('2025-12-31', 1, 80), sell('2026-01-01', 1, 90)];
      expect([taxes(y, 2025).gpBalance, taxes(y, 2026).gpBalance], tz).toEqual([30, 40]);
    }
  });
  it('R66 cartera vacía: sin años, sin ventas y sin fallos', () => {
    const l = computeLedger([]);
    expect([computeTaxYears(l, 2026), l.tickers, l.sales, xirr(l.cashFlows)]).toEqual([[], [], [], null]);
  });
  it('R67 diez mil operaciones: cuadran con la cuenta directa y no tardan', () => {
    const ops: OperationInput[] = [];
    for (let i = 0; i < 5000; i++) {
      const day = new Date(Date.UTC(2005, 0, 1 + i)).toISOString().slice(0, 10);
      ops.push(buy(day, 2, 20 + (i % 7), { ticker: `T${i % 5}` }), sell(day, 1, 9 + (i % 5), { ticker: `T${i % 5}` }));
    }
    const parsed = parse(ops);
    const l = computeLedger(parsed);
    const years = computeTaxYears(l, 2026);
    const spent = ops.reduce((n, o) => n + (o.type === 'buy' ? -o.amountEur : o.amountEur), 0);
    // Lo cobrado menos lo pagado es lo realizado menos lo que cuesta lo que queda.
    expect(l.tickers.reduce((n, t) => n + t.realizedEur - t.costEur, 0)).toBeCloseTo(spent, 2);
    expect(years.reduce((n, y) => n + y.gpBalance, 0)).toBeCloseTo(l.sales.reduce((n, s) => n + s.computableEur, 0), 2);
  }, 20_000);
});

describe('simulador y rentabilidad', () => {
  const simulate = (inputs: OperationInput[], ticker: string, shares: number, proceedsEur: number, instruments: LedgerInstrument[] = []) =>
    simulateSale({ operations: parse(inputs), instruments, ticker, shares, proceedsEur, date: '2026-12-22' });
  it('R68 dice lo mismo que la Renta al apuntar esa venta', () => {
    const ops = [...gain(2026, 5500), buy('2023-01-10', 10, 1000)];
    const r = simulate(ops, 'X', 10, 2000)!;
    // 500 al 19 % y 500 al 21 %.
    expect(r.taxEur).toBe(200);
    expect(taxes([...ops, sell('2026-12-22', 10, 2000)], 2026).taxEstimate - taxes(ops, 2026).taxEstimate).toBeCloseTo(200, 6);
  });
  it('R69 participaciones que han entrado hoy por traspaso: conservan su coste', () => {
    const r = simulate([buy('2020-01-10', 10, 1000, { ticker: 'F' }), out('2026-12-20', 'F', 10, 1500, 'T'), into('2026-12-22', 'G', 30, 1500, 'T')], 'G', 30, 1500, FUNDS)!;
    expect([r.sale.taxCostEur, r.sale.taxGainEur]).toEqual([1000, 500]);
  });
  it('R70 lo que se comprará en una fecha futura no se puede vender hoy a coste cero', () => {
    expect(simulate([buy('2023-01-10', 10, 1000), buy('2027-01-10', 10, 1200)], 'X', 20, 2400)).toBeNull();
    expect(simulate([buy('2023-01-10', 10, 1000), buy('2027-01-10', 10, 1200)], 'X', 10, 1200)!.sale.taxGainEur).toBe(200);
  });
  it('R71 avisa del plazo de recompra si algún lote pierde, aunque la venta gane', () => {
    expect(simulate([buy('2020-01-10', 50, 300), buy('2020-02-10', 50, 600)], 'X', 100, 1000)!.repurchaseUntil).toBe('2027-02-22');
  });
  it('R72 TIR: 1.000 € que son 1.100 € al año dan un 10 %, y un dividendo a mitad la sube', () => {
    const flows = [{ date: '2025-01-01', amount: -1000 }, { date: '2026-01-01', amount: 1100 }];
    expect(xirr(flows)).toBeCloseTo(0.1, 6);
    // −1000 + 50/(1+r)^(181/365) + 1100/(1+r) = 0 → r ≈ 15,2 %.
    const r = xirr([...flows, { date: '2025-07-01', amount: 50 }])!;
    expect(-1000 + 50 / (1 + r) ** (181 / 365) + 1100 / (1 + r)).toBeCloseTo(0, 4);
    expect(r).toBeCloseTo(0.152, 2);
  });
});
