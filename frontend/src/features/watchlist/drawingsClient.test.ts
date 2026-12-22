/** El guardado de los dibujos con el cliente de verdad y `fetch` simulado: versiones (ETag), 409 y falta de red. */
import type { ChartDrawing } from '@/shared';
import { QueryClient } from '@tanstack/react-query';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';

vi.mock('../../lib/pushAccount.ts', () => ({ rememberPushAccount: vi.fn(), forgetPushAccount: vi.fn() }));

const hline = (id: string, p: number): ChartDrawing => ({ id, type: 'hline', points: [{ t: '2026-11-17', p }] });
const [a, b, c, other] = [hline('a', 1), hline('b', 2), hline('c', 3), hline('otro', 9)];

let list: ChartDrawing[];
let version: number;
let online: boolean;

beforeEach(() => {
  vi.useFakeTimers();
  [list, version, online] = [[a], 1, true];
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => {}, removeItem: () => {} });
  vi.stubGlobal('window', { location: { pathname: '/' }, dispatchEvent: () => true });
  vi.stubGlobal('fetch', vi.fn(async (_url: string, init: RequestInit) => {
    if (!online) throw new TypeError('Failed to fetch');
    const reply = (status: number, body: unknown) => new Response(JSON.stringify(body), { status, headers: { ETag: `"${version}"` } });
    if (init.method === 'PUT') {
      if ((init.headers as Record<string, string>)['If-Match'] !== `"${version}"`) return reply(409, { error: 'Han cambiado en otro sitio.' });
      list = JSON.parse(init.body as string) as ChartDrawing[];
      version++;
    }
    return reply(200, list);
  }));
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

it('sin red el cliente contesta con status 0: queda pendiente y, al volver, se guarda junto a lo del otro dispositivo', async () => {
  const { drawingsKey, drawingsQuery, drawingsQueue } = await import('./drawingsQuery.ts');
  const qc = new QueryClient({ defaultOptions: { mutations: { networkMode: 'always' } } });
  await qc.fetchQuery(drawingsQuery(qc, 'SAN.MC'));
  const queue = drawingsQueue(qc, 'SAN.MC');
  online = false;
  await queue.change({ before: [a], after: [a, b] });
  await queue.change({ before: [a, b], after: [a, b, c] });
  expect(queue.getState().state).toBe('pending');
  expect(qc.getQueryData(drawingsKey('SAN.MC'))).toEqual([a, b, c]);

  [list, version, online] = [[a, other], 2, true];
  await vi.advanceTimersByTimeAsync(60_000);
  expect(queue.getState().state).toBe('saved');
  expect(list).toEqual([a, other, b, c]);
  // Deshacer el último no toca lo demás.
  await queue.change({ before: [a, b, c], after: [a, b] });
  expect(list).toEqual([a, other, b]);
});
