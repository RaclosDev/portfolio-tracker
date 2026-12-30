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

/** Si no se ha podido guardar: cada aviso tocado vuelve a como estaba en `before`; los demás, como estén ahora. */
export function undoAlertsUpdate(qc: QueryClient, key: QueryKey, before: readonly PriceAlert[], { put, remove }: AlertChanges): void {
  const touched = new Set([...put.map((a) => a.id), ...remove]);
  qc.setQueryData<Settings>(key, (s) => {
    if (!s) return s;
    const now = new Map(s.priceAlerts.map((a) => [a.id, a]));
    const known = new Set(before.map((a) => a.id));
    const back = before.map((a) => (touched.has(a.id) ? a : now.get(a.id))).filter((a) => a !== undefined);
    return { ...s, priceAlerts: [...back, ...s.priceAlerts.filter((a) => !known.has(a.id) && !touched.has(a.id))] };
  });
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

/** Qué se ha tocado al editar un aviso. La condición va entera: un precio con el sentido de otro sería otro aviso. */
export interface AlertTouched { note: boolean; condition: boolean }

/** El aviso editado (`mine`) sobre el que tiene ahora la cuenta (`now`): lo que no se ha tocado, como esté allí. */
export function mergeAlert(mine: PriceAlert, touched: AlertTouched, now: PriceAlert | undefined): PriceAlert {
  if (!now) return mine;
  return { ...(touched.condition ? mine : now), note: touched.note ? mine.note : now.note };
}
