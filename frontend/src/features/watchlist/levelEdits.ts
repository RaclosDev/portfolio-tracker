import { computeMetrics, localToday, type Item, type Settings, type WatchlistRow } from '@/shared';
import { mergeLevels } from '../../lib/itemMerge.ts';
import { whileSaving } from '../../lib/saving.ts';

/** Precios cambiados en la tabla que el servidor aún no ha confirmado, por valor. */
export type LevelEdits = Readonly<Record<number, Partial<Pick<Item, 'buyPrices' | 'sellPrices'>>>>;

/**
 * De los precios que se vieron a los que se dejan. `undo`: al deshacer, lo que ya no está como se dejó no se toca.
 * `known`: `from` y lo puesto antes en ese nivel sin saber si se guardó: cualquiera de los dos puede estar en la cuenta.
 * `over`: no se ha guardado, pero detrás iba otro cambio del mismo nivel, que es el que vale.
 */
export interface LevelChange { from: readonly number[]; to: readonly number[]; undo?: boolean; known?: readonly number[]; over?: boolean }

/** `change` no se ha guardado: los que van detrás y tocan el mismo nivel parten de lo que había antes. */
function lost(change: LevelChange, behind: LevelChange[]) {
  const old = change.from.filter((p) => !change.to.includes(p));
  const put = change.to.filter((p) => !change.from.includes(p));
  for (const next of behind) {
    if (!put.some((p) => next.from.includes(p) && !next.to.includes(p))) continue;
    const before = (list: readonly number[], keep: boolean) => list.flatMap((p) => (put.includes(p) ? [...old, ...(keep ? [p] : [])] : [p]));
    next.known = [...new Set([...(change.known ?? []).filter((p) => !change.from.includes(p)), ...before(next.known ?? next.from, true)])];
    next.from = before(next.from, false);
    change.over = true;
  }
}

/**
 * Guarda los precios cambiados en la tabla y los enseña desde ya. El segundo cambio parte de lo que dejó el primero aunque
 * el servidor no haya contestado: antes partía de la fila de siempre y lo deshacía. Los envíos de un mismo valor van en
 * orden, de uno en uno, y cada uno manda solo su cambio (ver `mergeLevels`).
 */
export function createLevelSaver(
  send: (id: number, field: 'buyPrices' | 'sellPrices', change: LevelChange) => Promise<unknown>,
  onChange: (edits: LevelEdits) => void,
) {
  let edits: LevelEdits = {};
  const last = new Map<number, Promise<unknown>>();
  /** Lo que aún no ha contestado, en orden, por valor y lado. */
  const queue: { id: number; field: string; change: LevelChange }[] = [];
  const set = (next: LevelEdits) => onChange((edits = next));
  return (item: Pick<Item, 'id' | 'buyPrices' | 'sellPrices'>, side: 'buy' | 'sell', make: (shown: readonly number[]) => LevelChange): Promise<unknown> => {
    const { id } = item;
    const field = side === 'sell' ? 'sellPrices' : 'buyPrices';
    const current = edits[id]?.[field] ?? item[field] ?? [];
    const change = make(current);
    set({ ...edits, [id]: { ...edits[id], [field]: mergeLevels(change.from, change.to, current, change.undo) } });
    const mine = { id, field, change };
    queue.push(mine);
    const saved = whileSaving((last.get(id) ?? Promise.resolve()).catch(() => undefined)).then(() => send(id, field, change)).catch((e: unknown) => {
      lost(change, queue.slice(queue.indexOf(mine) + 1).filter((q) => q.id === id && q.field === field).map((q) => q.change));
      throw e;
    }).finally(() => { queue.splice(queue.indexOf(mine), 1); });
    last.set(id, saved);
    return saved.finally(() => {
      if (last.get(id) !== saved) return; // hay otro detrás: lo pintado sigue siendo lo suyo
      last.delete(id);
      const { [id]: _done, ...rest } = edits;
      set(rest);
    });
  };
}

/** Las filas con los precios recién escritos ya puestos; las que no han cambiado, el mismo objeto (no se repintan). */
export function withLevelEdits(rows: WatchlistRow[], edits: LevelEdits, settings: Settings): WatchlistRow[] {
  if (!Object.keys(edits).length) return rows;
  return rows.map((row) => {
    const edit = edits[row.item.id];
    if (!edit) return row;
    const item = { ...row.item, ...edit };
    return { ...row, item, metrics: computeMetrics({ item, quote: row.quote, targets: row.targets, fxRate: row.metrics.fxRate, settings, today: localToday() }) };
  });
}
