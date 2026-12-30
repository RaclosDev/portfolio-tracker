import { QueryClient, type FetchQueryOptions } from '@tanstack/react-query';
import { expect, it, vi } from 'vitest';
import { useSparklines } from './sparklines.ts';

const ask = vi.hoisted(() => vi.fn((symbols: string[]) => Promise.resolve(Object.fromEntries(symbols.map((s) => [s, [1, 2]])))));
vi.mock('@tanstack/react-query', async (original) => ({ ...(await original<object>()), useQuery: (options: unknown) => options }));
vi.mock('./client.ts', () => ({ api: { sparklines: ask } }));

const names = (n: number, length = 8) => Array.from({ length: n }, (_, i) => String(i).padStart(length, 'A'));
const useOptions = (symbols: string[]) => useSparklines(symbols, '3m') as unknown as FetchQueryOptions<Record<string, number[]>>;

/* 405h: con una sola petición, a partir del valor 101 no había minigráfico y con más de 2.000 caracteres no había ninguno. */
it.each([[names(100), 1], [names(260), 3], [names(100, 32), 2]])('los minigráficos se piden por tandas que caben en el servidor (%#)', async (symbols, requests) => {
  ask.mockClear();
  const got = await new QueryClient().fetchQuery(useOptions(symbols));
  expect(Object.keys(got)).toHaveLength(symbols.length);
  expect(ask).toHaveBeenCalledTimes(requests);
  for (const [batch] of ask.mock.calls) {
    expect(batch.length).toBeLessThanOrEqual(100);
    expect(batch.join(',').length).toBeLessThanOrEqual(2000);
  }
});

it('si falla una tanda se ven las demás, y el reintento la completa', async () => {
  const qc = new QueryClient();
  const options = useOptions(names(150));
  ask.mockImplementationOnce(() => Promise.reject(new Error('503')));
  await expect(qc.fetchQuery({ ...options, retry: false })).rejects.toThrow('503');
  expect(Object.keys(qc.getQueryData(options.queryKey)!)).toHaveLength(50);
  expect(qc.getQueryState(options.queryKey)!.isInvalidated).toBe(true);
  await qc.fetchQuery({ ...options, staleTime: 0 });
  expect(Object.keys(qc.getQueryData(options.queryKey)!)).toHaveLength(150);
});
