import { describe, expect, it } from 'vitest';
import { compactLabels, niceTicks, percentLabels } from './niceTicks.ts';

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

describe('cifras del eje', () => {
  const plain = (labels: string[]) => labels.map((l) => l.replace(/\u00a0/g, ' '));
  it('con ganancias de céntimos no se repiten', () => {
    expect(compactLabels(niceTicks(-0.02, 0.18))).toEqual(['0', '0,05', '0,1', '0,15']);
  });
  it('un valor grande que apenas se mueve tampoco', () => {
    expect(plain(compactLabels([12_250, 12_300, 12_350]))).toEqual(['12,25 mil', '12,3 mil', '12,35 mil']);
    expect(plain(compactLabels([1_230_000, 1_235_000, 1_240_000]))).toEqual(['1,23 M', '1,235 M', '1,24 M']);
  });
  it('con saltos normales salen como siempre', () => {
    expect(plain(compactLabels([0, 5000, 10_000]))).toEqual(['0', '5 mil', '10 mil']);
    expect(plain(compactLabels([0, 2500, 5000, 7500]))).toEqual(['0', '2,5 mil', '5 mil', '7,5 mil']);
  });
  it('en «vs índice», lo mismo con los porcentajes', () => {
    expect(percentLabels([0, 0.0005, 0.001])).toEqual(['0 %', '0,05 %', '0,1 %']);
    expect(percentLabels([-0.05, 0, 0.05])).toEqual(['-5 %', '0 %', '5 %']);
  });
  it('nunca hay dos iguales', () => {
    for (const [a, b] of [[-0.004, 0.03], [0, 0.9], [999, 1003], [99_990, 100_020], [1e6, 1.0004e6], [-3, 12]] as const) {
      const labels = compactLabels(niceTicks(a, b));
      expect(new Set(labels).size).toBe(labels.length);
    }
  });
});
