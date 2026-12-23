import { sortOperations, type Instrument, type Operation } from '@/shared';

/** Número nuevo de cada operación recuperada en esta visita: al deshacer varias, unas se nombran a otras por el viejo. */
const reborn = new Map<number, number>();
/** Las borradas que aún se pueden recuperar: también cuentan como «las de detrás» de otra que se borre después. */
const gone = new Map<number, Operation>();
export function recovered(oldId: number, newId: number) {
  reborn.set(oldId, newId);
  gone.delete(oldId);
}
export const currentIds = (ids: readonly number[]) => ids.map((id) => {
  while (reborn.has(id)) id = reborn.get(id)!;
  return id;
});

/** Al borrar `op`: las del mismo valor (o su ISIN) que van detrás ese día. Al recuperarla tiene que volver delante de ellas. */
export function laterThatDay(operations: readonly Operation[], op: Operation, instruments: readonly Pick<Instrument, 'ticker' | 'isin'>[]): number[] {
  const key = (ticker: string) => instruments.find((i) => i.ticker === ticker)?.isin ?? ticker;
  gone.set(op.id, op);
  const all = [...operations.filter((o) => !gone.has(o.id)), ...gone.values()];
  const day = sortOperations(all.filter((o) => o.date === op.date && key(o.ticker) === key(op.ticker)));
  return day.slice(day.indexOf(op) + 1).map((o) => o.id);
}
