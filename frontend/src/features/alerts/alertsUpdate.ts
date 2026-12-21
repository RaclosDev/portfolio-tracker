import type { Settings } from '@/shared';
import type { QueryClient, QueryKey } from '@tanstack/react-query';

type PriceAlert = Settings['priceAlerts'][number];

/** La lista nueva, o cómo sacarla de la que haya en ese momento. */
export type AlertsUpdate = PriceAlert[] | ((current: PriceAlert[]) => PriceAlert[]);

/**
 * Aplica el cambio sobre los avisos que hay ahora en la caché de ajustes (no sobre los del pintado en que se pulsó)
 * y lo deja ya puesto. Antes cada cambio se construía con la lista del último pintado: arrastrar dos avisos seguidos
 * en el gráfico mandaba el segundo con el primero aún en su sitio viejo y lo deshacía.
 */
export function applyAlertsUpdate(qc: QueryClient, key: QueryKey, update: AlertsUpdate): PriceAlert[] {
  const settings = qc.getQueryData<Settings>(key);
  const next = typeof update === 'function' ? update(settings?.priceAlerts ?? []) : update;
  if (settings) qc.setQueryData<Settings>(key, { ...settings, priceAlerts: next });
  return next;
}
