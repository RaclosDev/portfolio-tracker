import { describe, expect, it } from 'vitest';
import { trapTarget } from './focusTrap.ts';

describe('Tab no sale de las ventanas del gráfico (A1)', () => {
  it('del último al primero y, con Mayúsculas, del primero (o de la ventana) al último', () => {
    expect(trapTarget(4, 3, false)).toBe(0);
    expect(trapTarget(4, 0, true)).toBe(3);
    expect(trapTarget(4, -1, true)).toBe(3);
    expect(trapTarget(4, -1, false)).toBe(0);
  });
  it('por dentro lo mueve el navegador', () => {
    expect(trapTarget(4, 1, false)).toBeNull();
    expect(trapTarget(4, 2, true)).toBeNull();
    expect(trapTarget(0, -1, false)).toBeNull();
  });
});
