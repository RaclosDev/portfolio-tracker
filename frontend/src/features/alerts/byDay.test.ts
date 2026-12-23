import { expect, it } from 'vitest';
import { byDay } from './byDay.ts';

it('agrupa los avisos por el día de aquí, con hoy y ayer por su nombre', () => {
  const at = (...d: [number, number, number, number, number]) => ({ at: new Date(...d).toISOString() });
  const out = byDay([at(2026, 11, 23, 0, 5), at(2026, 11, 22, 23, 55), at(2026, 11, 22, 0, 1), at(2026, 11, 20, 9, 0), at(2025, 11, 20, 9, 0)], new Date(2026, 11, 23, 13, 0));
  expect(out.map((d) => [d.day, d.alerts.length])).toEqual([['Hoy', 1], ['Ayer', 2], ['20 de diciembre', 1], ['20 de diciembre de 2025', 1]]);
  expect(byDay([])).toEqual([]);
});
