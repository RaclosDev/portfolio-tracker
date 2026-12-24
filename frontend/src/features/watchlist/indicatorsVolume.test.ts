import type { Candle } from '@/shared';
import { describe, expect, it } from 'vitest';
import { sessionZone } from './CountdownPrimitive.ts';
import { mfi, vwap, vwmaS } from './indicators.ts';

const bar = (t: string, c: number, v?: number): Candle => ({ t, o: c, h: c, l: c, c, ...(v == null ? {} : { v }) });
const daily = (n: number, volume: (i: number) => number | undefined) =>
  Array.from({ length: n }, (_, i) => bar(new Date(Date.UTC(2026, 0, 1 + i)).toISOString().slice(0, 10), 10 + Math.sin(i) * 0.37, volume(i)));

describe('indicadores de volumen en casos raros (P3-15)', () => {
  // Con volumen al principio: la suma deslizante deja un resto que no es cero.
  const dried = daily(60, (i) => (i < 30 ? 1234567.89 / (i + 1) : 0));

  it('MFI sin volumen en la ventana: sin cifra, y no 100', () => {
    const v = mfi(dried, 14);
    expect(v.slice(45).every((x) => x == null)).toBe(true);
    expect(v[29]).toBeGreaterThan(0);
    expect(mfi(daily(20, () => undefined), 14).every((x) => x == null)).toBe(true);
  });

  it('MFI con todo subidas sigue siendo 100', () => {
    expect(mfi(Array.from({ length: 20 }, (_, i) => bar(`2026-01-${i + 10}`, i + 1, 100)), 14).at(-1)).toBe(100);
  });

  it('VWMA sin volumen en la ventana: sin cifra, y no 0', () => {
    const v = vwmaS(dried, 10);
    expect(v.slice(40).every((x) => x == null)).toBe(true);
    expect(v[29]).toBeGreaterThan(9);
  });

  it('VWAP: una vela sin volumen a mitad de sesión no deja hueco', () => {
    const b = [bar('2026-11-17T09:00Z', 10, 100), bar('2026-11-17T10:00Z', 50, 0), bar('2026-11-17T11:00Z', 20, 100)];
    expect(vwap(b, 'Europe/Madrid')).toEqual([10, 10, 15]);
    expect(vwap([bar('2026-11-17T09:00Z', 10), bar('2026-11-17T10:00Z', 12, 5)], 'Europe/Madrid')).toEqual([null, 12]);
  });

  it('VWAP: la sesión es la de la bolsa, no el día UTC', () => {
    // Nueva York, después del cierre: de las 18:00 a las 19:30 (de 23:00Z a 00:30Z) es el mismo día.
    const ny = [bar('2026-11-17T23:00Z', 10, 100), bar('2026-11-18T00:30Z', 20, 100), bar('2026-11-18T14:30Z', 40, 100)];
    expect(vwap(ny, sessionZone('AAPL'))).toEqual([10, 15, 40]);
    // Sídney abre a las 23:00Z del día anterior.
    const sydney = [bar('2026-11-16T23:00Z', 10, 100), bar('2026-11-17T01:00Z', 20, 100), bar('2026-11-17T23:00Z', 40, 100)];
    expect(vwap(sydney, sessionZone('CBA.AX'))).toEqual([10, 15, 40]);
  });

  it('zona de la sesión: la de la bolsa si se conoce; si no, el día UTC', () => {
    expect(['SAN.MC', 'BRK-B', 'BTC-USD', 'RELIANCE.NS', '^N225', 'EURUSD=X', '005930.KS'].map(sessionZone))
      .toEqual(['Europe/Madrid', 'America/New_York', undefined, 'Asia/Kolkata', 'Asia/Tokyo', undefined, undefined]);
  });
});
