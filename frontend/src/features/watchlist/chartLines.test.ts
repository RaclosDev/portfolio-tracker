import { describe, expect, it } from 'vitest';
import { shortTitle } from './chartLines.ts';

describe('shortTitle', () => {
  it('abrevia compras y ventas a la letra y el número', () => {
    expect(shortTitle('Compra 1')).toBe('C1');
    expect(shortTitle('Venta 3')).toBe('V3');
  });
  it('acorta las demás líneas y recorta los nombres largos', () => {
    expect(shortTitle('Consenso')).toBe('Obj.');
    expect(shortTitle('Coste medio')).toBe('Coste');
    expect(shortTitle('ING')).toBe('ING');
    expect(shortTitle('Interactive Brokers')).toHaveLength(8);
  });
});
