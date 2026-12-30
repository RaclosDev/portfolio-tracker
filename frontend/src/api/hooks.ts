import type { CarteraView, InstrumentInput, InstrumentPatch, Item, ItemInput, ItemPatch, OperationInput } from '@/shared';
import { keepPreviousData, notifyManager, useMutation, useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { useCallback, useMemo, useSyncExternalStore } from 'react';
import { invalidateUserData, reloadRestored } from './bootstrap.ts';
import { retireToasts } from '../components/feedback.tsx';
import { mergeItem, needsNow } from '../lib/itemMerge.ts';
import { onDiscard, whileSaving } from '../lib/saving.ts';
import { prefetchUnseen, rememberedQuery } from './lastSeen.ts';
import { beforeAsking, forceRefresh, USER_DATA, withItsPrefs } from './userData.ts';
import { api, isUnanswered, type SettingsPatch, type Session } from './client.ts';
import { pollInterval, renewing } from './marketPoll.ts';

export const keys = {
  settings: ['settings'] as const,
  prefs: ['prefs'] as const,
  lists: ['lists'] as const,
  items: ['items'] as const,
  watchlist: (id: number) => ['watchlist', id] as const,
  portfolio: ['portfolio'] as const,
  visited: ['visited'] as const,
};

/** Reintentos mientras no hay ningún dato que enseñar: cada vez más espaciados. */
const retryPause = (failures: number) => [5_000, 10_000, 30_000][Math.min(failures, 3) - 1] ?? 5_000;
/** Lo que se pide una sola vez: si falló al arrancar se insiste, o la cabecera se quedaba sin listas hasta recargar. */
const untilLoaded = (query: { state: { data?: unknown; errorUpdateCount: number } }) =>
  query.state.data == null && query.state.errorUpdateCount > 0 ? retryPause(query.state.errorUpdateCount) : false;

/**
 * La sesión que pide la puerta (`Gate`), solo para mirarla, sin suscribirse como otra consulta: TanStack usa las opciones
 * del último componente que se monta, y con una función distinta (o ninguna) la siguiente comprobación o su reintento no
 * eran los de la puerta, que es la que sabe qué hacer si ha caducado con algo a medio escribir.
 */
export function useSession() {
  const qc = useQueryClient();
  const subscribe = useCallback((changed: () => void) => qc.getQueryCache().subscribe(notifyManager.batchCalls(changed)), [qc]);
  const state = useSyncExternalStore(subscribe, () => qc.getQueryState<Session>(['session']));
  return { data: state?.data, isError: state?.status === 'error', errorUpdateCount: state?.errorUpdateCount ?? 0 };
}

/** Solo cambian al guardar (que los renueva al momento) o desde otro dispositivo: no se piden en cada vuelta a la app. */
const ACCOUNT_STALE_MS = 60_000;
export const useSettings = () => useQuery({ queryKey: keys.settings, queryFn: api.settings, staleTime: ACCOUNT_STALE_MS, refetchInterval: untilLoaded });
export const useLists = () => useQuery({ queryKey: keys.lists, queryFn: api.lists, staleTime: ACCOUNT_STALE_MS, refetchInterval: untilLoaded });

/** Los valores de todas las listas, con sus precios de compra y venta. */
export const useItems = () => useQuery({ queryKey: keys.items, queryFn: api.items, refetchInterval: untilLoaded });

/** Cada cuánto se piden los precios de lo que está en pantalla (lista o cartera), como el gráfico abierto. */
export const LIVE_REFRESH_MS = 2_000;

/**
 * Lista en pantalla: con `live`, precios cada dos segundos (se pausa con la pestaña en segundo plano);
 * si no, cada `refreshSeconds`. Con todas sus bolsas cerradas, mucho más despacio (ver `marketPoll.ts`).
 */
export function useWatchlist(listId: number | null, refreshSeconds: number, live = false) {
  return useQuery({
    queryKey: keys.watchlist(listId ?? 0),
    queryFn: ({ client }) => api.watchlist(listId!, false, live, client.getQueryData(keys.watchlist(listId!)) === undefined),
    enabled: listId != null,
    refetchInterval: (query) => untilLoaded(query) || renewing(query) || pollInterval(query.state.data?.rows.map((r) => r.quote), live ? LIVE_REFRESH_MS : refreshSeconds * 1000),
    placeholderData: keepPreviousData,
  });
}

/**
 * Invalida lo que depende de los datos guardados del usuario (no la sesión ni los datos de mercado); con `only`,
 * solo lo que cambia ese guardado (ver `api/userData.ts`).
 */
function useInvalidateAll(only?: readonly string[], settled?: boolean) {
  const qc = useQueryClient();
  return () => invalidateUserData(qc, only, settled);
}

/** Sin respuesta puede haberse guardado: se vuelve a pedir, o se seguía viendo (y se podía repetir) lo de antes. El error no lo espera. */
export const ifUnanswered = (invalidate: () => Promise<void>) => (error: unknown) => { if (isUnanswered(error)) void invalidate(); };

export function useForceRefresh() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (listId: number) => forceRefresh(qc, keys.watchlist(listId), () => api.watchlist(listId, true)),
  });
}

/** Lo que lleva en `about` el aviso de un precio sin guardar: el que hay en la cuenta, o ninguno si era uno más. */
export const unsavedPrice = (id: number, field: 'buyPrices' | 'sellPrices', price?: number) => `failed:${id}:${field}:${price ?? ''}:`;

// Restaurada una copia de seguridad, los de antes tampoco valen.
onDiscard(() => retireToasts('failed:'));

/** Guarda sobre `now`, lo que hay en la cuenta. «Reintentar» un precio que ha cambiado así pondría el viejo: su aviso se va. */
export async function putItem(now: Item, data: ItemPatch): Promise<Item> {
  const saved = await api.updateItem(now.id, data);
  for (const field of ['buyPrices', 'sellPrices'] as const) {
    const [was, is] = [now[field] ?? [], data[field]];
    if (is) for (const p of is.length > was.length ? [...was, undefined] : was) if (p == null || !is.includes(p)) retireToasts(unsavedPrice(now.id, field, p));
  }
  return saved;
}

interface PatchOptions { undo?: boolean; sent?: (patch: ItemPatch, now: Item) => void; base?: (seen: Item, now: Item) => Item }
/**
 * Guarda un cambio pensado sobre `seen` sin deshacer lo que haya cambiado otro dispositivo. `sent`: lo que se manda y sobre
 * qué. `base`: lo que se vio, si ha cambiado con un intento anterior (ver `lib/changes.ts`).
 */
export const patchItem = (seen: Item, patch: ItemPatch, { undo, sent, base }: PatchOptions = {}): Promise<Item> => whileSaving((async () => {
  const now = (needsNow(patch) && (await api.items()).find((i) => i.id === seen.id)) || seen;
  const data = mergeItem(base?.(seen, now) ?? seen, patch, now, undo);
  sent?.(data, now);
  return putItem(now, data);
})());

/** `settled`: no termina hasta tener ya los datos nuevos (la tabla enseña lo escrito hasta entonces). */
export function useSaveItem(settled?: boolean) {
  const invalidate = useInvalidateAll(USER_DATA.items, settled);
  return useMutation({
    /** `seen`: el valor que se cambia, como se vio; sin él, uno nuevo. */
    mutationFn: ({ seen, data, ...options }: { seen?: Item; data: ItemInput | ItemPatch } & PatchOptions) =>
      seen ? patchItem(seen, data, options) : api.createItem(data as ItemInput),
    onSuccess: invalidate,
    onError: ifUnanswered(invalidate),
  });
}

export function useDeleteItem() {
  const invalidate = useInvalidateAll(USER_DATA.items);
  return useMutation({ mutationFn: api.deleteItem, onSuccess: invalidate, onError: ifUnanswered(invalidate) });
}

export function useUpdateSettings() {
  const qc = useQueryClient();
  const invalidate = useInvalidateAll();
  return useMutation({
    mutationFn: async (p: SettingsPatch) => {
      const put = beforeAsking(qc, { own: 1 });
      const saved = await api.updateSettings(p);
      // Lo guardado, ya: si la petición siguiente fallaba o tardaba, la app volvía a los ajustes de antes.
      await qc.cancelQueries({ queryKey: keys.settings });
      put(keys.settings, saved);
      return saved;
    },
    onSuccess: invalidate,
    onError: ifUnanswered(invalidate),
  });
}

export function useListMutations() {
  const invalidate = useInvalidateAll(USER_DATA.lists);
  return {
    create: useMutation({ mutationFn: api.createList, onSuccess: invalidate, onError: ifUnanswered(invalidate) }),
    rename: useMutation({
      mutationFn: ({ id, name }: { id: number; name: string }) => api.renameList(id, name),
      onSuccess: invalidate,
      onError: ifUnanswered(invalidate),
    }),
    remove: useMutation({ mutationFn: api.deleteList, onSuccess: invalidate, onError: ifUnanswered(invalidate) }),
  };
}

export function useImportBackup() {
  const qc = useQueryClient();
  const reload = () => reloadRestored(qc);
  return useMutation({ mutationFn: api.importBackup, onSuccess: reload, onError: ifUnanswered(reload) });
}

/**
 * Cartera. Con `live`, sus precios cada dos segundos sin volver a traer operaciones ni instrumentos (eran
 * 166 kB de JSON cada vez): se mezclan sobre la última cartera completa, que se pide cada `refreshSeconds`.
 */
export function usePortfolio(refreshSeconds: number, enabled = true, live = false) {
  const full = useQuery({
    queryKey: keys.portfolio,
    queryFn: async ({ client }) => {
      const before = client.getQueryData<CarteraView>(keys.portfolio);
      return withItsPrefs(client, before, await api.portfolio(false, false, before === undefined), api.prefs);
    },
    enabled,
    // En directo no hace falta repetirla: sus precios se piden aparte nada más llegar.
    refetchInterval: (query) => untilLoaded(query) || (!live && renewing(query)) || pollInterval(query.state.data && Object.values(query.state.data.quotes), refreshSeconds * 1000),
    placeholderData: keepPreviousData,
  });
  const prices = useQuery({
    queryKey: [...keys.portfolio, 'quotes'],
    queryFn: api.portfolioQuotes,
    enabled: enabled && live && full.data != null,
    // Con todas las bolsas cerradas, despacio; mira los precios más recientes (los suyos o, si aún no hay, la cartera).
    refetchInterval: (query) => pollInterval(Object.values((query.state.data ?? full.data)?.quotes ?? {}), LIVE_REFRESH_MS),
  });
  const data = useMemo(
    () => full.data && prices.data && prices.dataUpdatedAt > full.dataUpdatedAt ? { ...full.data, ...prices.data } : full.data,
    [full.data, full.dataUpdatedAt, prices.data, prices.dataUpdatedAt],
  );
  return data === full.data ? full : { ...full, data };
}

export function useOperationMutations() {
  const invalidate = useInvalidateAll(USER_DATA.operations);
  return {
    save: useMutation({
      /**
       * `clientId`: el del formulario, igual en cada reintento. `edited`: un intento anterior sin respuesta llevaba otros
       * datos; si fue ese el que se guardó, el alta devuelve el viejo y se corrige con lo que hay ahora.
       */
      mutationFn: async ({ id, data, instrument, clientId, edited, linked }: {
        id?: number; data: OperationInput; instrument?: Partial<InstrumentInput>; clientId?: string; edited?: boolean; linked?: { id: number; version: number };
      }) => {
        if (id) return api.updateOperation(id, data, instrument, linked);
        const saved = await api.createOperation(data, instrument, clientId);
        return edited ? api.updateOperation(saved.id, { ...data, version: saved.version }, instrument) : saved;
      },
      onSuccess: invalidate,
      onError: ifUnanswered(invalidate),
    }),
    remove: useMutation({ mutationFn: ({ id, version }: { id: number; version?: number }) => api.deleteOperation(id, version), onSuccess: invalidate, onError: ifUnanswered(invalidate) }),
    setBroker: useMutation({
      mutationFn: ({ ids, broker, needsReview }: { ids: number[]; broker: string | null; needsReview?: boolean }) =>
        api.setBroker(ids, broker, needsReview),
      onSuccess: invalidate,
      onError: ifUnanswered(invalidate),
    }),
    updateInstrument: useMutation({
      mutationFn: ({ ticker, patch }: { ticker: string; patch: InstrumentPatch }) => api.updateInstrument(ticker, patch),
      onSuccess: invalidate,
      onError: ifUnanswered(invalidate),
    }),
    importCartera: useMutation({ mutationFn: api.importCartera, onSuccess: invalidate, onError: ifUnanswered(invalidate) }),
  };
}

const composition = rememberedQuery('portfolio-composition', () => api.portfolioComposition());
const dividends = rememberedQuery('portfolio-dividends', () => api.portfolioDividends(), (all) => !Object.values(all).some((d) => d.stale));

/** Para tenerlas guardadas aunque no se haya abierto Exposición ni Dividendos. */
export const prefetchForOffline = (qc: QueryClient) => prefetchUnseen(qc, [composition, dividends]);

/** Mayores posiciones de cada fondo o ETF en cartera. Cambian poco: el servidor las guarda una semana. */
export function usePortfolioComposition(enabled = true) {
  return useQuery({ ...composition, enabled });
}

/** Dividendos por acción de lo que hay en cartera: el servidor los guarda; con abrirlos una vez basta un buen rato. */
export function usePortfolioDividends() {
  return useQuery(dividends);
}

/** Splits que faltan por apuntar. Bajo la clave de la cartera: al guardar una operación se vuelve a mirar. */
export function usePortfolioSplits(enabled: boolean) {
  return useQuery({ enabled, queryKey: [...keys.portfolio, 'splits'], queryFn: api.portfolioSplits, staleTime: 60 * 60_000, retry: false });
}

