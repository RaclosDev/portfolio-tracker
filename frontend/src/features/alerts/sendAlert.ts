import type { Settings } from '@/shared';
import { ApiError, authorizedFetch } from '../../api/client.ts';
import { parseBody } from '../../api/responseBody.ts';

/** Un aviso suelto, por su id: el servidor cambia ese y deja los demás como estén. Devuelve los ajustes al día. */
export async function sendAlert(method: 'PUT' | 'DELETE', id: string, alert?: Settings['priceAlerts'][number]): Promise<Settings> {
  const res = await authorizedFetch(method, `/api/settings/price-alerts/${encodeURIComponent(id)}`, alert);
  const parsed = parseBody(await res.text(), res.ok, (data) => Array.isArray((data as Settings | null)?.priceAlerts));
  if (!parsed.ok) throw new ApiError(res.status, parsed.message);
  if (!res.ok) throw new ApiError(res.status, (parsed.data as { error?: string }).error ?? `Error ${res.status}`);
  return parsed.data as Settings;
}
