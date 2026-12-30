import { useQuery } from '@tanstack/react-query';
import { symbolBatches } from '../lib/symbolBatches.ts';
import { api } from './client.ts';

type Sparklines = Record<string, number[]>;

/**
 * Minigráficos por símbolo: de 3 meses en una lista, de 1 año en la cartera. El servidor admite 100 símbolos y 2.000
 * caracteres por petición. Si falla una tanda, las demás se ven ya y la consulta se reintenta como cualquier otra.
 */
export function useSparklines(symbols: string[], range: '3m' | '1y') {
  const year = range === '1y';
  return useQuery({
    queryKey: [year ? 'sparklines-1y' : 'sparks', symbols.join(',')],
    queryFn: async ({ client, queryKey }): Promise<Sparklines> => {
      const batches = await Promise.allSettled(symbolBatches(symbols, 100, 2000).map((b) => api.sparklines(b, range)));
      const got: Sparklines = Object.assign({}, ...batches.map((b) => b.status === 'fulfilled' && b.value));
      const failed = batches.find((b) => b.status === 'rejected');
      if (!failed) return got;
      client.setQueryData<Sparklines>(queryKey, (before) => ({ ...before, ...got }));
      throw failed.reason;
    },
    enabled: symbols.length > 0,
    staleTime: 30 * 60_000,
    refetchInterval: year ? false : 30 * 60_000,
  });
}
