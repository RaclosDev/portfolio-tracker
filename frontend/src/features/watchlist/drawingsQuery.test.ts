import type { ChartDrawing } from '@/shared';
import { QueryClient, QueryObserver } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { inverse } from './drawingsChange.ts';
import { drawingsKey, drawingsQuery, drawingsQueue, NOT_LOADED } from './drawingsQuery.ts';

// El cliente real toca `window` al cargarse: en su lugar, un servidor con la versión de cada guardado (ETag).
const server = vi.hoisted(() => {
  const s = {
    list: [] as unknown[], version: 1, seen: 1,
    fail: null as null | (() => Error),
    saveDrawings: vi.fn(), drawings: vi.fn(),
  };
  return s;
});
vi.mock('../../api/client.ts', () => ({ api: { saveDrawings: server.saveDrawings, drawings: server.drawings } }));

const SYMBOL = 'SAN.MC';
const KEY = drawingsKey(SYMBOL);
const httpError = (status: number, message = `Error ${status}`) => Object.assign(new Error(message), { status });
const hline = (id: string, p: number): ChartDrawing => ({ id, type: 'hline', points: [{ t: '2026-11-17', p }] });
const a = hline('a', 10.5);
const b = hline('b', 12.5);
const c = hline('c', 14.5);
const other = hline('otro', 99);

describe('guardado de los dibujos del gráfico', () => {
  let qc: QueryClient;
  const shown = () => qc.getQueryData<ChartDrawing[]>(KEY);
  const queue = () => drawingsQueue(qc, SYMBOL);
  /** Dibuja `next` como lo hace el gráfico: a partir de lo que se ve. */
  const draw = (next: ChartDrawing[]) => queue().change({ before: shown() ?? [], after: next }).then(() => queue().getState().state, (e: Error) => e.message);
  /** Otro dispositivo guarda sin que este se entere. */
  const elsewhere = (list: ChartDrawing[]) => { server.list = list; server.version++; };

  beforeEach(() => {
    vi.useFakeTimers();
    Object.assign(server, { list: [a], version: 1, seen: 1, fail: null });
    server.drawings.mockReset().mockImplementation(async () => {
      if (server.fail) throw server.fail();
      server.seen = server.version;
      return server.list;
    });
    server.saveDrawings.mockReset().mockImplementation(async (_symbol: string, list: ChartDrawing[]) => {
      if (server.fail) throw server.fail();
      if (server.seen !== server.version) throw httpError(409);
      server.list = list;
      server.seen = ++server.version;
      return list;
    });
    qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  });
  afterEach(() => { vi.useRealTimers(); });
  const open = () => qc.fetchQuery(drawingsQuery(qc, SYMBOL));

  it('con la carga pendiente, dibujar no llama a saveDrawings', async () => {
    void qc.fetchQuery({ queryKey: KEY, queryFn: () => new Promise<ChartDrawing[]>(() => {}) });
    expect(await draw([b])).toBe(NOT_LOADED);
    expect(server.saveDrawings).not.toHaveBeenCalled();
  });

  it('con la carga fallida, dibujar no llama a saveDrawings ni da por buena la lista', async () => {
    server.fail = () => new Error('sin red');
    await open().catch(() => {});
    expect(await draw([b])).toBe(NOT_LOADED);
    expect(server.saveDrawings).not.toHaveBeenCalled();
    expect(shown()).toBeUndefined();
  });

  it('con [a] cargado, dibujar envía [a, b]', async () => {
    await open();
    expect(await draw([a, b])).toBe('saved');
    expect(server.saveDrawings).toHaveBeenCalledExactlyOnceWith(SYMBOL, [a, b]);
    expect(shown()).toEqual([a, b]);
  });

  it('una lectura en vuelo no borra el dibujo recién hecho al llegar', async () => {
    await open();
    let answer!: (list: ChartDrawing[]) => void;
    server.drawings.mockImplementationOnce(() => new Promise((r) => { answer = r; }));
    // Tras guardar otra cosa se vuelve a pedir la lista; llega la de antes del dibujo.
    const reading = qc.fetchQuery({ ...drawingsQuery(qc, SYMBOL), staleTime: 0 });
    expect(await draw([a, b])).toBe('saved');
    answer([a]);
    await reading.catch(() => {});
    await vi.runAllTimersAsync();
    expect(shown()).toEqual([a, b]);
  });

  it('se queda con lo que devuelve el servidor', async () => {
    await open();
    const fromServer = { ...b, color: '#f00' } as ChartDrawing;
    server.saveDrawings.mockResolvedValueOnce([a, fromServer]);
    expect(await draw([a, b])).toBe('saved');
    expect(shown()).toEqual([a, fromServer]);
  });

  it('dos dibujos seguidos con la red lenta: la respuesta del primero no tapa el segundo', async () => {
    await open();
    const first = draw([a, b]);
    const second = queue().change({ before: [a, b], after: [a, b, c] });
    await first;
    await second;
    expect(shown()).toEqual([a, b, c]);
    expect(server.list).toEqual([a, b, c]);
  });

  it('dos dispositivos: ni dibujar ni deshacer borran lo del otro', async () => {
    await open();
    elsewhere([a, other]);
    const mine = { before: [a], after: [a, b] };
    await queue().change(mine);
    expect(server.list).toEqual([a, other, b]);
    expect(shown()).toEqual([a, other, b]);
    await queue().change(inverse(mine));
    expect(server.list).toEqual([a, other]);
    await queue().change(mine);
    expect(server.list).toEqual([a, other, b]);
  });

  it('tras un 409 se vuelve a leer la lista del servidor, y el gráfico abierto enseña las dos', async () => {
    const observer = new QueryObserver(qc, drawingsQuery(qc, SYMBOL));
    const stop = observer.subscribe(() => {});
    await vi.waitFor(() => expect(shown()).toEqual([a]));
    elsewhere([a, c]);
    expect(await draw([a, b])).toBe('saved');
    expect(server.drawings).toHaveBeenCalledTimes(2);
    expect(observer.getCurrentResult().data).toEqual([a, c, b]);
    stop();
  });

  it('una escritura sin respuesta (status 0) no es un rechazo: el dibujo se queda, pendiente, y se reintenta', async () => {
    await open();
    server.fail = () => httpError(0, 'Sin conexión');
    expect(await draw([a, b])).toBe('pending');
    expect(shown()).toEqual([a, b]);
    server.fail = null;
    await vi.advanceTimersByTimeAsync(5_000);
    expect(queue().getState().state).toBe('saved');
    expect(server.list).toEqual([a, b]);
  });

  it('dos dispositivos, dos dibujos seguidos: se guardan los tres', async () => {
    await open();
    elsewhere([a, other]);
    await Promise.all([queue().change({ before: [a], after: [a, b] }), queue().change({ before: [a, b], after: [a, b, c] })]);
    expect(server.list).toEqual([a, other, b, c]);
  });

  it('sin conexión: se ve, queda pendiente con aviso y se guarda solo cuando vuelve la red', async () => {
    await open();
    server.fail = () => new TypeError('Failed to fetch');
    expect(await draw([a, b])).toBe('pending');
    expect(await draw([a, b, c])).toBe('pending');
    expect(shown()).toEqual([a, b, c]);
    expect(server.list).toEqual([a]);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(queue().getState().state).toBe('pending');
    // Mientras, el otro dispositivo sí ha guardado.
    elsewhere([a, other]);
    server.fail = null;
    await vi.advanceTimersByTimeAsync(60_000);
    expect(queue().getState().state).toBe('saved');
    expect(server.list).toEqual([a, other, b, c]);
    expect(shown()).toEqual([a, other, b, c]);
  });

  it('volver a leer la lista con algo pendiente no lo quita de la pantalla', async () => {
    await open();
    server.saveDrawings.mockRejectedValue(new TypeError('Failed to fetch'));
    await draw([a, b]);
    // El gráfico se cerró hace rato y se vuelve a abrir.
    qc.removeQueries({ queryKey: KEY });
    expect(await open()).toEqual([a, b]);
  });

  it('un guardado que no contesta pasa a pendiente; si había llegado, repetirlo no duplica nada', async () => {
    await open();
    server.saveDrawings.mockImplementationOnce((_s: string, list: ChartDrawing[]) => {
      server.list = list;
      server.version++;
      return new Promise(() => {});
    });
    const done = draw([a, b]);
    await vi.advanceTimersByTimeAsync(20_000);
    expect(await done).toBe('pending');
    await vi.advanceTimersByTimeAsync(5_000);
    expect(queue().getState().state).toBe('saved');
    expect(server.list).toEqual([a, b]);
  });

  it('lo que el servidor no admite se quita y se dice por qué, sin arrastrar lo demás', async () => {
    await open();
    server.fail = () => new TypeError('Failed to fetch');
    await draw([a, b]);
    await draw([a, b, c]);
    server.fail = null;
    const save = server.saveDrawings.getMockImplementation()!;
    server.saveDrawings.mockImplementation(async (s: string, list: ChartDrawing[]) => {
      if (list.some((d) => d.id === 'b')) throw httpError(400, 'Has llegado al límite.');
      return save(s, list);
    });
    await vi.advanceTimersByTimeAsync(15_000);
    expect(queue().getState()).toEqual({ state: 'rejected', message: 'Has llegado al límite.' });
    expect(server.list).toEqual([a, c]);
    expect(shown()).toEqual([a, c]);
  });

  it('si entra otra cuenta, lo pendiente de la anterior no se le guarda', async () => {
    qc.setQueryData(['session'], { authenticated: true, user: { id: 'ana' } });
    await open();
    server.fail = () => httpError(0);
    await draw([a, b]);
    server.fail = null;
    server.saveDrawings.mockClear();
    qc.setQueryData(['session'], { authenticated: true, user: { id: 'luis' } });
    await vi.advanceTimersByTimeAsync(300_000);
    expect(server.saveDrawings).not.toHaveBeenCalled();
  });

  it('con la sesión caducada no se envía nada', async () => {
    await open();
    server.saveDrawings.mockRejectedValue(httpError(401));
    await draw([a, b]);
    qc.setQueryData(['session'], { authenticated: false });
    const calls = server.saveDrawings.mock.calls.length;
    await vi.advanceTimersByTimeAsync(300_000);
    expect(server.saveDrawings).toHaveBeenCalledTimes(calls);
    expect(shown()).toEqual([a, b]);
    // Al entrar otra vez, se guarda.
    server.saveDrawings.mockImplementation(async (_s: string, list: ChartDrawing[]) => (server.list = list));
    qc.setQueryData(['session'], { authenticated: true });
    await vi.advanceTimersByTimeAsync(60_000);
    expect(server.list).toEqual([a, b]);
  });
});
