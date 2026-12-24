import { expect, it } from 'vitest';
import { axisEnds, periodStart, rangeLabel } from './historyRange.ts';

it('selecciona meses y años naturales ajustando finales de mes, bisiestos y primera operación', () => {
  expect(periodStart('1m', '2026-03-31', '2020-01-01')).toBe('2026-02-28');
  expect(periodStart('1y', '2024-02-29', '2020-01-01')).toBe('2023-02-28');
  expect(periodStart('2y', '2026-11-11', '2020-01-01')).toBe('2024-11-11');
  expect(periodStart('5y', '2026-11-11', '2025-03-01')).toBe('2025-03-01');
  expect(periodStart('all', '2026-11-11', '2015-01-01')).toBe('2015-01-01');
  expect(periodStart('ytd', '2026-11-11', '2015-01-01')).toBe('2026-01-01');
  expect(periodStart('ytd', '2026-11-11', '2026-06-01')).toBe('2026-06-01');
});

it('una semana son siete días naturales, cinco sesiones, sin pasar de la primera operación', () => {
  expect(periodStart('1w', '2026-12-21', '2020-01-01')).toBe('2026-12-15');
  expect(periodStart('1w', '2026-12-20', '2020-01-01')).toBe('2026-12-14');
  expect(periodStart('1w', '2027-01-03', '2020-01-01')).toBe('2026-12-28');
  expect(periodStart('1w', '2026-12-24', '2026-12-21')).toBe('2026-12-21');
});

it('un solo día es una fecha, en el texto y en el eje', () => {
  expect(rangeLabel('2027-01-01', '2027-01-01')).toBe('el 1/1/2027');
  expect(rangeLabel('2027-01-01', '2027-01-02')).toBe('del 1/1/2027 al 2/1/2027');
  expect(axisEnds('2027-01-01', '2027-01-01', 50, 300, 12)).toEqual([{ x: 50, anchor: 'start', text: '1/1/2027' }]);
});

it('las dos fechas del eje no se pisan: si no caben, la primera se corre a la izquierda', () => {
  const [a, b] = axisEnds('2025-12-24', '2026-12-24', 100, 500, 12);
  expect([a!.x, b!.x]).toEqual([100, 500]);
  const tight = axisEnds('2025-12-24', '2026-12-24', 100, 294, 17);
  expect(tight[0]!.x).toBeLessThan(100);
  expect(tight[0]!.x).toBeGreaterThanOrEqual(0);
});
