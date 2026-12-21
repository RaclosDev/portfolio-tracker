import { describe, expect, it } from 'vitest';
import { isMuted } from './alerts.ts';

describe('silenciar avisos', () => {
  it('isMuted respeta la fecha (incluida) y "siempre"', () => {
    expect(isMuted(null, '2026-11-07')).toBe(false);
    expect(isMuted('2026-11-07', '2026-11-07')).toBe(true);
    expect(isMuted('2026-11-06', '2026-11-07')).toBe(false);
    expect(isMuted('always', '2026-11-07')).toBe(true);
  });
});
