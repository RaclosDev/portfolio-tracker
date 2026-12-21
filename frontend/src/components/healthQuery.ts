import { authorizedFetch } from '../api/client.ts';

/**
 * Lo que responde `/api/health` a cualquiera: si el servidor está bien y su versión. `problem` llega cuando `ok` es
 * false (hoy, solo «avisos-atascados»). `detailAvailable` solo se le manda a la cuenta propietaria: puede pedir el
 * detalle (memoria, fuentes, vigilante de avisos), que ya no es público.
 */
export interface Health {
  ok: boolean;
  version: string;
  problem?: string;
  detailAvailable?: boolean;
}

/**
 * El servidor responde 503 con el mismo cuerpo cuando el vigilante de avisos lleva minutos atascado (así lo ve el
 * monitor externo). Para la web no es un error: la versión viene igual y el aviso de versión nueva sigue funcionando.
 */
export async function fetchHealth(): Promise<Health> {
  const res = await authorizedFetch('GET', '/api/health');
  const data = (await res.json().catch(() => null)) as Partial<Health> | null;
  if (!data || typeof data.version !== 'string') throw new Error(`Error ${res.status}`);
  return data as Health;
}

/**
 * La única consulta de la clave `['health']`. Antes el aviso de versión nueva y Ajustes la usaban con dos funciones
 * distintas (una pasaba por el cliente de la API y la otra era un `fetch` a pelo): con la misma clave, la que
 * llegara primero decidía qué había en la caché.
 */
export const healthQuery = { queryKey: ['health'], queryFn: fetchHealth } as const;

/** El detalle del estado del servidor. Solo responde a la cuenta propietaria (403 para el resto). */
export async function fetchHealthDetail(): Promise<unknown> {
  const res = await authorizedFetch('GET', '/api/health?detail=1');
  // Con el vigilante atascado llega con 503, y es justo cuando hace falta leerlo.
  if (!res.ok && res.status !== 503) throw new Error(`Error ${res.status}`);
  return res.json();
}
