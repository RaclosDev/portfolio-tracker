/**
 * Lo que ha cambiado de un formulario respecto a los datos con los que se abrió. Hay que comparar con esos y no con los
 * de ahora: si otro dispositivo cambia algo mientras se edita, los datos se refrescan solos y el valor viejo del
 * formulario pasaría por un cambio, que al guardar pisaría el del otro.
 */
export function changes<T extends object>(opened: Partial<Record<keyof T, unknown>>, data: T): Partial<T> {
  const touched = new Set(Object.entries(data).filter(([k, v]) => JSON.stringify(v ?? null) !== JSON.stringify(opened[k as keyof T] ?? null)).map(([k]) => k));
  for (const order of ORDERS) if (order.some((k) => touched.has(k))) order.forEach((k) => touched.add(k));
  return Object.fromEntries(Object.entries(data).filter(([k]) => touched.has(k))) as Partial<T>;
}

/** Una orden es una sola cosa: suelto, su precio se guardaba en una orden que el otro dispositivo ya había quitado. */
const ORDERS = [['orderActive', 'orderPrice', 'orderUntil'], ['sellOrderActive', 'sellOrderPrice', 'sellOrderUntil']];
