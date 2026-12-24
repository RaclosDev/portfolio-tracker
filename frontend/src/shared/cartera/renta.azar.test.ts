/**
 * Registros al azar contra una cuenta de referencia escrita aparte: aquí no hay lotes ni céntimos, sino una fila de
 * trozos de una acción como mucho, que se venden por delante. Si la app y la referencia se separan, una de las dos está mal.
 */
import { describe, expect, it } from 'vitest';
import casos from './paridad-azar.json';
import { computeLedger, type LedgerInstrument } from './ledger.ts';
import { operationInputSchema, type Operation, type OperationInput } from './schemas.ts';
import { computeTaxYears } from './tax.ts';

const ISIN = 'IE00B4L5Y983';
const INSTRUMENTS: LedgerInstrument[] = [
  { ticker: 'E1', symbol: 'E1.AS', isin: ISIN, kind: 'ETF' }, { ticker: 'E2', symbol: null, isin: ISIN, kind: 'ETF' },
  { ticker: 'X', symbol: null, isin: null, kind: 'EQUITY' },
  { ticker: 'F', symbol: null, isin: null, kind: 'FUND' }, { ticker: 'G', symbol: null, isin: null, kind: 'FUND' }];
const FUND = new Set(['F', 'G']);
const same = (ticker: string) => (ticker === 'E2' ? 'E1' : ticker);

/** Generador con semilla (mulberry32): el mismo registro cada vez. */
function random(seed: number) {
  let a = seed;
  return () => {
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/** Un registro válido: nunca se vende ni se traspasa más de lo que hay ese día. */
function registry(seed: number, size: number): Operation[] {
  const rnd = random(seed);
  const int = (a: number, b: number) => a + Math.floor(rnd() * (b - a + 1));
  const list: OperationInput[] = [];
  const held: Record<string, number> = {};
  let day = Date.UTC(2015, int(0, 11), int(1, 28));
  let ref = 0;
  while (list.length < size) {
    day += int(1, 45) * 86_400_000;
    const date = new Date(day).toISOString().slice(0, 10);
    const ticker = ['E1', 'E2', 'X', 'F', 'G'][int(0, 4)]!;
    const key = same(ticker);
    const have = held[key] ?? 0;
    const price = int(500, 1500) / 100;
    const dice = rnd();
    if (have < 1 || dice < 0.4) {
      const shares = rnd() < 0.2 ? int(1, 4000) / 100 : int(1, 40);
      list.push({ date, ticker, type: 'buy', shares, amountEur: Math.max(0.01, Math.round(shares * price * 100) / 100) });
      held[key] = have + shares;
    } else if (dice < 0.75) {
      const shares = rnd() < 0.3 ? have : int(1, Math.max(1, Math.floor(have)));
      list.push({ date, ticker, type: 'sell', shares, amountEur: Math.round(shares * price * 100) / 100 });
      held[key] = Math.max(0, have - shares);
    } else if (dice < 0.8 && !FUND.has(key)) {
      const splitRatio = rnd() < 0.5 ? 2 : 0.5;
      list.push({ date, ticker, type: 'split', splitRatio, amountEur: 0 });
      held[key] = have * splitRatio;
    } else if (dice < 0.84 && !FUND.has(key)) {
      const shares = int(1, 5);
      list.push({ date, ticker, type: 'scrip', shares, amountEur: 0 });
      held[key] = have + shares;
    } else if (dice < 0.93 || !FUND.has(key)) {
      list.push({ date, ticker, type: rnd() < 0.5 ? 'dividend' : rnd() < 0.5 ? 'issue_premium' : 'rights_sale', amountEur: int(1, 9000) / 100, fees: int(0, 50) / 100 });
    } else {
      const other = key === 'F' ? 'G' : 'F';
      const shares = int(1, Math.floor(have));
      const amountEur = Math.round(shares * price * 100) / 100;
      const got = int(1, 40);
      const transferRef = `T${ref++}`;
      list.push({ date, ticker: key, type: 'transfer_out', shares, amountEur, transferRef }, { date, ticker: other, type: 'transfer_in', shares: got, amountEur, transferRef });
      held[key] = have - shares;
      held[other] = (held[other] ?? 0) + got;
    }
  }
  return list.map((o, i) => ({ id: i + 1, ...operationInputSchema.parse(o) }));
}

interface Piece { lot: number; day: string; size: number; cost: number; tax: number; late: number; bought: number; used: number }
interface RefSale { date: string; key: string; cost: number; result: number; deferred: number; open: number; per: number; limit: string }
interface Reference { sales: RefSale[]; pieces: Record<string, Piece[]>; cash: { year: number; rcm: number; gain: number }[] }

function monthsFrom(date: string, n: number) {
  const [y, m, d] = date.split('-').map(Number) as [number, number, number];
  let t = new Date(Date.UTC(y, m - 1 + n, d));
  // Un día que no existe pasa al mes siguiente: se vuelve al último del mes.
  if (t.getUTCDate() !== d) t = new Date(Date.UTC(t.getUTCFullYear(), t.getUTCMonth(), 0));
  return t.toISOString().slice(0, 10);
}
const total = <T,>(xs: readonly T[], f: (x: T) => number) => xs.reduce((n, x) => n + f(x), 0);

/** Quita `shares` por delante; el trozo que se queda a medias se parte. */
function cut(row: Piece[], shares: number): Piece[] {
  const gone: Piece[] = [];
  let left = shares;
  while (left > 1e-7 && row.length) {
    const p = row[0]!;
    if (p.size <= left + 1e-7) { gone.push(p); row.shift(); left -= p.size; continue; }
    const f = left / p.size;
    const scale = (k: number): Piece => ({ ...p, size: p.size * k, cost: p.cost * k, tax: p.tax * k, late: p.late * k, bought: p.bought * k, used: p.used * k });
    gone.push(scale(f));
    row[0] = scale(1 - f);
    left = 0;
  }
  return gone;
}

function reference(ops: readonly Operation[]): Reference {
  const pieces: Record<string, Piece[]> = {};
  const sales: RefSale[] = [];
  const cash: Reference['cash'] = [];
  const buys: Record<string, string[]> = {};
  const after: Record<string, { date: string; size: number }[]> = {};
  const travelling = new Map<string, Piece[]>();
  /** Un lote se queda con una pérdida: la misma por acción en todos sus trozos. */
  const load = (lot: Piece[], eur: number, shares: number) => {
    const size = total(lot, (p) => p.size);
    for (const p of lot) { p.tax += (eur * p.size) / size; p.late += (eur * p.size) / size; p.used += (shares * p.size) / size; }
  };
  for (const o of ops) {
    const key = same(o.ticker);
    const row = (pieces[key] ??= []);
    const months = FUND.has(key) ? 12 : 2;
    const n = o.shares ?? 0;
    if (o.type === 'buy') {
      const lot: Piece[] = [];
      for (let left = n; left > 1e-9; left -= 1) {
        const size = Math.min(1, left);
        lot.push({ lot: o.id, day: o.date, size, cost: (o.amountEur * size) / n, tax: (o.amountEur * size) / n, late: 0, bought: size, used: 0 });
      }
      let free = n;
      for (const s of sales) {
        if (s.key !== key || s.open <= 1e-7 || free <= 1e-7 || o.date > s.limit) continue;
        const take = Math.min(free, s.open);
        load(lot, take * s.per, take);
        s.deferred += take * s.per;
        s.open -= take;
        free -= take;
      }
      row.push(...lot);
      (buys[key] ??= []).push(o.date);
    } else if (o.type === 'sell') {
      const gone = cut(row, n);
      const each = o.amountEur / n;
      const sale: RefSale = { date: o.date, key, cost: total(gone, (p) => p.cost), result: o.amountEur - total(gone, (p) => p.tax), deferred: 0, open: 0, per: 0, limit: monthsFrom(o.date, months) };
      let size = 0;
      let loss = 0;
      for (const id of new Set(gone.map((p) => p.lot))) {
        const mine = gone.filter((p) => p.lot === id);
        const own = total(mine, (p) => p.size * each - (p.tax - p.late));
        const lost = total(mine, (p) => p.late) + Math.max(0, -own);
        if (lost > 1e-7) { size += total(mine, (p) => p.size); loss += lost; }
      }
      if (loss > 0.005) {
        sale.per = loss / size;
        sale.open = size;
        const from = monthsFrom(o.date, -months);
        const recent = (buys[key] ?? []).filter((d) => d >= from);
        const atStart = (after[key] ?? []).filter((x) => x.date < from).at(-1)?.size ?? 0;
        if (FUND.has(key) || recent.length !== 1 || atStart > 1e-6) {
          for (const id of new Set(row.map((p) => p.lot))) {
            const lot = row.filter((p) => p.lot === id);
            if (lot[0]!.day < from) continue;
            const take = Math.min(sale.open, total(lot, (p) => p.bought - p.used));
            if (take <= 1e-6) continue;
            load(lot, take * sale.per, take);
            sale.deferred += take * sale.per;
            sale.open -= take;
          }
        }
      }
      sales.push(sale);
    } else if (o.type === 'split') {
      for (const p of row) { p.size *= o.splitRatio!; p.bought *= o.splitRatio!; p.used *= o.splitRatio!; }
      for (const s of sales) if (s.key === key) { s.open *= o.splitRatio!; s.per /= o.splitRatio!; }
    } else if (o.type === 'scrip') {
      const k = 1 + n / total(row, (p) => p.size);
      for (const p of row) p.size *= k;
    } else if (o.type === 'transfer_out') travelling.set(o.transferRef!, cut(row, n));
    else if (o.type === 'transfer_in') {
      const moved = travelling.get(o.transferRef!)!;
      const k = n / total(moved, (p) => p.size);
      // Los que vienen de otro fondo son lotes distintos aunque procedan de la misma compra.
      row.push(...moved.map((p) => ({ ...p, lot: p.lot + o.id * 100_000, size: p.size * k, bought: p.size * k, used: p.used * k })));
      row.sort((a, b) => (a.day < b.day ? -1 : a.day > b.day ? 1 : 0));
    } else {
      const net = o.amountEur - o.fees;
      let taxed = net;
      if (o.type !== 'dividend' && net > 0 && (o.type === 'issue_premium' || o.date < '2017')) {
        const size = total(row, (p) => p.size);
        taxed = size > 1e-7 ? 0 : net;
        // Por acción, con el tope del coste de cada lote.
        for (const id of new Set(row.map((p) => p.lot))) {
          const lot = row.filter((p) => p.lot === id);
          const part = (net * total(lot, (p) => p.size)) / size;
          const tax = total(lot, (p) => p.tax);
          const down = Math.min(part, tax);
          taxed += part - down;
          for (const p of lot) p.tax -= tax > 0 ? (down * p.tax) / tax : 0;
        }
      } else if (o.type === 'issue_premium') taxed = 0;
      cash.push({ year: +o.date.slice(0, 4), rcm: o.type === 'rights_sale' ? 0 : taxed, gain: o.type === 'rights_sale' ? taxed : 0 });
    }
    (after[key] ??= []).push({ date: o.date, size: total(row, (p) => p.size) });
  }
  return { sales, pieces, cash };
}

/** Base del ahorro de cada año, con las dos clases de pérdidas pendientes en cajones por antigüedad. */
function referenceBase(r: Reference, from: number, to: number): Map<number, number> {
  const out = new Map<number, number>();
  const old = { g: [0, 0, 0, 0], m: [0, 0, 0, 0] };
  const spend = (box: number[], room: number) => {
    let spent = 0;
    for (let i = 0; i < 4; i++) { const x = Math.min(box[i]!, room - spent); box[i]! -= x; spent += x; }
    return spent;
  };
  for (let year = from; year <= to; year++) {
    let g = total(r.sales.filter((s) => +s.date.slice(0, 4) === year), (s) => s.result + s.deferred) + total(r.cash.filter((c) => c.year === year), (c) => c.gain);
    let m = total(r.cash.filter((c) => c.year === year), (c) => c.rcm);
    const share = year >= 2018 ? 0.25 : year === 2017 ? 0.2 : year === 2016 ? 0.15 : 0.1;
    let roomG = Math.max(0, g) * share;
    let roomM = Math.max(0, m) * share;
    if (g < 0 && m > 0) { const x = Math.min(-g, roomM); g += x; m -= x; roomM -= x; }
    else if (m < 0 && g > 0) { const x = Math.min(-m, roomG); m += x; g -= x; roomG -= x; }
    if (m > 0) m -= spend(old.m, m);
    if (g > 0) g -= spend(old.g, g);
    if (g > 0) g -= spend(old.m, Math.min(roomG, g));
    if (m > 0) m -= spend(old.g, Math.min(roomM, m));
    old.g = [...old.g.slice(1), Math.max(0, -g)];
    old.m = [...old.m.slice(1), Math.max(0, -m)];
    out.set(year, Math.max(0, g) + Math.max(0, m));
  }
  return out;
}

describe('registros al azar contra la cuenta de referencia', () => {
  it.each(Array.from({ length: 12 }, (_, i) => i))('tanda %i: 50 registros', (batch) => {
    for (let k = 0; k < 50; k++) {
      const seed = batch * 1000 + k;
      const ops = registry(seed, 10 + (k % 5) * 12);
      const app = computeLedger(ops, INSTRUMENTS);
      const ref = reference(ops);
      // La app reparte en céntimos en cada paso; la referencia no redondea nunca.
      const slack = 0.02 + ops.length * 0.01;
      const near = (got: number, want: number, what: string) => { if (!(Math.abs(got - want) <= slack)) expect.fail(`semilla ${seed}, ${what}: app ${got}, referencia ${want}`); };
      expect(app.issues, `semilla ${seed}`).toEqual([]);
      expect(app.sales).toHaveLength(ref.sales.length);
      app.sales.forEach((s, i) => {
        near(s.costEur, ref.sales[i]!.cost, `coste de la venta ${s.id}`);
        near(s.taxGainEur, ref.sales[i]!.result, `resultado de la venta ${s.id}`);
        near(s.deferredLossEur, ref.sales[i]!.deferred, `aplazado de la venta ${s.id}`);
      });
      for (const t of app.tickers) {
        const row = ref.pieces[t.ticker]!;
        expect(Math.abs(t.shares - total(row, (p) => p.size)), `semilla ${seed}: acciones de ${t.ticker}`).toBeLessThan(1e-4);
        near(t.costEur, total(row, (p) => p.cost), `coste de ${t.ticker}`);
        near(t.taxCostEur, total(row, (p) => p.tax), `coste fiscal de ${t.ticker}`);
      }
      const years = computeTaxYears(app, 2026);
      if (!years.length) continue;
      const base = referenceBase(ref, years[0]!.year, years.at(-1)!.year);
      for (const y of years) if (Math.abs(y.taxBase - base.get(y.year)!) > slack * 4) expect.fail(`semilla ${seed}, base de ${y.year}: app ${y.taxBase}, referencia ${base.get(y.year)}`);
    }
  });

  /** Los mismos registros los recorre el servidor (ParityTest.java): acciones de cada posición, calculadas por la referencia. */
  const forServer = () => Array.from({ length: 30 }, (_, k) => {
    const operations = registry(90_000 + k, 25);
    const { pieces } = reference(operations);
    return {
      seed: 90_000 + k,
      operations: operations.map((o) => ({ id: o.id, date: o.date, ticker: o.ticker, type: o.type, shares: o.shares, amountEur: o.amountEur, fees: o.fees, splitRatio: o.splitRatio, transferRef: o.transferRef ?? null })),
      shares: Object.fromEntries(Object.entries(pieces).map(([t, row]) => [t, Math.round(total(row, (p) => p.size) * 1e6) / 1e6])),
    };
  });
  it('los registros que se comparan con el servidor son los de la referencia', () => {
    expect(casos).toEqual(forServer());
  });
});
