import { describe, expect, it } from 'vitest';
import { withMoves } from './alertMoves.ts';

type A = { id: string; price: number; op: 'above' | 'below' };
/** Lo que hace el gráfico al soltar un aviso: parte de la lista con lo pendiente y apunta el movimiento. */
const drag = (list: A[], moved: Map<string, A>, id: string, price: number) => {
  const next = withMoves(list, moved).map((a) => (a.id === id ? { ...a, price } : a));
  moved.set(id, next.find((a) => a.id === id)!);
  return next;
};

describe('arrastrar avisos de precio seguidos (F6)', () => {
  const server: A[] = [{ id: 'a', price: 10, op: 'above' }, { id: 'b', price: 20, op: 'above' }];

  it('el segundo guardado lleva también el primer movimiento, aunque la caché siga vieja', () => {
    const moved = new Map<string, A>();
    drag(server, moved, 'a', 11);
    // El guardado de «a» no ha vuelto: la lista que llega al componente es la misma de antes.
    const second = drag(server, moved, 'b', 22);
    expect(second).toEqual([{ id: 'a', price: 11, op: 'above' }, { id: 'b', price: 22, op: 'above' }]);
  });

  it('un movimiento deja de estar pendiente cuando la lista del servidor ya lo trae', () => {
    const moved = new Map<string, A>();
    drag(server, moved, 'a', 11);
    const fresh = [{ id: 'a', price: 11, op: 'above' as const }, server[1]!];
    expect(withMoves(fresh, moved)).toEqual(fresh);
    expect(moved.size).toBe(0);
    // Un aviso borrado entre medias tampoco vuelve.
    drag(server, moved, 'b', 25);
    expect(withMoves([server[0]!], moved)).toEqual([server[0]]);
    expect(moved.size).toBe(0);
  });
});
