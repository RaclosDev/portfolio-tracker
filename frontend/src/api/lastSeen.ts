import { queryOptions, type QueryClient } from '@tanstack/react-query';
import { AUTH_CHANGED, DEMO, LS_SEEN } from './client.ts';

/** Como las otras copias (`bootstrap.ts`, `savedHistory.ts`): pasado este tiempo, mejor nada que datos viejos. */
const MAX_AGE_MS = 3 * 24 * 3600_000;

interface Seen { account: string; items: Record<string, { savedAt: number; data: unknown }> }

const account = () => {
  const id = localStorage.getItem(AUTH_CHANGED);
  return DEMO || !id || id === 'anonymous' ? null : id;
};

function read(id: string | null): Seen | null {
  try {
    const seen = JSON.parse(localStorage.getItem(LS_SEEN) ?? 'null') as Seen | null;
    return id && seen?.account === id ? seen : null;
  } catch {
    return null;
  }
}

/** Lo que aún no se ha recibido nunca (o ya caducó) se pide sin esperar a que se abra su pantalla: sin conexión ya sería tarde. */
export function prefetchUnseen(qc: QueryClient, queries: { queryKey: readonly unknown[] }[]) {
  if (!account()) return;
  for (const query of queries) if (lastSeen(String(query.queryKey[0])) === undefined) void qc.prefetchQuery(query);
}

function lastSeen<T>(name: string): T | undefined {
  const item = read(account())?.items[name];
  return item && Date.now() - item.savedAt <= MAX_AGE_MS ? (item.data as T) : undefined;
}

function keep(id: string, name: string, data: unknown) {
  try {
    const items = { ...read(id)?.items, [name]: { savedAt: Date.now(), data } };
    localStorage.setItem(LS_SEEN, JSON.stringify({ account: id, items } satisfies Seen));
  } catch {
    localStorage.removeItem(LS_SEEN); // sin hueco: se prescinde de la copia
  }
}

/**
 * Consulta que empieza con lo último que recibió esta cuenta en este navegador y pide lo de ahora igualmente: se pinta
 * al instante y sin conexión no queda en un error. Una respuesta a medias
 * (`worth`) no pisa a la buena.
 */
export function rememberedQuery<T>(name: string, ask: () => Promise<T>, worth: (data: T) => boolean = () => true) {
  return queryOptions({
    queryKey: [name],
    queryFn: async () => {
      const id = account();
      const data = await ask();
      if (id && id === account() && (worth(data) || lastSeen(name) === undefined)) keep(id, name, data);
      return data;
    },
    initialData: () => lastSeen<T>(name),
    initialDataUpdatedAt: 0,
    staleTime: 60 * 60_000,
  });
}
