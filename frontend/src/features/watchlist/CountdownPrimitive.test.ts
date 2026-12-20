import { describe, expect, it } from 'vitest';
import { formatCountdown, msToClose, sessionClose } from './CountdownPrimitive.ts';

describe('cuenta atrás de la vela', () => {
  it('formato de TradingView', () => {
    expect(formatCountdown(65_000)).toBe('01:05');
    expect(formatCountdown(3_725_000)).toBe('01:02:05');
    expect(formatCountdown(2 * 86_400_000 + 5 * 3_600_000)).toBe('2d 05h');
  });

  it('cierre de cada bolsa', () => {
    expect(sessionClose('SAN.MC')).toEqual({ tz: 'Europe/Madrid', h: 17, m: 30 });
    expect(sessionClose('AMZN').tz).toBe('America/New_York');
  });

  it('lo que falta para el cierre de hoy en su zona', () => {
    // 15:00 en Nueva York (20:00 UTC en diciembre): falta una hora para las 16:00.
    expect(msToClose(new Date('2026-12-17T20:00:00Z'), 'America/New_York', 16, 0)).toBe(3_600_000);
  });
});
