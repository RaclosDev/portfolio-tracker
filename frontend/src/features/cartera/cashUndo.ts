import { readCash, recreatedInCash, type Operation } from '@/shared';
import type { QueryClient } from '@tanstack/react-query';
import { api, type Prefs } from '../../api/client.ts';
import { keys } from '../../api/hooks.ts';

export const CASH_KEY = 'cartera.efectivo';

/** Al recuperar una operación borrada vuelve con otro número: si ya estaba en el efectivo escrito, sigue estándolo. */
export async function keepInCash(qc: QueryClient, deleted: Operation, newId: number) {
  const prefs = qc.getQueryData<Prefs>(keys.prefs) ?? await api.prefs();
  const next = recreatedInCash(readCash(prefs[CASH_KEY]), deleted, newId);
  if (!next) return;
  await api.updatePrefs({ [CASH_KEY]: next });
  qc.setQueryData<Prefs>(keys.prefs, (prev) => ({ ...(prev ?? {}), [CASH_KEY]: next }));
}
