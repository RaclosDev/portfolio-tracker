import type { ItemInput } from '@/shared';
import { QueryClient } from '@tanstack/react-query';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

/* Caso 20: un alta que se queda sin respuesta puede haberse guardado, así que se vuelve a pedir lo que hay. */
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

it.each([
  ['un valor vigilado', 'watchlist', { data: { symbol: 'SAN.MC' } as ItemInput }],
  ['un cambio de bróker', 'portfolio', { ids: [1], broker: 'ING' }],
])('%s sin respuesta: se vuelve a pedir lo que hay', async (_, key, input) => {
  const { useOperationMutations, useSaveItem } = await import('./hooks.ts');
  const mutation = (key === 'watchlist' ? useSaveItem() : useOperationMutations().setBroker) as unknown as Mutation;
  qc.setQueryData([key], 'lo de antes');
  const error = await mutation.mutationFn(input).catch((e: unknown) => e);
  expect((error as Error).message).toContain('no se sabe si se ha guardado');
  await mutation.onError?.(error);
  expect(qc.getQueryState([key])!.isInvalidated).toBe(true);
});
