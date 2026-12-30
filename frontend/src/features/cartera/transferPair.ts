import type { Operation, OperationInput } from '@/shared';

const HALVES: Partial<Record<Operation['type'], Operation['type']>> = { transfer_out: 'transfer_in', transfer_in: 'transfer_out' };

/** La otra mitad de un traspaso entre fondos, si ya está apuntada. Sin referencia o en camino, ninguna. */
export function otherHalf(operations: readonly Operation[], op: Operation): Operation | undefined {
  const other = HALVES[op.type];
  return other && op.transferRef ? operations.find((o) => o.type === other && o.transferRef === op.transferRef) : undefined;
}

/** ¿Lo guardado es justo lo que se envió? La versión no cuenta. */
export const sameOperation = (saved: Operation, sent: OperationInput) =>
  (Object.keys(sent) as (keyof OperationInput)[]).every((k) => k === 'version' || (saved[k] ?? null) === (sent[k] ?? null));
