import { describe, expect, it } from 'vitest';
import { niceTicks } from './niceTicks.ts';

describe('niceTicks', () => {
  it('da cortes redondos y pasa por el cero', () => {
    expect(niceTicks(-1400, 12400)).toEqual([0, 5000, 10000]);
    expect(niceTicks(980, 1130)).toEqual([1000, 1050, 1100]);
  });
  it('nunca deja el eje sin cortes', () => {
    for (const [a, b] of [[0, 1], [0.2, 0.9], [99, 101], [-7, 3], [123456, 987654]] as const) {
      const n = niceTicks(a, b).length;
      expect(n).toBeGreaterThanOrEqual(2);
      expect(n).toBeLessThanOrEqual(6);
    }
  });
});
