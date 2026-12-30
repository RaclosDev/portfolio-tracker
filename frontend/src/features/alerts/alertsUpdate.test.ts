import { DEFAULT_SETTINGS, type Settings } from '@/shared';
import { QueryClient } from '@tanstack/react-query';
import { describe, expect, it } from 'vitest';
import { applyAlertsUpdate, mergeAlert, undoAlertsUpdate } from './alertsUpdate.ts';

type PriceAlert = Settings['priceAlerts'][number];
const alert = (id: string, price: number): PriceAlert =>
  ({ id, symbol: 'SAN.MC', name: 'Santander', op: 'above', price, note: null, createdAt: '2026-12-20T10:00:00Z' }) as PriceAlert;
const key = ['settings'];
const cacheWith = (...alerts: PriceAlert[]) => {
  const qc = new QueryClient();
  qc.setQueryData<Settings>(key, { ...DEFAULT_SETTINGS, priceAlerts: alerts });
  return qc;
};
const prices = (qc: QueryClient) => qc.getQueryData<Settings>(key)?.priceAlerts.map((x) => x.price);

describe('cambios en los avisos de precio', () => {
  it('dos arrastres seguidos se suman, y cada uno manda solo el aviso movido', () => {
    const qc = cacheWith(alert('a', 10), alert('b', 20));
    const move = (id: string, price: number) => (cur: PriceAlert[]) => cur.map((x) => (x.id === id ? { ...x, price } : x));
    expect(applyAlertsUpdate(qc, key, move('a', 11))).toEqual({ put: [alert('a', 11)], remove: [] });
    expect(applyAlertsUpdate(qc, key, move('b', 21))).toEqual({ put: [alert('b', 21)], remove: [] });
    expect(prices(qc)).toEqual([11, 21]);
  });

  it('crear manda solo el nuevo, y borrar solo el id: lo de otros dispositivos no se toca', () => {
    const qc = cacheWith(alert('a', 10));
    expect(applyAlertsUpdate(qc, key, (cur) => [...cur, alert('b', 20)])).toEqual({ put: [alert('b', 20)], remove: [] });
    expect(applyAlertsUpdate(qc, key, (cur) => cur.filter((x) => x.id !== 'a'))).toEqual({ put: [], remove: ['a'] });
    expect(prices(qc)).toEqual([20]);
  });

  it('si no se guarda, lo tocado vuelve a como estaba y lo demás se queda como esté', () => {
    const qc = cacheWith(alert('a', 10), alert('b', 20));
    const before = [alert('a', 10), alert('b', 20)];
    const made = applyAlertsUpdate(qc, key, (cur) => [...cur, alert('c', 30)]);
    applyAlertsUpdate(qc, key, (cur) => cur.map((x) => (x.id === 'b' ? { ...x, price: 21 } : x)));
    undoAlertsUpdate(qc, key, before, made);
    expect(prices(qc)).toEqual([10, 21]);
    const gone = applyAlertsUpdate(qc, key, (cur) => cur.filter((x) => x.id !== 'a'));
    undoAlertsUpdate(qc, key, before, gone);
    expect(prices(qc)).toEqual([10, 21]);
  });

  it('una lista entera sigue valiendo', () => {
    const qc = cacheWith(alert('a', 10));
    expect(applyAlertsUpdate(qc, key, [])).toEqual({ put: [], remove: ['a'] });
    expect(prices(qc)).toEqual([]);
  });
});

it('al editar un aviso, lo que no se ha tocado se queda como lo tenga ahora la cuenta', () => {
  const now = { ...alert('a', 12), note: 'suya' };
  const mine = { ...alert('a', 9), op: 'below' as const, note: 'mía' };
  expect(mergeAlert(mine, { note: true, condition: false }, now)).toEqual({ ...now, note: 'mía' });
  expect(mergeAlert(mine, { note: false, condition: true }, now)).toEqual({ ...mine, note: 'suya' });
  expect(mergeAlert(mine, { note: true, condition: true }, now)).toEqual(mine);
  expect(mergeAlert(mine, { note: true, condition: false }, undefined)).toEqual(mine);
});
