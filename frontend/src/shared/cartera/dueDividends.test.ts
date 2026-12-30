import { describe, expect, it } from 'vitest';
import { dueDividends, dueGross, keepHidden, recordsDividends, type HoldingDividends } from './dividends.ts';
import { shiftDate } from './history.ts';
import { computeLedger } from './ledger.ts';
import type { Instrument, Operation } from './schemas.ts';
import type { HoldingRow } from './view.ts';

const today = '2026-12-24';
const ago = (days: number) => shiftDate(today, -days);
let id = 0;
const op = (days: number, type: Operation['type'], extra: Partial<Operation> = {}): Operation => ({
  id: ++id, version: 0, date: ago(days), ticker: 'KO', type, shares: null, price: null, fees: 0, fxRate: 1, amountEur: 0, withholdingEs: null,
  withholdingForeign: null, splitRatio: null, broker: 'ING', notes: null, needsReview: false, source: 'manual', sourceRef: null, lotRef: null,
  dayOrder: null, transferRef: null, ...extra,
} as Operation);
const buy = (days: number, shares: number, extra: Partial<Operation> = {}) => op(days, 'buy', { shares, price: 50, amountEur: shares * 50, ...extra });
const paid = (days: number, extra: Partial<Operation> = {}) => op(days, 'dividend', { amountEur: 30, ...extra });

interface Setup { currency?: string; price?: number | null; quote?: boolean; dataStale?: boolean; stale?: boolean; instruments?: Partial<Instrument>[]; /** Unidades por 1 € al cambio de hoy. */ rate?: number | null; /** Pagos de otras bolsas del mismo valor. */ others?: Record<string, [days: number, amount: number][]> }
function due(operations: Operation[], payments: [days: number, amount: number][], { currency = 'USD', price = 60, quote = true, dataStale = false, stale = false, instruments = [{ ticker: 'KO' }], rate = null, others = {} }: Setup = {}) {
  const list = instruments.map((i) => ({ symbol: i.ticker, name: 'Coca-Cola', currency, isin: null, ...i })) as Instrument[];
  const ledger = computeLedger(operations, list);
  const open = ledger.tickers.filter((t) => t.shares > 0).map((t) => ({
    ticker: t.ticker, name: 'Coca-Cola', ledger: t, listings: list.filter((i) => t.members.includes(i.ticker)), currency, fxRate: rate,
  })) as unknown as HoldingRow[];
  const data: Record<string, HoldingDividends> = Object.fromEntries(Object.entries({ [list[0]!.ticker]: payments, ...others })
    .map(([ticker, paidOut]) => [ticker, { dividends: paidOut.map(([days, amount]) => ({ date: ago(days), amount })), stale: dataStale }]));
  return dueDividends({ open, operations, data, quotes: quote ? Object.fromEntries(list.map((i) => [i.symbol!, { currency, price }])) : {}, today, stale });
}
const seen = (rows: ReturnType<typeof due>) => rows.map((r) => [r.date, r.broker, r.shares]);

describe('dividendos por apuntar', () => {
  it('entre 15 y 60 días desde la fecha ex, los dos incluidos', () => {
    for (const [days, n] of [[14, 0], [15, 1], [60, 1], [61, 0]] as const) expect(due([buy(300, 70)], [[days, 0.5]]), `${days} días`).toHaveLength(n);
  });

  it('solo las acciones compradas antes de la fecha ex; lo comprado o vendido ese mismo día no cambia nada', () => {
    expect(due([buy(20, 70)], [[20, 0.5]])).toEqual([]);
    expect(due([buy(21, 70)], [[20, 0.5]])).toHaveLength(1);
    expect(seen(due([buy(300, 70), buy(20, 5), op(20, 'sell', { shares: 30, amountEur: 1500 })], [[20, 0.5]]))).toEqual([[ago(20), 'ING', 70]]);
    expect(seen(due([buy(300, 70), op(21, 'sell', { shares: 30, amountEur: 1500 })], [[20, 0.5]]))).toEqual([[ago(20), 'ING', 40]]);
  });

  it('un cobro posterior lo da por apuntado; uno anterior a la fecha ex, no', () => {
    expect(due([buy(300, 70), paid(10)], [[40, 0.5]])).toEqual([]);
    expect(due([buy(300, 70), paid(40)], [[40, 0.5]])).toEqual([]);
    expect(due([buy(300, 70), paid(41)], [[40, 0.5]])).toHaveLength(1);
  });

  it('una fila y un cobro por bróker', () => {
    const ops = [buy(300, 70), buy(290, 30, { broker: 'MyInvestor' })];
    expect(seen(due(ops, [[30, 0.5]]))).toEqual([[ago(30), 'ING', 70], [ago(30), 'MyInvestor', 30]]);
    expect(seen(due([...ops, paid(20)], [[30, 0.5]]))).toEqual([[ago(30), 'MyInvestor', 30]]);
    expect(seen(due([...ops, paid(20, { broker: ' myinvestor ' })], [[30, 0.5]]))).toEqual([[ago(30), 'ING', 70]]);
  });

  it('tras venderlo todo sin bróker o desde otro, solo en el que se volvió a comprar', () => {
    for (const broker of [null, 'ING', 'DEGIRO']) {
      const ops = [buy(400, 70), buy(390, 30, { broker: 'MyInvestor' }), op(200, 'sell', { shares: 100, amountEur: 6000, broker }), buy(100, 20)];
      expect(seen(due(ops, [[30, 0.5]])), `${broker}`).toEqual([[ago(30), 'ING', 20]]);
    }
  });

  it('sin bróker en una de las dos partes, el cobro tapa, y solo uno', () => {
    expect(due([buy(300, 70), paid(20, { broker: null })], [[30, 0.5]])).toEqual([]);
    expect(due([buy(300, 70, { broker: null }), paid(20)], [[30, 0.5]])).toEqual([]);
    const two = [buy(300, 70), buy(290, 30, { broker: 'MyInvestor' })];
    // El que no dice bróker queda para MyInvestor, que no tiene el suyo.
    expect(due([...two, paid(21, { broker: null }), paid(20)], [[30, 0.5]])).toEqual([]);
    expect(due([...two, paid(21, { broker: null })], [[30, 0.5]])).toHaveLength(1);
  });

  it('pago mensual: cada cobro tapa un mes, del más antiguo al más nuevo y empezando antes de la ventana', () => {
    const months: [number, number][] = [[115, 0.1], [85, 0.1], [55, 0.1], [25, 0.1]];
    const all = [paid(95), paid(65), paid(35), paid(5)];
    expect(due([buy(400, 70), ...all], months)).toEqual([]);
    expect(due([buy(400, 70), ...all.slice(0, 3)], months).map((d) => d.date)).toEqual([ago(25)]);
    // El cobro de hace 35 días es del pago de hace 85, no de los de la ventana.
    expect(due([buy(90, 70), paid(35)], months).map((d) => d.date)).toEqual([ago(55), ago(25)]);
  });

  it('split: antes de la fecha ex ya está en lo que había; después, pasa las acciones a la escala del importe', () => {
    expect(seen(due([buy(300, 10), op(100, 'split', { splitRatio: 4 })], [[30, 0.5]]))).toEqual([[ago(30), 'ING', 40]]);
    const after = due([buy(300, 10), op(20, 'split', { splitRatio: 4 }), buy(18, 5)], [[30, 0.5]]);
    expect(seen(after)).toEqual([[ago(30), 'ING', 40]]);
    expect(after[0]!.priced).toBe(true);
    expect(seen(due([buy(300, 1000), op(30, 'split', { splitRatio: 0.1 })], [[30, 0.5]]))).toEqual([[ago(30), 'ING', 100]]);
  });

  it('recién apuntado un split, o con datos guardados, el importe por acción puede ser el de antes: sin bruto', () => {
    expect(due([buy(300, 10), op(1, 'split', { splitRatio: 4 })], [[30, 0.5]])[0]!.priced).toBe(false);
    for (const old of [{ stale: true }, { dataStale: true }]) {
      expect(due([buy(300, 10), op(20, 'split', { splitRatio: 4 })], [[30, 0.5]], old)[0]!.priced).toBe(false);
      expect(due([buy(300, 10), op(100, 'split', { splitRatio: 4 })], [[30, 0.5]], old)[0]!.priced).toBe(true);
    }
  });

  it('scrip, primas y venta de derechos también cuentan como apuntado', () => {
    for (const type of ['scrip', 'issue_premium', 'attendance_premium', 'rights_sale'] as const)
      expect(due([buy(300, 70), op(15, type, type === 'scrip' ? { shares: 2 } : { amountEur: 30 })], [[30, 0.5]]), type).toEqual([]);
  });

  it('el mismo ISIN en dos bolsas es una posición, y se apunta con el ticker de cada bróker', () => {
    const isin = 'IE00BK5BQT80';
    const rows = due([buy(300, 10, { ticker: 'A.DE' }), buy(290, 5, { ticker: 'B.MI', broker: 'MyInvestor' })], [[30, 0.5]],
      { instruments: [{ ticker: 'A.DE', isin }, { ticker: 'B.MI', isin }], currency: 'EUR' });
    expect(rows.map((r) => [r.ticker, r.opTicker, r.broker, r.shares])).toEqual([['A.DE', 'A.DE', 'ING', 10], ['A.DE', 'B.MI', 'MyInvestor', 5]]);
  });

  it('lo vendido del todo en un bróker antes de la fecha ex no sale', () => {
    expect(seen(due([buy(300, 70), buy(290, 30, { broker: 'MyInvestor' }), op(100, 'sell', { shares: 30, amountEur: 1500, broker: 'MyInvestor' })], [[30, 0.5]]))).toEqual([[ago(30), 'ING', 70]]);
  });

  it('sin ningún cobro en el registro no se propone nada', () => {
    expect(recordsDividends([buy(300, 70)])).toBe(false);
    expect(recordsDividends([buy(300, 70), paid(200)])).toBe(true);
    expect(recordsDividends([buy(300, 70), op(200, 'scrip', { shares: 1 })])).toBe(true);
  });
});

describe('cada cobro, con el pago de su importe', () => {
  const eur = { currency: 'EUR', rate: 1 };
  /** 70 acciones: 0,5 son 35 € y 1, 70 €. */
  const left = (cobros: [days: number, amountEur: number, extra?: Partial<Operation>][], payments: [number, number][], setup: Setup = eur) =>
    due([buy(400, 70), ...cobros.map(([days, amountEur, extra]) => paid(days, { amountEur, ...extra }))], payments, setup).map((d) => d.date);

  it('extraordinario y ordinario: falta el que no se ha apuntado', () => {
    // El extraordinario ya ha salido del plazo: no hay nada que apuntar.
    expect(left([[25, 35]], [[70, 1], [40, 0.5]])).toEqual([]);
    for (const [days, amount] of [[37, 1], [30, 0.5]] as const) {
      const other = days === 37 ? 30 : 37;
      expect(left([[20, 70 * amount]], [[37, 1], [30, 0.5]]), 'bruto').toEqual([ago(other)]);
      expect(left([[20, 70 * amount * 0.81]], [[37, 1], [30, 0.5]]), 'neto').toEqual([ago(other)]);
      expect(left([[20, 70 * amount * 0.85 * 0.81]], [[37, 1], [30, 0.5]]), 'neto, con retención en origen').toEqual([ago(other)]);
    }
    expect(left([[20, 35], [19, 70]], [[37, 1], [30, 0.5]])).toEqual([]);
  });

  it('en otra divisa vale el cambio de hoy aunque se haya movido; sin él, del más antiguo al más nuevo', () => {
    const usd = (rate: number | null) => left([[20, 35 / 1.05]], [[37, 1], [30, 0.5]], { rate });
    for (const rate of [1, 1.05, 1.1]) expect(usd(rate), String(rate)).toEqual([ago(37)]);
    expect(usd(null)).toEqual([ago(30)]);
  });

  it('mensual: con importes iguales o casi, del más antiguo al más nuevo; si son distintos, el que falta', () => {
    const cobros: [number, number][] = [[95, 7], [65, 7], [5, 7]];
    expect(left(cobros, [[115, 0.1], [85, 0.1], [55, 0.1], [25, 0.1]])).toEqual([ago(25)]);
    expect(left(cobros, [[115, 0.1], [85, 0.101], [55, 0.102], [25, 0.103]])).toEqual([ago(25)]);
    expect(left([[95, 7], [65, 9.1], [5, 14]], [[115, 0.1], [85, 0.13], [55, 0.16], [25, 0.2]])).toEqual([ago(55)]);
  });

  it('mensual que se cobra después de la siguiente fecha ex: con todo apuntado no falta nada', () => {
    const months: [number, number][] = [[112, 0.1], [82, 0.1], [52, 0.2], [22, 0.1]];
    expect(left([[72, 7], [42, 7], [12, 14], [1, 7]], months)).toEqual([]);
  });

  it('el importe no deja sin tapar un pago que cabe', () => {
    // El pago de hace 70 días solo puede ir con el primer cobro, que por importe parece del segundo pago.
    expect(left([[25, 70], [5, 3]], [[70, 0.5], [30, 1]])).toEqual([]);
    expect(left([[20, 1], [19, 1]], [[37, 1], [30, 0.5]])).toEqual([]);
  });

  it('un cobro sin bróker va al que tenía las acciones de su importe', () => {
    const two = [buy(300, 70), buy(290, 30, { broker: 'MyInvestor' })];
    for (const [amountEur, missing] of [[35, 'MyInvestor'], [15, 'ING']] as const)
      expect(due([...two, paid(20, { broker: null, amountEur })], [[30, 0.5]], eur).map((d) => d.broker)).toEqual([missing]);
    // Con bróker, manda el bróker.
    expect(due([...two, paid(20, { amountEur: 15 })], [[30, 0.5]], eur).map((d) => d.broker)).toEqual(['MyInvestor']);
  });

  it('al azar, lo mismo que probando todas las combinaciones', () => {
    let seed = 7;
    const rnd = (n: number) => (seed = (seed * 48_271) % 2_147_483_647) % n;
    const names = ['ING', 'MyInvestor', null];
    for (let round = 0; round < 1500; round++) {
      const holders = names.map((broker) => ({ broker, shares: 20 + rnd(80) })).slice(rnd(2), 2 + rnd(2));
      const payments = [...new Set(Array.from({ length: 1 + rnd(4) }, () => 15 + rnd(105)))].sort((a, b) => b - a).map((days): [number, number] => [days, [0.5, 0.51, 0.7, 1][rnd(4)]!]);
      const cobros = Array.from({ length: rnd(5) }, () => ({ days: rnd(121), broker: names[rnd(3)]!, amountEur: (20 + rnd(80)) * [0.5, 0.7, 1][rnd(3)]! * [1, 0.81][rnd(2)]! }));
      const slots = payments.flatMap(([days, amount]) => holders.map((h) => ({ days, broker: h.broker, eur: Math.round(h.shares * amount * 100) / 100 })));
      let best: number[] = [];
      let covered: number[] = [];
      const better = (a: number[], b: number[]) => { const i = a.findIndex((v, k) => v !== b[k]); return i >= 0 && a[i]! > (b[i] ?? -Infinity); };
      const search = (i: number, used: number[], other: number, far: number) => {
        if (i === cobros.length) {
          // Más parejas, más del mismo bróker, importes más cercanos y, por fecha, los más antiguos primero.
          const dates = slots.flatMap((s, k) => (used.includes(k) ? [s.days] : [])).sort((a, b) => b - a);
          const score = [used.length, -other, -far, ...dates];
          if (better(score, best)) [best, covered] = [score, used];
          return;
        }
        search(i + 1, used, other, far);
        const c = cobros[i]!;
        slots.forEach((s, k) => {
          if (used.includes(k) || c.days > s.days || s.days - c.days > 60 || (c.broker && s.broker && c.broker !== s.broker)) return;
          const ratio = c.amountEur / s.eur;
          const gap = ratio >= 0.93 && ratio <= 1.07 ? 0 : ratio >= 0.55 && ratio < 1 ? 1 : 2;
          search(i + 1, [...used, k], other + (c.broker === s.broker ? 0 : 1), far + gap);
        });
      };
      search(0, [], 0, 0);
      const ops = [...holders.map((h) => buy(300, h.shares, { broker: h.broker })), ...cobros.map((c) => paid(c.days, c))];
      const count = (list: number[]) => list.filter((d) => d <= 60).sort((a, b) => b - a);
      expect(due(ops, payments, eur).map((d) => (Date.parse(today) - Date.parse(d.date)) / 86_400_000), `ronda ${round}`)
        .toEqual(count(slots.filter((_, k) => !covered.includes(k)).map((s) => s.days)));
    }
  });
});

describe('el mismo valor en dos bolsas', () => {
  const isin = 'IE00BK5BQT80';
  const both = (a: [number, number][], b: [number, number][], cobros: Operation[] = []) =>
    due([buy(300, 10, { ticker: 'A.DE' }), buy(290, 5, { ticker: 'B.MI' }), ...cobros], a, { instruments: [{ ticker: 'A.DE', isin }, { ticker: 'B.MI', isin }], currency: 'EUR', rate: 1, others: { 'B.MI': b } });

  it('si la primera no tiene pagos en el plazo, valen los de la otra', () => {
    for (const old of [[], [[400, 0.45]], [[100, 0.45]], [[5, 0.45]]] as [number, number][][]) expect(seen(both(old, [[30, 0.5]]))).toEqual([[ago(30), 'ING', 15]]);
    expect(seen(both([[31, 0.45]], [[30, 0.5]]))).toEqual([[ago(31), 'ING', 15]]);
    expect(both([[100, 0.45]], [[30, 0.5]], [paid(20, { ticker: 'A.DE' })])).toEqual([]);
  });

  it('lo ocultado con la fecha de una bolsa no reaparece con la de la otra', () => {
    // Hoy sale con la fecha de la primera; mañana, fuera ya de plazo, con la de la segunda.
    const [shown] = both([[60, 0.45]], [[59, 0.5]]);
    const [later] = both([[62, 0.45]], [[59, 0.5]]);
    expect(shown!.keys).toEqual([shown!.key, `A.DE:ing:${ago(59)}`]);
    expect(later!.key).toBe(`A.DE:ing:${ago(59)}`);
    expect(later!.keys).toEqual([later!.key, `A.DE:ing:${ago(62)}`]);
    // Otro pago de la misma bolsa, por cerca que esté, es otro.
    expect(both([[40, 0.45], [38, 1]], [[40, 0.5], [38, 1]]).map((d) => d.keys)).toEqual([[`A.DE:ing:${ago(40)}`], [`A.DE:ing:${ago(38)}`]]);
  });
});

describe('bruto en euros', () => {
  const one = (extra: Setup, amount = 0.51) => due([buy(300, 70)], [[20, amount]], extra)[0]!;
  it('con el cambio del día ex, y vacío si no llega', () => {
    expect(dueGross(one({}), 1.05)).toBe(34);
    for (const rate of [undefined, null, 0]) expect(dueGross(one({}), rate)).toBeNull();
    expect(dueGross(one({ currency: 'EUR' }), undefined)).toBe(35.7);
  });
  it('los peniques van con su cambio (86 por euro), y un importe que parece en libras se deja vacío', () => {
    // 70 × 6,2 p = 4,34 £ = 5,05 €
    expect(dueGross(one({ currency: 'GBp', price: 430 }, 6.2), 86)).toBe(5.05);
    expect(dueGross(one({ currency: 'GBp', price: 430 }, 0.062), 86)).toBeNull();
  });
  it('sin cotización no se sabe la unidad del dividendo: vacío', () => {
    expect(dueGross(one({ currency: 'GBP', quote: false }, 6.2), 0.86)).toBeNull();
  });
});

it('de lo ocultado se quita lo que ya ha salido de la ventana', () => {
  expect(keepHidden([`KO:ing:${ago(61)}`, `KO:ing:${ago(60)}`, `KO::${ago(20)}`], today)).toEqual([`KO:ing:${ago(60)}`, `KO::${ago(20)}`]);
});
