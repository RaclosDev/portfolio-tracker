/** Lo que hace falta de un aviso de precio para moverlo. */
interface Movable { id: string; price: number; op: string }

/**
 * Avisos con los movimientos que aún no han vuelto del servidor. Los avisos se guardan como lista entera y la lista
 * de la caché no se pone al día hasta que vuelve el guardado: al arrastrar dos avisos seguidos, el segundo guardado
 * salía de la lista vieja y deshacía el primero. Un movimiento deja de estar pendiente cuando la lista ya lo trae (o
 * el aviso ya no existe). `moved` se actualiza en el sitio.
 */
export function withMoves<A extends Movable>(alerts: readonly A[], moved: Map<string, A>): A[] {
  for (const [id, m] of moved) {
    const a = alerts.find((x) => x.id === id);
    if (!a || (a.price === m.price && a.op === m.op)) moved.delete(id);
  }
  return alerts.map((a) => moved.get(a.id) ?? a);
}
