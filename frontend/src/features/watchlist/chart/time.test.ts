import { describe, expect, it } from 'vitest';
import { chartTime, crosshairTime, repeatedHour } from './time.ts';

const iso = (ms: number) => `${new Date(ms).toISOString().slice(0, 16)}Z`;
const range = (from: string, to: string, minutes: number) => {
  const out: string[] = [];
  for (let ms = Date.parse(from); ms <= Date.parse(to); ms += minutes * 60_000) out.push(iso(ms));
  return out;
};
/** Un formateador por zona: crear uno por vela (miles) llevaba cada caso a segundos, al borde del límite de la prueba. */
const wallClock = (tz: string) => {
  const format = new Intl.DateTimeFormat('es-ES', { timeZone: tz, hour: '2-digit', minute: '2-digit' });
  return (t: string) => format.format(new Date(t));
};

describe('tiempo de las velas intradía', () => {
  // Madrid el 25-oct-2026 a la 01:00Z; Nueva York el 1-nov a las 06:00Z; Lord Howe atrasa solo media hora.
  const cases: [string, string, string][] = [
    ['Europe/Madrid', '2026-10-24T18:00Z', '2026-10-25T12:00Z'],
    ['America/New_York', '2026-10-31T20:00Z', '2026-11-01T14:00Z'],
    ['Australia/Lord_Howe', '2026-04-03T20:00Z', '2026-04-05T04:00Z'],
    ['Europe/Madrid', '2026-03-28T18:00Z', '2026-03-29T12:00Z'],
  ];
  for (const [tz, from, to] of cases) {
    for (const minutes of [1, 5, 15, 30, 60]) {
      it(`${tz} desde ${from}, velas de ${minutes} min: siempre hacia delante y con su hora`, () => {
        const bars = range(from, to, minutes);
        const times = bars.map((t) => chartTime(t, tz) as number);
        expect(times.findIndex((x, i) => i > 0 && x <= times[i - 1]!)).toBe(-1);
        expect(times.map((x) => crosshairTime(x as never).slice(-5))).toEqual(bars.map(wallClock(tz)));
      });
    }
  }

  it('solo cambian las velas de la hora repetida', () => {
    const at = (t: string) => chartTime(t, 'Europe/Madrid') as number;
    expect(at('2026-10-25T00:30Z')).toBe(Date.parse('2026-10-25T02:30Z') / 1000);
    expect(repeatedHour(at('2026-10-25T00:30Z') as never)).toBeNull();
    expect(repeatedHour(at('2026-10-25T01:30Z') as never)).toBe('02:30');
    expect(at('2026-10-25T02:00Z')).toBe(Date.parse('2026-10-25T03:00Z') / 1000);
    expect(at('2026-07-01T10:00Z')).toBe(Date.parse('2026-07-01T12:00Z') / 1000);
  });

  it('la fecha de una vela diaria va tal cual y la cruz la escribe como la librería', () => {
    expect(chartTime('2026-11-24', 'Europe/Madrid')).toBe('2026-11-24');
    expect(crosshairTime('2026-11-24')).toBe("24 nov '26");
  });
});
