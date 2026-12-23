import { describe, expect, it } from 'vitest';
import { computeLedger, putBackOrder, sortOperations, type Operation, type OperationType } from '@/shared';
import { currentIds, laterThatDay, recovered } from './putBack.ts';

const op = (id: number, type: OperationType, amountEur: number, o: Partial<Operation> = {}): Operation => ({
  id, date: '2026-03-02', ticker: 'SAN', type, shares: 10, price: amountEur / 10, fees: 0, fxRate: 1, amountEur, withholdingEs: null,
  withholdingForeign: null, splitRatio: null, broker: null, notes: null, needsReview: false, source: 'manual', sourceRef: null, lotRef: null,
  dayOrder: null, transferRef: null, version: 0, createdAt: '', updatedAt: '', ...o,
});
const gain = (ops: Operation[]) => computeLedger(ops).byTicker.get('SAN')!.sales.map((s) => s.gainEur);
const names = (ops: Operation[]) => sortOperations(ops).map((o) => o.notes);
/** Borra una y la recupera con un número nuevo, como hacen el diálogo y el servidor. */
let next = 1000;
function restore(ops: Operation[], gone: Operation, later: number[]) {
  const back = { ...gone, id: next++ };
  const order = putBackOrder(ops, back, currentIds(later));
  recovered(gone.id, back.id);
  return [...ops, back].map((o) => (order.has(o.id) ? { ...o, dayOrder: order.get(o.id)! } : o));
}
const roundTrip = (ops: Operation[], id: number) => {
  const gone = ops.find((o) => o.id === id)!;
  return restore(ops.filter((o) => o !== gone), gone, laterThatDay(ops, gone, []));
};

describe('recuperar una operación borrada', () => {
  it('vuelve a su puesto y la venta gasta el mismo lote', () => {
    const ops = [op(1, 'buy', 100, { notes: 'a' }), op(2, 'buy', 200, { notes: 'b' }), op(3, 'sell', 300, { date: '2026-06-01', notes: 'v' })];
    const after = roundTrip(ops, 1);
    expect(gain(ops)).toEqual([200]);
    expect(gain(after)).toEqual([200]);
    expect(after.find((o) => o.id === 2)!.dayOrder).toBeNull(); // las que no hace falta tocar se quedan como estaban
  });

  it('cada una de varias del mismo día, con y sin orden, y empatadas', () => {
    let base = 100;
    const day = (orders: (number | null)[]) => orders.map((dayOrder, i) => op(base++, i === 2 ? 'sell' : 'buy', 100 * (i + 1), { dayOrder, notes: 'abcd'[i]! }));
    for (const orders of [[null, null, null, null], [1, 2, 3, 4], [5, 5, 7, null], [null, 1, null, 1], [2, null, null, 2]]) {
      for (const note of 'abcd') {
        const ops = day(orders);
        expect(names(roundTrip(ops, ops.find((o) => o.notes === note)!.id)), `${orders} · ${note}`).toEqual(names(ops));
      }
    }
  });

  it('si ya queda en su sitio no se numera nada', () => {
    const ops = [op(21, 'buy', 100), op(22, 'buy', 200), op(23, 'sell', 300)];
    expect(roundTrip(ops, 22).every((o) => o.dayOrder == null)).toBe(true);
  });

  it('borrar varias seguidas y deshacerlas del último al primero, o al revés', () => {
    let base = 500;
    for (const [first, second] of ['ab', 'ba', 'ac', 'ca', 'bc', 'cb']) for (const lifo of [true, false]) {
      const ops = ['a', 'b', 'c'].map((notes, i) => op(base++, 'buy', 100 * (i + 1), { notes }));
      const x = ops.find((o) => o.notes === first)!, y = ops.find((o) => o.notes === second)!;
      const laterX = laterThatDay(ops, x, []), noX = ops.filter((o) => o !== x), laterY = laterThatDay(noX, y, []);
      const left = noX.filter((o) => o !== y);
      const end = lifo ? restore(restore(left, y, laterY), x, laterX) : restore(restore(left, x, laterX), y, laterY);
      expect(names(end), `${first},${second},${lifo}`).toEqual(['a', 'b', 'c']);
    }
  });

  it('solo cuentan las del mismo valor o el mismo ISIN', () => {
    const ops = [op(41, 'buy', 100), op(42, 'buy', 100, { ticker: 'KO' }), op(43, 'buy', 100, { ticker: 'SAN2' })];
    expect(laterThatDay(ops, ops[0]!, [{ ticker: 'SAN', isin: 'X' }, { ticker: 'SAN2', isin: 'X' }])).toEqual([43]);
  });
});
