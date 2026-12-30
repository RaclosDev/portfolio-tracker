import { QueryClient, QueryObserver } from '@tanstack/react-query';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { watchRecovery } from './recovery.ts';

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { vi.useRealTimers(); });

/** Una cartera en pantalla y otra consulta que marca el ritmo, como los precios. */
async function start(key: readonly unknown[] = ['portfolio']) {
  const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  qc.mount();
  watchRecovery(qc);
  const net = { down: false };
  const ask = vi.fn(async () => { if (net.down) throw new Error('sin red'); return 'cartera'; });
  const stop = new QueryObserver(qc, { queryKey: key, queryFn: ask }).subscribe(() => undefined);
  await vi.advanceTimersByTimeAsync(1);
  net.down = true;
  await qc.invalidateQueries({ queryKey: key });
  ask.mockClear();
  /** Contesta otra cosa. */
  const other = async () => { await qc.fetchQuery({ queryKey: ['quote', 'X'], queryFn: async () => Date.now(), staleTime: 0 }); await vi.advanceTimersByTimeAsync(1); };
  return { qc, net, ask, other, stop };
}

it('en cuanto contesta otra consulta se vuelve a pedir lo que había fallado, una vez', async () => {
  const { net, ask, other, qc } = await start();
  net.down = false;
  await other();
  await other();
  expect(ask).toHaveBeenCalledTimes(1);
  expect(qc.getQueryState(['portfolio'])!.status).toBe('success');
});

it('si solo falla ella, tres intentos cada vez más espaciados aunque lo demás conteste cada dos segundos', async () => {
  const { ask, other, net } = await start();
  for (let i = 0; i < 150; i++) { await other(); await vi.advanceTimersByTimeAsync(2_000); }
  expect(ask).toHaveBeenCalledTimes(3);
  net.down = false;
});

it('ni lo que se guarda en la caché sin preguntar, ni lo que no es del usuario, ni lo que no está en pantalla', async () => {
  const a = await start();
  a.qc.setQueryData(['quote', 'X'], 1);
  await vi.advanceTimersByTimeAsync(1);
  a.stop();
  await a.other();
  expect(a.ask).not.toHaveBeenCalled();
  const b = await start(['candles', 'X']);
  await b.other();
  expect(b.ask).not.toHaveBeenCalled();
});
