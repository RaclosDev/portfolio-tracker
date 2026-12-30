import { expect, it } from 'vitest';
import { sameOperations } from './import.ts';
import { brokerRule } from './importFormats.ts';
import { instrumentInputSchema, type OperationData } from './schemas.ts';

/* Carteras al azar contra una cuenta aparte: cada operación lleva su número, y sameOperations no lo ve. Semilla fija. */
type Real = OperationData & { id: number };
const VALUES = ['AAA', 'BBB', 'CCC'], instruments = VALUES.map((ticker, i) => instrumentInputSchema.parse({ ticker, currency: i ? 'USD' : 'EUR', isin: `US000000000${i}` }));
const A = 'DEGIRO', B = 'XTB', DAYS = 120, cents = (v: number) => Math.round(v * 100) / 100, date = (d: number) => new Date(Date.UTC(2023, 0, 2 + d)).toISOString().slice(0, 10);
const isTrade = (o: OperationData) => o.type === 'buy' || o.type === 'sell';
let seed = 1, last = 0;
const random = (n: number) => (seed = (seed * 48271) % 2147483647) % n;
const op = (x: Partial<Real>): Real => ({ id: ++last, date: '', ticker: '', type: 'buy', shares: null, price: null, fees: 0, fxRate: 1, amountEur: 0, withholdingEs: null, withholdingForeign: null, splitRatio: null, broker: A, notes: null, needsReview: false, source: 'excel', sourceRef: null, lotRef: null, dayOrder: null, transferRef: null, ...x }) as Real;
/** Compras y ventas, varias el mismo día con la misma cantidad, y un cobro al mes. Los precios de cada bróker no coinciden nunca. */
function history(broker: string): Real[] {
  const out: Real[] = [], used = new Set<string>();
  for (let i = 0; i < 25; i++) {
    const d = random(DAYS), ticker = VALUES[random(3)]!, shares = 2 + random(4), fxRate = ticker === 'AAA' ? 1 : 1.1, type = random(5) ? 'buy' : 'sell';
    for (let k = random(3); k >= 0; k--) {
      const price = cents(100 + d / 10 + random(8) / 10 + (broker === A ? 0 : 0.8)), key = [d, ticker, type, price].join();
      if (!used.has(key)) out.push(op({ date: date(d), ticker, type, shares, price, fxRate, fees: 1, amountEur: cents((shares * price + (type === 'buy' ? 1 : -1)) / fxRate), broker }));
      used.add(key);
    }
  }
  for (const [i, ticker] of VALUES.entries()) for (let d = i * 7; d < DAYS; d += 30) out.push(op({ date: date(d), ticker, type: 'dividend', amountEur: 10 + d / 10 + i + (broker === A ? 0 : 3), broker }));
  return out;
}
const until = (all: Real[], d: number) => all.filter((o) => o.date <= date(d)), from = (all: Real[], d: number) => all.filter((o) => o.date >= date(d));
/** Importa `file` del más nuevo al más viejo y añade lo que sale marcado. */
function load(saved: Real[], file: Real[], broker: string, existing = instruments, incoming = existing) {
  const rows = file.map((o, i) => { const operation = { ...o, broker }; return { line: i + 2, label: o.ticker, errors: [], operation, proposed: operation, id: o.id }; }).sort((a, b) => b.operation.date.localeCompare(a.operation.date));
  const same = sameOperations(rows, { registered: [...saved], existing, incoming, sameBroker: brokerRule(broker) }), known = new Set(saved.map((o) => o.id)), out = { lost: 0, twice: 0, asked: 0 };
  for (const r of rows) {
    const old = known.has(r.id);
    if (same.asked.has(r)) out.asked++;
    else if (same.has(r)) out.lost += Number(!old);
    else { same.add(r.operation); out.twice += Number(old); saved.push(r.operation); }
  }
  return out;
}
/** El otro extracto del mismo bróker: otro cambio, y el coste del cambio dentro. */
const otherFile = (all: Real[]) => all.map((o) => o.fxRate === 1 || !isTrade(o) ? o : { ...o, fxRate: 1.0973, amountEur: cents((o.amountEur * 1.1) / 1.0973) });
/** Cada orden en dos ejecuciones, con el coste en la primera. */
const inParts = (all: Real[]) => all.flatMap((o) => {
  if (!isTrade(o) || o.shares! < 4) return [o];
  const first = cents(o.price! / o.fxRate);
  return [{ ...o, shares: 1, amountEur: first, fees: 0 }, { ...o, shares: o.shares! - 1, amountEur: cents(o.amountEur - first) }];
});
const move = (saved: Real[], which: (o: Real) => boolean) => { for (const o of saved) if (which(o)) o.broker = B; };

/** El otro extracto llama a cada valor por su ISIN, y el primero, por su código (452). */
const coded = VALUES.map((ticker, i) => instrumentInputSchema.parse({ ticker, currency: i ? 'USD' : 'EUR' })), byIsin = instruments.map((i) => ({ ...i, ticker: i.isin!, name: `Empresa ${i.ticker}` }));
const renamed = (all: Real[]) => all.map((o) => ({ ...o, ticker: byIsin[VALUES.indexOf(o.ticker)]!.ticker }));
/** Cada valor, a sus precios. */
const priced = (all: Real[]) => all.map((o) => { const more = VALUES.indexOf(o.ticker) * 37.13; return isTrade(o) ? { ...o, price: cents(o.price! + more), amountEur: cents(o.amountEur + (o.shares! * more) / o.fxRate) } : o; });

const NONE = { lost: 0, twice: 0, asked: 0 }, CALM = { lost: 0, twice: 0 };
const cases: Record<string, (check: (r: typeof NONE, ask?: boolean) => void) => void> = {
  'un bróker, archivos que se solapan': (check) => { const a = history(A), saved: Real[] = []; for (let k = 0; k < 4; k++) check(load(saved, from(until(a, 30 + random(90)), random(60)), A)); check(load(saved, a, A)); expect(saved).toHaveLength(a.length); },
  'dos brókeres con operaciones distintas': (check) => { const a = history(A), b = history(B), saved: Real[] = []; for (const [file, broker] of [[until(a, 60), A], [until(b, 60), B], [b, B], [a, A], [b, B]] as const) check(load(saved, file, broker)); expect(saved).toHaveLength(a.length + b.length); },
  'lo mismo cada día en los dos, a otro precio': (check) => {
    const a = history(A), saved: Real[] = [], b = a.map((o) => op({ ...o, id: ++last, price: o.price && o.price + 0.8, amountEur: cents(isTrade(o) ? o.amountEur + (o.shares! * 0.8) / o.fxRate : o.amountEur * 1.01) }));
    check(load(saved, a, A)); check(load(saved, b, B)); check(load(saved, a, A));
  },
  'todo movido y el archivo más largo': (check) => { const a = history(A), saved: Real[] = []; check(load(saved, until(a, 80), A)); move(saved, () => true); check(load(saved, a, A)); },
  'todo movido y su otro extracto': (check) => { const a = history(A), saved: Real[] = []; check(load(saved, until(a, 80), A)); move(saved, () => true); check(load(saved, otherFile(a), A)); },
  'todo movido y las órdenes partidas': (check) => { const a = history(A), saved: Real[] = []; check(load(saved, a, A)); move(saved, () => true); check(load(saved, inParts(a), A), true); },
  'un valor movido, con otro bróker de antes': (check) => {
    const a = history(A), b = history(B), saved: Real[] = [];
    check(load(saved, until(a, 80), A)); check(load(saved, until(b, 80), B)); move(saved, (o) => o.ticker === 'BBB' && o.broker === A);
    check(load(saved, otherFile(a), A), true);
  },
  'solo las compras y ventas movidas': (check) => { const a = history(A), saved: Real[] = []; check(load(saved, until(a, 80), A)); move(saved, isTrade); check(load(saved, otherFile(a), A)); },
  'su otro extracto, con otros nombres': (check) => { const a = priced(history(A)), saved: Real[] = []; check(load(saved, until(a, 80), A, coded)); check(load(saved, otherFile(renamed(a)), A, coded, byIsin), true); },
  'su otro extracto, con otros nombres y partidas': (check) => { const a = priced(history(A)), saved: Real[] = []; check(load(saved, a, A, coded)); check(load(saved, inParts(renamed(a)), A, coded, byIsin), true); },
  'dos listas de valores distintos, con otros nombres': (check) => { const a = priced(history(A)), b = renamed(priced(history(A))).map((o) => isTrade(o) ? { ...o, price: cents(o.price! + 0.37), amountEur: cents(o.amountEur + (o.shares! * 0.37) / o.fxRate) } : { ...o, amountEur: o.amountEur + 0.5 }), saved: Real[] = []; check(load(saved, a, A, coded)); check(load(saved, b, A, coded, byIsin)); },
  'su otro extracto, y partidas': (check) => { const a = history(A), saved: Real[] = []; check(load(saved, until(a, 80), A)); check(load(saved, otherFile(until(a, 80)), A)); check(load(saved, inParts(a), A)); },
};
it.each(Object.entries(cases))('al azar, %s: nada nuevo se queda fuera y nada repetido entra sin aviso', (_name, run) => {
  seed = 11;
  for (let k = 0; k < 40; k++) run((r, ask) => expect(ask ? { lost: r.lost, twice: r.twice } : r).toEqual(ask ? CALM : NONE));
});
