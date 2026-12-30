import type { QueryCacheNotifyEvent, QueryClient } from '@tanstack/react-query';
import { isAffected } from './userData.ts';

/** Lo que se deja pasar desde el último fallo antes de cada intento; después, el ritmo normal de cada consulta. */
const WAITS_MS = [0, 10_000, 30_000];

/**
 * La red puede volver sin que el navegador lo note: en cuanto contesta cualquier consulta, se vuelve a pedir lo del
 * usuario que está en pantalla y había fallado. Antes esperaba a su siguiente vuelta (un minuto, o cinco desde Vigilar)
 * y una operación guardada sin respuesta no salía mientras tanto.
 */
export function watchRecovery(qc: QueryClient): void {
  const tries = new Map<string, number>();
  qc.getQueryCache().subscribe((event: QueryCacheNotifyEvent) => {
    if (event.type !== 'updated' || event.action.type !== 'success') return;
    tries.delete(event.query.queryHash);
    if (event.action.manual) return;
    for (const query of qc.getQueryCache().findAll({ type: 'active', fetchStatus: 'idle', predicate: (q) => q.state.status === 'error' && isAffected(q.queryKey[0]) })) {
      const n = tries.get(query.queryHash) ?? 0;
      if (query.state.data === undefined || n >= WAITS_MS.length || Date.now() - query.state.errorUpdatedAt < WAITS_MS[n]!) continue;
      tries.set(query.queryHash, n + 1);
      void qc.refetchQueries({ queryKey: query.queryKey, exact: true }, { cancelRefetch: false });
    }
  });
}
