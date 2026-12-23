import { computeMetrics, localToday, type Item, type Settings, type WatchlistRow } from '@/shared';
import { nextLevels } from './sell.ts';

/** Precios cambiados en la tabla que el servidor aún no ha confirmado, por valor. */
export type LevelEdits = Readonly<Record<number, Partial<Pick<Item, 'buyPrices' | 'sellPrices'>>>>;

/**
 * Guarda los precios cambiados en la tabla. Cada guardado manda la lista entera de compra (o de venta), así que el
 * segundo cambio tiene que partir de lo que dejó el primero aunque el servidor no haya contestado: antes partía de la
 * fila de siempre y lo deshacía. Los envíos de un mismo valor van en orden, de uno en uno.
 */
export function createLevelSaver(
  send: (id: number, data: LevelEdits[number]) => Promise<unknown>,
  onChange: (edits: LevelEdits) => void,
) {
  let edits: LevelEdits = {};
  const last = new Map<number, Promise<unknown>>();
  const set = (next: LevelEdits) => onChange((edits = next));
  return (item: Pick<Item, 'id' | 'buyPrices' | 'sellPrices'>, side: 'buy' | 'sell', index: number, value: number | null | ((current: readonly number[]) => number[])): Promise<unknown> => {
    const { id } = item;
    const field = side === 'sell' ? 'sellPrices' : 'buyPrices';
    const current = edits[id]?.[field] ?? item[field] ?? [];
    const next = typeof value === 'function' ? value(current) : nextLevels(current, index, value);
    set({ ...edits, [id]: { ...edits[id], [field]: next } });
    const saved = (last.get(id) ?? Promise.resolve()).catch(() => undefined).then(() => send(id, { [field]: next }));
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
