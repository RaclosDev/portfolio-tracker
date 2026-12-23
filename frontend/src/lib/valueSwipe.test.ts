import { describe, expect, it, vi } from 'vitest';
import { neighboursOf, swipeAxis, swipeEnd } from './valueSwipe.ts';

describe('deslizar entre valores', () => {
  it('los de al lado, y ninguno más allá de los extremos', () => {
    const go = vi.fn();
    const first = neighboursOf(['a', 'b', 'c'], 0, go);
    expect(first.prev).toBeUndefined();
    first.next!();
    expect(go).toHaveBeenLastCalledWith('b', 1);
    const last = neighboursOf(['a', 'b', 'c'], 2, go);
    expect(last.next).toBeUndefined();
    last.prev!();
    expect(go).toHaveBeenLastCalledWith('b', -1);
  });
  it('sin el valor en la lista no hay a dónde ir', () => {
    expect(neighboursOf(['a'], -1, vi.fn())).toEqual({ prev: undefined, next: undefined });
  });
  it('de lado solo si es claramente horizontal', () => {
    expect(swipeAxis(6, 3)).toBeNull();
    expect(swipeAxis(-30, 10)).toBe('x');
    expect(swipeAxis(30, 25)).toBe('y');
    expect(swipeAxis(0, 40)).toBe('y');
  });
  it('pasa si se arrastra bastante o se da un golpe rápido', () => {
    expect(swipeEnd(-80, 900)).toBe(1);
    expect(swipeEnd(80, 900)).toBe(-1);
    expect(swipeEnd(-40, 60)).toBe(1);
    expect(swipeEnd(-40, 600)).toBe(0);
    expect(swipeEnd(-12, 5)).toBe(0);
  });
});
