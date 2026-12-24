import type { Item, ItemPatch } from '@/shared';

/** Un cambio hecho en Vigilar por una compra o una venta recién apuntada: el valor como estaba y lo que se le cambió. */
export interface TradeChange { item: Item; patch: ItemPatch }

/** Lo que ha movido en Vigilar una operación recién apuntada, por si se deshace desde su propio aviso. */
export interface OperationTrace {
  undone: boolean;
  /** Lo que aún se está guardando: antes de devolver nada hay que esperar a que acabe. */
  pending: Promise<unknown>[];
  changes: TradeChange[];
  restore?: () => Promise<void>;
  /** Aviso con «Reintentar»: si la operación se deshace, ya no pinta nada. */
  notice?: number;
}

const same = (a: number[] | undefined, b: number[] | undefined) =>
  JSON.stringify([...(a ?? [])].sort((x, y) => x - y)) === JSON.stringify([...(b ?? [])].sort((x, y) => x - y));

/**
 * Cómo dejar cada valor igual que antes de la operación. La orden vuelve si nadie ha puesto otra entre tanto, y los
 * precios, si siguen como los dejó la operación: lo que se haya cambiado después no se pisa.
 */
export function undoPatches(changes: TradeChange[], now: Item[]): { id: number; patch: ItemPatch }[] {
  return [...new Set(changes.map((c) => c.item.id))].flatMap((id) => {
    const item = now.find((i) => i.id === id);
    if (!item) return [];
    const own = changes.filter((c) => c.item.id === id);
    const patch: ItemPatch = {};
    const buy = own.find((c) => c.patch.orderActive === false && c.item.orderActive)?.item;
    if (buy && !item.orderActive) Object.assign(patch, { orderActive: true, orderPrice: buy.orderPrice, orderUntil: buy.orderUntil } satisfies ItemPatch);
    const sell = own.find((c) => c.patch.sellOrderActive === false && c.item.sellOrderActive)?.item;
    if (sell && !item.sellOrderActive) Object.assign(patch, { sellOrderActive: true, sellOrderPrice: sell.sellOrderPrice, sellOrderUntil: sell.sellOrderUntil } satisfies ItemPatch);
    for (const key of ['buyPrices', 'sellPrices'] as const) {
      const moved = own.filter((c) => c.patch[key]);
      if (!moved.length) continue;
      const before = moved[0]!.item[key] ?? [];
      if (same(item[key], moved.at(-1)!.patch[key]) && !same(item[key], before)) patch[key] = before;
    }
    return Object.keys(patch).length ? [{ id, patch }] : [];
  });
}
