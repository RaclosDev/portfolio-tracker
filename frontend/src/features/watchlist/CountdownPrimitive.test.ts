import type { SeriesAttachedParameter, SeriesType, Time } from 'lightweight-charts';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { CountdownPrimitive, formatCountdown, msToBarClose, msToClose, msToPeriodClose } from './CountdownPrimitive.ts';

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

  describe('lo que falta para que acabe la vela de días, semanas o meses', () => {
    const H = 3_600_000;
    const D = 24 * H;
    // Miércoles 23 de diciembre de 2026, 12:00 en Madrid.
    const wed = new Date('2026-12-23T11:00:00Z');
    const left = (symbol: string, step: 'D' | 'W' | 'M' = 'D', now = wed, n = 1, days: string[] = []) => msToPeriodClose(now, symbol, step, n, days.map((t) => ({ t })));

    it('cada bolsa con su cierre, y las criptomonedas a medianoche UTC', () => {
      expect(left('IBE.MC')).toBe(5.5 * H);
      expect(left('NOVO-B.CO')).toBe(5 * H);
      expect(left('NOKIA.HE')).toBe(5.5 * H);
      expect(left('AAPL')).toBe(10 * H);
      expect(left('BTC-USD')).toBe(13 * H);
      expect(left('BTC-USD', 'D', new Date('2026-12-23T22:30:00Z'))).toBe(1.5 * H);
    });
    it('sin horario conocido, o con la bolsa cerrada, no cuenta', () => {
      expect(left('EURUSD=X')).toBeNull();
      expect(left('005930.KS')).toBeNull();
      expect(left('IBE.MC', 'W', new Date('2026-12-19T11:00:00Z'))).toBeNull();
      expect(left('IBE.MC', 'D', new Date('2026-12-23T17:00:00Z'))).toBeNull();
    });
    it('la semana acaba el viernes (en cripto, el domingo) y el mes, en su último día de bolsa', () => {
      expect(left('IBE.MC', 'W')).toBe(2 * D + 5.5 * H);
      expect(left('BTC-USD', 'W', new Date('2026-12-19T11:00:00Z'))).toBe(D + 13 * H);
      expect(left('IBE.MC', 'M')).toBe(8 * D + 5.5 * H);
      // El 31 de enero de 2027 es domingo: el mes acaba el viernes 29.
      expect(left('IBE.MC', 'M', new Date('2027-01-28T11:00:00Z'))).toBe(D + 5.5 * H);
    });
    it('varias juntas: hasta que acaba la última del grupo', () => {
      // Grupos de 3 desde la primera: 18, 21 y 22 | 23, 24 y 25.
      expect(left('IBE.MC', 'D', wed, 3, ['2026-12-18', '2026-12-21', '2026-12-22', '2026-12-23'])).toBe(2 * D + 5.5 * H);
      // Sin la vela de hoy todavía, lo mismo.
      expect(left('IBE.MC', 'D', wed, 3, ['2026-12-18', '2026-12-21', '2026-12-22'])).toBe(2 * D + 5.5 * H);
      // La segunda del grupo: hasta mañana. Con el fin de semana en medio, hasta el lunes.
      expect(left('IBE.MC', 'D', wed, 3, ['2026-12-22', '2026-12-23'])).toBe(D + 5.5 * H);
      expect(left('IBE.MC', 'D', new Date('2026-12-18T11:00:00Z'), 2, ['2026-12-18'])).toBe(3 * D + 5.5 * H);
      expect(left('IBE.MC', 'W', wed, 3, ['2026-12-21'])).toBe(16 * D + 5.5 * H);
      expect(left('IBE.MC', 'M', wed, 3, ['2026-11-02', '2026-12-01'])).toBe(37 * D + 5.5 * H);
    });
    it('con un cambio de hora en medio', () => {
      expect(left('IBE.MC', 'M', new Date('2026-10-23T10:00:00Z'))).toBe(7 * D + 6.5 * H);
    });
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
