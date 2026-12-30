import { expect, it } from 'vitest';
import { operationInputSchema, type Operation } from '@/shared';
import { otherHalf, sameOperation } from './transferPair.ts';

const op = (id: number, type: Operation['type'], transferRef: string | null): Operation =>
  ({ ...operationInputSchema.parse({ date: '2026-03-02', ticker: `F${id}`, type, shares: 10, amountEur: 100, ...(transferRef ? { transferRef } : {}) }), id, version: 0, createdAt: '', updatedAt: '' });

it('la otra mitad es la de su referencia y del otro sentido; en camino o sin ser traspaso, ninguna', () => {
  const all = [op(1, 'transfer_out', 'T1'), op(2, 'transfer_in', 'T1'), op(3, 'transfer_out', 'T2'), op(4, 'buy', null)];
  expect(all.map((o) => otherHalf(all, o)?.id)).toEqual([2, 1, undefined, undefined]);
});

it('reconoce lo que se envió aunque la versión sea otra', () => {
  const saved = { ...op(1, 'transfer_out', 'T1'), version: 4 };
  const sent = operationInputSchema.parse(op(1, 'transfer_out', 'T1'));
  expect(sameOperation(saved, sent)).toBe(true);
  expect(sameOperation({ ...saved, amountEur: 101 }, sent)).toBe(false);
});
