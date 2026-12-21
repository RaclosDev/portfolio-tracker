import type { Settings } from '@/shared';
import type { QueryClient, QueryKey } from '@tanstack/react-query';

type PriceAlert = Settings['priceAlerts'][number];

/** La lista nueva, o cómo sacarla de la que haya en ese momento. */
export type AlertsUpdate = PriceAlert[] | ((current: PriceAlert[]) => PriceAlert[]);

/** Lo que hay que mandar al servidor: los avisos nuevos o cambiados y los ids de los borrados. */
export interface AlertChanges {
  put: PriceAlert[];
  remove: string[];
}

/**
 * Aplica el cambio sobre los avisos que hay ahora en la caché de ajustes (no sobre los del pintado en que se pulsó),
 * lo deja ya puesto y devuelve solo lo que ha cambiado. Antes se mandaba la lista entera: con la app abierta en dos
 * dispositivos, crear un aviso en uno borraba los que se acabaran de crear en el otro.
 */
export function applyAlertsUpdate(qc: QueryClient, key: QueryKey, update: AlertsUpdate): AlertChanges {
  const settings = qc.getQueryData<Settings>(key);
  const before = settings?.priceAlerts ?? [];
  const next = typeof update === 'function' ? update(before) : update;
  if (settings) qc.setQueryData<Settings>(key, { ...settings, priceAlerts: next });
  const old = new Map(before.map((a) => [a.id, a]));
  const kept = new Set(next.map((a) => a.id));
  return {
    put: next.filter((a) => old.get(a.id) !== a),
    remove: before.filter((a) => !kept.has(a.id)).map((a) => a.id),
  };
}
