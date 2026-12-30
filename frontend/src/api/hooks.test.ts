import type { ItemInput } from '@/shared';
import { QueryClient, QueryObserver } from '@tanstack/react-query';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

/* Una escritura que se queda sin respuesta (alta, cambio o borrado) puede haberse hecho, así que se vuelve a pedir lo que hay. */
const qc = new QueryClient();
interface Mutation { mutationFn: (input: unknown) => Promise<unknown>; onError?: (error: unknown) => unknown }
vi.mock('@tanstack/react-query', async (original) => ({
  ...(await original<object>()), useQueryClient: () => qc, useMutation: (options: Mutation) => options,
}));
vi.mock('../lib/pushAccount.ts', () => ({ rememberPushAccount: vi.fn(), forgetPushAccount: vi.fn() }));

beforeEach(() => {
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => {}, removeItem: () => {} });
  vi.stubGlobal('document', { visibilityState: 'visible', addEventListener: () => {}, documentElement: { classList: { toggle: () => {} } } });
  vi.stubGlobal('window', { location: { pathname: '/' }, dispatchEvent: () => true, addEventListener: () => {} });
  vi.stubGlobal('fetch', vi.fn(async () => { throw new TypeError('Failed to fetch'); }));
});
afterEach(() => vi.unstubAllGlobals());

const writes: [string, string, (h: typeof import('./hooks.ts')) => unknown, unknown][] = [
  ['un valor vigilado', 'watchlist', (h) => h.useSaveItem(), { data: { symbol: 'SAN.MC' } as ItemInput }],
  ['corregir un valor', 'watchlist', (h) => h.useSaveItem(), { id: 1, data: {} }],
  ['quitar un valor', 'watchlist', (h) => h.useDeleteItem(), 1],
  ['renombrar una lista', 'lists', (h) => h.useListMutations().rename, { id: 1, name: 'x' }],
  ['borrar una lista', 'lists', (h) => h.useListMutations().remove, 1],
  ['un cambio de bróker', 'portfolio', (h) => h.useOperationMutations().setBroker, { ids: [1], broker: 'ING' }],
  ['corregir una operación', 'portfolio', (h) => h.useOperationMutations().save, { id: 1, data: {} }],
  ['borrar una operación', 'portfolio', (h) => h.useOperationMutations().remove, { id: 1 }],
  ['los datos de un valor', 'portfolio', (h) => h.useOperationMutations().updateInstrument, { ticker: 'SAN', patch: {} }],
  ['los ajustes', 'settings', (h) => h.useUpdateSettings(), { refreshSeconds: 60 }],
];
it.each(writes)('%s sin respuesta: se vuelve a pedir lo que hay; sin red, que no ha salido, no', async (_, key, hook, input) => {
  const mutation = hook(await import('./hooks.ts')) as Mutation;
  for (const onLine of [false, true]) {
    vi.stubGlobal('navigator', { onLine });
    qc.setQueryData([key], 'lo de antes');
    await mutation.onError?.(await mutation.mutationFn(input).catch((e: unknown) => e));
    expect(qc.getQueryState([key])!.isInvalidated).toBe(onLine);
  }
});

it('el error de un guardado sin respuesta sale ya, sin esperar a lo que se vuelve a pedir', async () => {
  const { useSaveItem } = await import('./hooks.ts');
  const { ApiError } = await import('./client.ts');
  const stop = new QueryObserver(qc, { queryKey: ['items'], queryFn: () => new Promise(() => {}), initialData: [], staleTime: Infinity }).subscribe(() => {});
  const mutation = useSaveItem(true) as unknown as Mutation;
  expect(await Promise.race([mutation.onError?.(new ApiError(0, 'x')), new Promise((r) => setTimeout(r, 50, 'esperando'))])).toBeUndefined();
  expect(qc.getQueryState(['items'])!.fetchStatus).toBe('fetching');
  stop();
});
