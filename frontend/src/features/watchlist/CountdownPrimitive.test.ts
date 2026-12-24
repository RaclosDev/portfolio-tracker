import type { SeriesAttachedParameter, SeriesType, Time } from 'lightweight-charts';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CountdownPrimitive, formatCountdown, msToBarClose, msToClose, sessionClose } from './CountdownPrimitive.ts';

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

  describe('lo que falta para que acabe la vela intradía', () => {
    const at = (hour: string) => new Date(`2026-12-17T${hour}Z`);
    const bars = (...hours: string[]) => ['2026-12-16T18:30Z', ...hours.map((h) => `2026-12-17T${h}Z`)].map((t) => ({ t }));
    const MIN = 60_000;

    it('en Nueva York las velas van a y media, no en punto', () => {
      expect(msToBarClose(at('15:50:00'), bars('14:30', '15:30'), 60, 1, 'AAPL')).toBe(40 * MIN);
      expect(msToBarClose(at('15:50:00'), bars('14:30'), 240, 1, 'AAPL')).toBe(160 * MIN);
      expect(msToBarClose(at('15:50:00'), bars('14:30'), 60, 2, 'AAPL')).toBe(40 * MIN);
    });
    it('la última del día acaba con la sesión', () => {
      expect(msToBarClose(at('20:40:00'), bars('19:30', '20:30'), 60, 1, 'AAPL')).toBe(20 * MIN);
      expect(msToBarClose(at('20:40:00'), bars('14:30', '18:30'), 240, 1, 'AAPL')).toBe(20 * MIN);
      expect(msToBarClose(at('16:10:00'), bars('12:00', '16:00'), 240, 1, 'SAN.MC')).toBe(20 * MIN);
    });
    it('en punto donde empiezan en punto, y sin cierre lo que no cierra', () => {
      expect(msToBarClose(at('10:50:00'), bars('09:00', '10:00'), 60, 1, 'SAN.MC')).toBe(10 * MIN);
      expect(msToBarClose(at('22:50:00'), bars('21:00', '22:00'), 60, 1, 'BTC-USD')).toBe(10 * MIN);
    });
    it('la vela suelta con la hora del último precio no mueve la cuenta', () => {
      expect(msToBarClose(at('15:50:00'), bars('14:30', '15:30', '15:47'), 60, 1, 'AAPL')).toBe(40 * MIN);
    });
    it('sin la vela nueva todavía, sigue el paso de la anterior', () => {
      expect(msToBarClose(at('14:31:00'), bars(), 240, 1, 'AAPL')).toBe(239 * MIN);
      expect(msToBarClose(at('14:31:00'), bars(), 60, 2, 'AAPL')).toBeNull();
      expect(msToBarClose(at('14:31:00'), [], 60, 1, 'AAPL')).toBeNull();
    });
  });
});
