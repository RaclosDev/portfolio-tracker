/** Una orden de compra o de venta, tal como se guarda en un valor. */
export interface Order {
  active: boolean;
  price: number | null;
  until: string | null;
}

/** La única regla para guardarla: quitada, no queda ni su precio ni su fecha; sin precio, el primero de la lista. */
export const orderToSave = (active: boolean, price: number | null | undefined, until: string | null | undefined, levels: readonly number[] = []): Order =>
  active ? { active, price: price ?? levels[0] ?? null, until: until || null } : { active, price: null, until: null };

/** Con los nombres de los campos del valor. */
export const buyOrderFields = (o: Order) => ({ orderActive: o.active, orderPrice: o.price, orderUntil: o.until });
export const sellOrderFields = (o: Order) => ({ sellOrderActive: o.active, sellOrderPrice: o.price, sellOrderUntil: o.until });
