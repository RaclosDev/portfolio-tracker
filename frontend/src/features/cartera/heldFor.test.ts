import { expect, it } from 'vitest';
import { heldFor } from './heldFor.ts';

it('dice el tiempo con palabras, sin que parezca un intervalo', () => {
  const now = new Date(2026, 11, 22);
  expect(heldFor('2025-10-20', now)).toBe('1 año y 2 meses');
  expect(heldFor('2024-12-22', now)).toBe('2 años');
  expect(heldFor('2026-11-22', now)).toBe('1 mes');
  expect(heldFor('2026-12-21', now)).toBe('1 día');
});
