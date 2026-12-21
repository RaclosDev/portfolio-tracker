import { describe, expect, it } from 'vitest';
import { contrastRatio, legible, parseColor } from './legible.ts';

const ratio = (a: string, b: string) => contrastRatio(parseColor(a)!, parseColor(b)!);

describe('texto de la leyenda legible en los dos temas (A4)', () => {
  const light = '#ffffff';
  const dark = '#14181e';
  it('los colores de TradingView que no llegan se acercan lo justo al negro o al blanco', () => {
    for (const c of ['#FF9800', '#F7A600', '#22ab94', '#089981', '#F23645', '#2962FF', '#7E57C2', '#FFEB3B']) {
      expect(ratio(legible(c, light), light), `${c} en claro`).toBeGreaterThanOrEqual(4.5);
      expect(ratio(legible(c, dark), dark), `${c} en oscuro`).toBeGreaterThanOrEqual(4.5);
    }
  });
  it('los que ya se leen no cambian', () => {
    expect(legible('#2962FF', light)).toBe('#2962FF');
    expect(legible('#FF9800', dark)).toBe('#FF9800');
  });
  it('lee rgb() y deja tal cual lo que no entiende', () => {
    expect(parseColor('rgba(8, 153, 129, 0.5)')).toEqual([8, 153, 129]);
    expect(parseColor('#abc')).toEqual([170, 187, 204]);
    expect(legible('var(--x)', light)).toBe('var(--x)');
  });
});
