/** Efectivo por bróker, pesos objetivo y reparto de una aportación. */
import { shortCompany } from '../../lib/companyName.ts';
import { isFractional, plannedShares } from '../calc.ts';
import { brokerShares, NO_BROKER, type Ledger } from './ledger.ts';
import { instrumentKind } from './kind.ts';
import { cents, splitCents } from './money.ts';
import type { Operation } from './schemas.ts';
import type { HoldingRow } from './view.ts';

/** Saldo que el usuario ha escrito: desde entonces lo mueven las operaciones que apunte. */
export interface CashBalance {
  eur: number;
  /** Día en que se puso el saldo y última operación que había entonces. */
  date: string;
  lastOpId: number;
  /** Operaciones que ya contaba y que, borradas y recuperadas, han vuelto con otro número. */
  included?: number[];
}
export type CashBalances = Record<string, CashBalance>;

const isObject = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v != null && !Array.isArray(v);
const isNumber = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);
const isDate = (v: unknown): v is string => typeof v === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(v);

/** Lo guardado en la cuenta, sin lo que no se entienda (otra versión, una copia editada a mano). */
export function readCash(saved: unknown): CashBalances {
  if (!isObject(saved)) return {};
  return Object.fromEntries(Object.entries(saved).filter((e): e is [string, CashBalance] => {
    const v = e[1];
    return isObject(v) && isNumber(v.eur) && isDate(v.date) && isNumber(v.lastOpId)
      && (v.included === undefined || (Array.isArray(v.included) && v.included.every(isNumber)));
  }));
}

const brokerOf = (o: Pick<Operation, 'broker'>) => o.broker?.trim() || NO_BROKER;
const inBalance = (balance: CashBalance, id: number) => id <= balance.lastOpId || !!balance.included?.includes(id);

/** El efectivo tras recuperar una operación borrada, o null si no hay nada que anotar. */
export function recreatedInCash(cash: CashBalances, deleted: Pick<Operation, 'id' | 'broker' | 'date'>, newId: number): CashBalances | null {
  const broker = brokerOf(deleted);
  const balance = cash[broker];
  if (!balance || deleted.date < balance.date || !inBalance(balance, deleted.id)) return null;
  return { ...cash, [broker]: { ...balance, included: [...(balance.included ?? []).filter((id) => id !== deleted.id), newId] } };
}

export interface BrokerWealth {
  broker: string;
  /** null: falta el precio de algo de lo que hay en él. */
  stocksEur: number | null;
  /** null: nadie ha dicho cuánto efectivo hay. */
  cashEur: number | null;
  /** Lo que han movido las operaciones apuntadas después de poner el saldo. */
  movedEur: number;
  since: string | null;
}

/** Valor de las posiciones en cada bróker, en céntimos que suman justo el de todas. */
export function valueByBroker(open: readonly HoldingRow[]): Map<string, number> {
  const out = new Map<string, number>();
  for (const r of open) {
    if (r.valueEur == null || r.ledger.shares <= 0) continue;
    const brokers = brokerShares(r.ledger);
    const parts = splitCents(r.valueEur, brokers.map(([, n]) => n / r.ledger.shares));
    brokers.forEach(([b], i) => out.set(b, cents((out.get(b) ?? 0) + parts[i]!)));
  }
  return out;
}

/**
 * Patrimonio por bróker. Al saldo escrito se le suman las ventas y los cobros netos y se le restan las compras que se
 * apunten después, si no son de una fecha anterior: importar el historial antiguo no debe mover el saldo de hoy.
 */
export function wealthByBroker(args: {
  open: readonly HoldingRow[]; operations: readonly Operation[]; ledger: Pick<Ledger, 'income'>; cash: CashBalances; today: string;
}): BrokerWealth[] {
  const { open, operations, ledger, cash, today } = args;
  const out = new Map<string, BrokerWealth>();
  const get = (broker: string) => {
    let w = out.get(broker);
    if (!w) out.set(broker, (w = { broker, stocksEur: 0, cashEur: null, movedEur: 0, since: null }));
    return w;
  };
  for (const [b, eur] of valueByBroker(open)) get(b).stocksEur = eur;
  for (const r of open) if (r.valueEur == null) for (const [b] of brokerShares(r.ledger)) get(b).stocksEur = null;
  const income = new Map(ledger.income.map((i) => [i.id, i.econEur - (i.withholdingEs ?? 0)]));
  for (const [broker, balance] of Object.entries(cash)) {
    const w = get(broker);
    w.since = balance.date;
    for (const o of operations) {
      if (inBalance(balance, o.id) || o.date < balance.date || o.date > today || brokerOf(o) !== broker) continue;
      w.movedEur += o.type === 'buy' ? -o.amountEur : o.type === 'sell' ? o.amountEur - (o.withholdingEs ?? 0) : (income.get(o.id) ?? 0);
    }
    w.movedEur = cents(w.movedEur);
    w.cashEur = cents(balance.eur + w.movedEur);
  }
  return [...out.values()]
    .sort((a, b) => (b.stocksEur ?? 0) + (b.cashEur ?? 0) - (a.stocksEur ?? 0) - (a.cashEur ?? 0));
}

/** Peso que el usuario quiere para un valor. `ticker` es el de su posición o, si aún no lo tiene, lo que haya escrito. */
export interface Target {
  ticker: string;
  name: string;
  /** En fracción: 0,1 = 10 %. */
  weight: number;
}

export function readTargets(saved: unknown): Target[] {
  if (!Array.isArray(saved)) return [];
  return saved.filter((t): t is Target =>
    isObject(t) && typeof t.ticker === 'string' && typeof t.name === 'string' && isNumber(t.weight) && t.weight > 0 && t.weight <= 1);
}

export interface TargetRow extends Target {
  row: HoldingRow | null;
  valueEur: number;
  actual: number;
  /** Lo que sobra (+) o falta (−) para el objetivo. */
  gapEur: number;
}

/** Un nombre o ticker escrito a mano, sin tildes, mayúsculas ni espacios de más. */
export const plain = (s: string) => s.trim().normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();

/** El nombre corto, sin el «The» ni el «Company» de «The Coca-Cola Company». */
const brief = (s: string) => plain(shortCompany(s)).replace(/^the | (company|co\.?)$/g, '');
const words = (s: string) => plain(shortCompany(s)).split(/[^\p{L}\p{N}]+/u).filter(Boolean);
const only = <T,>(found: T[]): T | null => (found.length === 1 ? found[0]! : null);

/** La posición de un objetivo por su ticker, su símbolo o su nombre, también el corto si no hay otra igual. */
function namedPosition(text: string, open: readonly HoldingRow[]): HoldingRow | null {
  return open.find((r) => r.ticker === text || r.ledger.members.includes(text))
    ?? open.find((r) => [r.ticker, r.instrument?.symbol, r.name].some((x) => x && plain(x) === plain(text)))
    ?? only(open.filter((r) => brief(r.name) === brief(text)));
}

/** La única posición con todas las palabras de `text` en su nombre («Santander» en «Banco Santander»); con dos o más no se adivina. */
function wordsPosition(text: string, open: readonly HoldingRow[]): HoldingRow | null {
  const wanted = words(text);
  if (!wanted.some((w) => w.length > 2)) return null;
  return only(open.filter((r) => {
    // Sin nombre propio (sale su ticker) no hay palabras que comparar: «SAN» no es «SAN.PA».
    if ([r.ticker, r.instrument?.symbol].some((x) => x && plain(x) === plain(r.name))) return false;
    const own = words(r.name);
    return wanted.every((w) => own.includes(w));
  }));
}

/** Cada objetivo junto a lo que se tiene; el escrito antes de comprar se une a la posición al tenerla. */
export function targetRows(targets: readonly Target[], open: readonly HoldingRow[], totalEur: number): TargetRow[] {
  const named = targets.map((t) => namedPosition(t.ticker, open));
  // Por palabras, solo lo escrito a mano (el ticker de un valor vendido no es un nombre) y si la posición no es ya de otro objetivo.
  const taken = new Set(named);
  return targets.map((t, i) => {
    let row = named[i]!;
    if (!row && plain(t.ticker) === plain(t.name)) {
      const found = wordsPosition(t.ticker, open);
      if (found && !taken.has(found)) taken.add(row = found);
    }
    const valueEur = row?.valueEur ?? 0;
    return { ...t, row, valueEur, actual: totalEur ? valueEur / totalEur : 0, gapEur: cents(valueEur - t.weight * totalEur) };
  });
}

export interface ContributionPart {
  target: TargetRow;
  eur: number;
  /** Acciones enteras que caben (en cripto, la fracción); null sin precio o en un fondo, que se compra por importe. */
  shares: number | null;
  /** Lo que se compra de verdad: las acciones enteras o, si admite decimales, todo lo suyo. */
  cost: number;
  /** Peso después de comprar eso. */
  after: number;
}

/**
 * Reparte una aportación comprando, sin vender nada, para acercarse a los objetivos: primero lo que va más retrasado
 * respecto al suyo, hasta igualarlos a todos. `leftEur`: lo que no hace falta para llegar (los objetivos no suman 100 %).
 */
export function splitContribution(rows: readonly TargetRow[], totalEur: number, amountEur: number): { parts: ContributionPart[]; leftEur: number } {
  const after = totalEur + amountEur;
  const need = (level: number) => rows.map((r) => Math.max(0, r.weight * level - r.valueEur));
  const sum = (xs: number[]) => xs.reduce((s, x) => s + x, 0);
  // Se sube el nivel hasta gastar la aportación; por encima de la cartera que quedará, los objetivos ya están cumplidos.
  let lo = 0;
  let hi = after;
  if (sum(need(hi)) > amountEur) {
    for (let i = 0; i < 100; i++) {
      const mid = (lo + hi) / 2;
      if (sum(need(mid)) > amountEur) hi = mid;
      else lo = mid;
    }
  } else lo = hi;
  const eur = need(lo).map(cents);
  const parts = rows.map((target, i) => {
    const r = target.row;
    const price = r?.price != null && r.fxRate ? r.price / r.fxRate : null;
    const type = r?.quote?.quoteType;
    const exact = price && !(r?.instrument && instrumentKind(r.instrument, type) === 'FUND') ? eur[i]! / price : null;
    // Lo que va por unidades, hacia abajo: aquí no se puede pasar del dinero que hay.
    const shares = exact == null ? null : isFractional(type) ? plannedShares(exact, type) : Math.floor(exact + 1e-9);
    return { target, eur: eur[i]!, shares, cost: shares != null ? cents(shares * price!) : eur[i]! };
  });
  const leftEur = Math.max(0, cents(amountEur - sum(eur)));
  // El pico que no llega a una acción no se invierte; lo que no tiene objetivo se da por invertido en otra cosa.
  const total = totalEur + sum(parts.map((p) => p.cost)) + leftEur;
  return { parts: parts.map((p) => ({ ...p, after: total ? (p.target.valueEur + p.cost) / total : 0 })), leftEur };
}
