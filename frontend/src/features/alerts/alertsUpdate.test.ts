import { DEFAULT_SETTINGS, type Settings } from '@/shared';
import { QueryClient } from '@tanstack/react-query';
import { describe, expect, it } from 'vitest';
import { applyAlertsUpdate } from './alertsUpdate.ts';

type PriceAlert = Settings['priceAlerts'][number];
const alert = (id: string, price: number): PriceAlert =>
  ({ id, symbol: 'SAN.MC', name: 'Santander', op: 'above', price, note: null, createdAt: '2026-12-20T10:00:00Z' }) as PriceAlert;
const key = ['settings'];

describe('cambios en los avisos de precio', () => {
  it('dos arrastres seguidos se suman: el segundo parte de lo que dejó el primero', () => {
    const qc = new QueryClient();
    qc.setQueryData<Settings>(key, { ...DEFAULT_SETTINGS, priceAlerts: [alert('a', 10), alert('b', 20)] });
    const move = (id: string, price: number) => (cur: PriceAlert[]) => cur.map((x) => (x.id === id ? { ...x, price } : x));
    applyAlertsUpdate(qc, key, move('a', 11));
    const sent = applyAlertsUpdate(qc, key, move('b', 21));
    expect(sent.map((x) => x.price)).toEqual([11, 21]);
    expect(qc.getQueryData<Settings>(key)?.priceAlerts.map((x) => x.price)).toEqual([11, 21]);
  });

  it('una lista entera sigue valiendo', () => {
    const qc = new QueryClient();
    qc.setQueryData<Settings>(key, { ...DEFAULT_SETTINGS, priceAlerts: [alert('a', 10)] });
    expect(applyAlertsUpdate(qc, key, [])).toEqual([]);
    expect(qc.getQueryData<Settings>(key)?.priceAlerts).toEqual([]);
  });
});
