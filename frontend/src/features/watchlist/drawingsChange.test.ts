import type { ChartDrawing } from '@/shared';
import { describe, expect, it } from 'vitest';
import { applyChange, inverse, slim } from './drawingsChange.ts';

const d = (id: string, p = 1, extra: Partial<ChartDrawing> = {}): ChartDrawing => ({ id, type: 'hline', points: [{ t: '2026-11-17', p }], ...extra });
const [a, b, c, x] = [d('a'), d('b'), d('c'), d('x', 99)];
const ids = (list: ChartDrawing[]) => list.map((y) => y.id).join('');

describe('cambios de dibujos sobre la lista de otro dispositivo', () => {
  it('sobre su propia lista da justo el resultado, y el contrario la devuelve', () => {
    let seed = 7;
    const rnd = (n: number) => (seed = (seed * 1103515245 + 12345) % 2 ** 31) % n;
    const some = () => 'abcdefg'.split('').filter(() => rnd(3) > 0).map((id) => d(id, rnd(4), rnd(2) ? { color: '#fff' } : {})).sort(() => rnd(3) - 1);
    for (let i = 0; i < 500; i++) {
      const change = { before: some(), after: some() };
      expect(applyChange(change.before, change)).toEqual(change.after);
      expect(applyChange(change.after, inverse(change))).toEqual(change.before);
      expect(applyChange(change.after, change)).toEqual(change.after);
      // Lo que se guarda en el navegador hace lo mismo sobre cualquier lista.
      const elsewhere = [...some(), x];
      expect(applyChange(elsewhere, slim(change))).toEqual(applyChange(elsewhere, change));
    }
  });

  it('sin lo que no toca, salvo que cambie el orden', () => {
    expect(slim({ before: [a, b], after: [a, b, c] })).toEqual({ before: [], after: [c] });
    expect(slim({ before: [a, b], after: [b, a] })).toEqual({ before: [a, b], after: [b, a] });
  });

  it('añadir, borrar y borrar todo no tocan lo del otro', () => {
    expect(ids(applyChange([a, x], { before: [a], after: [a, b] }))).toBe('axb');
    expect(ids(applyChange([a, b, x], { before: [a, b], after: [b] }))).toBe('bx');
    expect(ids(applyChange([a, b, x], { before: [a, b], after: [] }))).toBe('x');
  });

  it('mover aquí y cambiar el color allí conserva las dos cosas', () => {
    expect(applyChange([d('a', 1, { color: '#f00' })], { before: [a], after: [d('a', 5)] })).toEqual([d('a', 5, { color: '#f00' })]);
  });

  it('lo retocado aquí y borrado allí se queda; lo no tocado y borrado allí, no vuelve', () => {
    expect(applyChange([], { before: [a, b], after: [d('a', 5), b] })).toEqual([d('a', 5)]);
  });

  it('traer al frente ordena los propios y deja los ajenos en su sitio', () => {
    expect(ids(applyChange([a, x, b, c], { before: [a, b, c], after: [b, c, a] }))).toBe('bxca');
  });
});
