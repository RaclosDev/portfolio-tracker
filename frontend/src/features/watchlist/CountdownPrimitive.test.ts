import type { SeriesAttachedParameter, SeriesType, Time } from 'lightweight-charts';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CountdownPrimitive, formatCountdown, msToClose, sessionClose } from './CountdownPrimitive.ts';

describe('cuenta atrás de la vela', () => {
  afterEach(() => vi.useRealTimers());

  it('un solo temporizador aunque se enganche otra vez, y ninguno al soltarla', () => {
    vi.useFakeTimers();
    let calls = 0;
    const cd = new CountdownPrimitive(() => { calls++; return 60_000 - calls * 1000; });
    const param = { requestUpdate: () => {}, series: { priceToCoordinate: () => 0 } } as unknown as SeriesAttachedParameter<Time, SeriesType>;
    // Cambiar el tipo de gráfico la engancha a la serie nueva sin soltarla de la anterior (la anterior ya no existe).
    cd.attached(param);
    cd.attached(param);
    calls = 0;
    vi.advanceTimersByTime(5000);
    expect(calls).toBe(5);
    cd.detached();
    calls = 0;
    vi.advanceTimersByTime(5000);
    expect(calls).toBe(0);
  });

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
