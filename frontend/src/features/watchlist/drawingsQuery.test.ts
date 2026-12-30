import type { ChartDrawing } from '@/shared';
import { focusManager, QueryClient, QueryObserver } from '@tanstack/react-query';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { inverse, isNoop, undoOn } from './drawingsChange.ts';
import { discardAll } from '../../lib/saving.ts';
import { drawingsKey, drawingsQuery, drawingsQueue, NOT_LOADED, restoreDrawings } from './drawingsQuery.ts';

// El cliente real toca `window` al cargarse: en su lugar, un servidor con la versión de cada guardado (ETag).
const server = vi.hoisted(() => {
  const s = {
    list: [] as unknown[], version: 1, seen: 1,
    fail: null as null | (() => Error),
    saveDrawings: vi.fn(), drawings: vi.fn(),
  };
  return s;
});
const browser = vi.hoisted(() => ({ data: new Map<string, string>(), full: false, signedIn: true }));
vi.mock('../../api/client.ts', () => ({
  api: { saveDrawings: server.saveDrawings, drawings: server.drawings },
  AUTH_CHANGED: 'cuenta', DEMO: false, LS_PENDING_DRAWINGS: 'dibujos', sessionHinted: () => browser.signedIn,
}));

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

  it('al volver a la app se ve lo añadido, movido y borrado en otro dispositivo', async () => {
    qc.mount();
    const stop = new QueryObserver(qc, drawingsQuery(qc, SYMBOL)).subscribe(() => {});
    await vi.waitFor(() => expect(shown()).toEqual([a]));
    for (const list of [[a, other], [hline('a', 9), other], [other]]) {
      elsewhere(list);
      await vi.advanceTimersByTimeAsync(60_000);
      focusManager.setFocused(false);
      focusManager.setFocused(true);
      await vi.waitFor(() => expect(shown()).toEqual(list));
    }
    focusManager.setFocused(undefined);
    stop();
    qc.unmount();
  });

  it('lo leído a mitad de un arrastre espera a soltar, y lo movido aquí no pisa lo del otro', async () => {
    await open();
    let held = true;
    queue().busy.add(() => held);
    elsewhere([a, other]);
    void qc.fetchQuery({ ...drawingsQuery(qc, SYMBOL), staleTime: 0 }).catch(() => {});
    await vi.advanceTimersByTimeAsync(3_000);
    expect(shown()).toEqual([a]);
    held = false;
    const moved = hline('a', 11);
    expect(await draw([moved])).toBe('saved');
    await vi.runAllTimersAsync();
    expect(server.list).toEqual([moved, other]);
    expect(shown()).toEqual([moved, other]);
  });

  it('con cambios sin red, volver a leer junta lo de los dos', async () => {
    await open();
    server.saveDrawings.mockRejectedValueOnce(httpError(0));
    expect(await draw([a, b])).toBe('pending');
    elsewhere([other]);
    await qc.fetchQuery({ ...drawingsQuery(qc, SYMBOL), staleTime: 0 });
    expect(shown()).toEqual([other, b]);
    await vi.runAllTimersAsync();
    expect(server.list).toEqual([other, b]);
  });

  it('deshacer y rehacer no devuelven lo que ha borrado otro dispositivo, se sepa ya o no', async () => {
    await open();
    const moved = hline('a', 11);
    await draw([moved, b]);
    const move = { before: [a, b], after: [moved, b] };
    // Ya se ve que no está.
    expect(isNoop(undoOn([b], inverse(move)))).toBe(true);
    expect(isNoop(undoOn([], inverse({ before: [a], after: [a, b] })))).toBe(true);
    // Lo borrado aquí sí vuelve.
    expect(undoOn([a], inverse({ before: [a, b], after: [a] })).after).toEqual([a, b]);
    // Aún no se ve: lo dice el 409.
    elsewhere([b]);
    await queue().change(undoOn(shown()!, inverse(move)));
    expect(server.list).toEqual([b]);
    expect(shown()).toEqual([b]);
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

describe('dibujos pendientes al cerrar la app', () => {
  /** Una pestaña (o la app reabierta): su propia caché, y el navegador y el servidor de todas. */
  const tab = (id = 'ana') => {
    const qc = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    qc.setQueryData(['session'], { authenticated: true, user: { id } });
    const shown = () => qc.getQueryData<ChartDrawing[]>(KEY);
    return {
      qc, shown, queue: () => drawingsQueue(qc, SYMBOL), open: () => qc.fetchQuery(drawingsQuery(qc, SYMBOL)),
      draw: (next: ChartDrawing[]) => drawingsQueue(qc, SYMBOL).change({ before: shown() ?? [], after: next }),
    };
  };
  const reopen = (id = 'ana') => {
    browser.data.set('cuenta', id);
    const t = tab(id);
    restoreDrawings(t.qc, id);
    return t;
  };
  const stored = () => browser.data.get('dibujos') ?? '';
  const offline = () => { server.fail = () => httpError(0); };
  const settle = () => vi.advanceTimersByTimeAsync(100);
  /** Dibuja `b` sin red y cierra la app: la página deja de existir y no vuelve a intentarlo. */
  const drawAndClose = async () => {
    const t = tab();
    await t.open();
    offline();
    await t.draw([a, b]);
    vi.clearAllTimers();
    server.fail = null;
    server.saveDrawings.mockClear();
    return t;
  };

  beforeEach(() => {
    vi.useFakeTimers();
    browser.data.clear();
    browser.data.set('cuenta', 'ana');
    Object.assign(browser, { full: false, signedIn: true });
    vi.stubGlobal('Storage', undefined); // Node 26 trae el suyo, y el de abajo no lo es
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => browser.data.get(k) ?? null,
      setItem: (k: string, v: string) => { if (browser.full) throw new Error('lleno'); browser.data.set(k, v); },
      removeItem: (k: string) => browser.data.delete(k),
    });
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
  });
  afterEach(() => {
    discardAll();
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it('al reabrir se envían solos, sin abrir el gráfico, y una sola vez', async () => {
    const t = await drawAndClose();
    expect(t.queue().getState()).toEqual({ state: 'pending', kept: true });
    reopen();
    await settle();
    expect(server.list).toEqual([a, b]);
    expect(stored()).not.toContain('"b"');
    reopen();
    await settle();
    expect(server.saveDrawings).toHaveBeenCalledTimes(1);
  });

  it('si otro dispositivo ha cambiado los de ese valor, se juntan: no se borra lo suyo', async () => {
    await drawAndClose();
    server.list = [{ ...a, color: '#f00' } as ChartDrawing, other];
    server.version++;
    const t = reopen();
    expect(await t.open()).toEqual([{ ...a, color: '#f00' }, other, b]);
    await settle();
    expect(server.list).toEqual([{ ...a, color: '#f00' }, other, b]);
    expect(t.shown()).toEqual(server.list);
  });

  it('reabierta también sin red, espera y los envía al volver', async () => {
    await drawAndClose();
    offline();
    const t = reopen();
    await settle();
    expect(t.queue().getState()).toEqual({ state: 'pending', kept: true });
    expect(server.saveDrawings).not.toHaveBeenCalled();
    server.fail = null;
    await vi.advanceTimersByTimeAsync(60_000);
    expect(server.list).toEqual([a, b]);
  });

  it('sin saber aún quién ha entrado no se envía nada', async () => {
    await drawAndClose();
    const t = tab();
    t.qc.removeQueries({ queryKey: ['session'] });
    restoreDrawings(t.qc, 'ana');
    await vi.advanceTimersByTimeAsync(60_000);
    expect(server.saveDrawings).not.toHaveBeenCalled();
    t.qc.setQueryData(['session'], { authenticated: true, user: { id: 'ana' } });
    await vi.advanceTimersByTimeAsync(60_000);
    expect(server.list).toEqual([a, b]);
  });

  it('a otra cuenta ni se le enseñan ni se le envían, y se borran', async () => {
    await drawAndClose();
    const t = reopen('luis');
    expect(await t.open()).toEqual([a]);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(server.saveDrawings).not.toHaveBeenCalled();
    expect(stored()).toBe('');
  });

  it('con la sesión cerrada, o de otra cuenta en otra pestaña, no se vuelven a dejar', async () => {
    const t = tab();
    await t.open();
    offline();
    browser.signedIn = false;
    await t.draw([a, b]);
    expect(t.queue().getState()).toEqual({ state: 'pending', kept: false });
    browser.signedIn = true;
    browser.data.set('cuenta', 'luis');
    await vi.advanceTimersByTimeAsync(60_000);
    expect(stored()).toBe('');
  });

  it('almacenamiento lleno: se avisa de no cerrar y se guarda igual al volver la red', async () => {
    const t = tab();
    await t.open();
    offline();
    browser.full = true;
    await t.draw([a, b]);
    expect(t.queue().getState()).toEqual({ state: 'pending', kept: false });
    server.fail = null;
    await vi.advanceTimersByTimeAsync(60_000);
    expect(server.list).toEqual([a, b]);
  });

  it.each(['{', '5', 'null', '{"account":"ana"}', '{"account":"ana","symbols":{"SAN.MC":[{"id":"x"},null]}}', '{"account":"ana","symbols":{"SAN.MC":7}}'])('lo ilegible (%s) se ignora', async (raw) => {
    browser.data.set('dibujos', raw);
    const t = reopen();
    expect(await t.open()).toEqual([a]);
    await t.draw([a, b]);
    expect(server.list).toEqual([a, b]);
  });

  it('dos pestañas: al volver la red lo envía una, y la otra lo ve', async () => {
    const one = tab();
    await one.open();
    offline();
    await one.draw([a, b]);
    const two = tab();
    await two.open().catch(() => {});
    server.saveDrawings.mockClear();
    server.fail = null;
    one.queue().retry();
    two.queue().retry();
    await settle();
    expect(server.saveDrawings).toHaveBeenCalledTimes(1);
    expect(server.list).toEqual([a, b]);
    // Lo que otro dispositivo quite después no vuelve.
    server.list = [a];
    server.version++;
    await vi.advanceTimersByTimeAsync(120_000);
    expect(server.list).toEqual([a]);
    expect([one, two].map((t) => t.queue().getState().state)).toEqual(['saved', 'saved']);
  });

  it('tras restaurar una copia no se envía nada, tampoco desde otra pestaña', async () => {
    const one = tab();
    await one.open();
    offline();
    await one.draw([a, b]);
    // Lo que deja `reloadRestored` en otra pestaña.
    browser.data.set('dibujos', JSON.stringify({ ...JSON.parse(stored()), symbols: {} }));
    server.fail = null;
    server.list = [other];
    server.version++;
    server.saveDrawings.mockClear();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(server.saveDrawings).not.toHaveBeenCalled();
    expect(one.shown()).toEqual([other]);

    const two = tab();
    await two.open();
    offline();
    await two.draw([other, c]);
    server.saveDrawings.mockClear();
    server.fail = null;
    discardAll();
    await vi.advanceTimersByTimeAsync(60_000);
    expect(server.saveDrawings).not.toHaveBeenCalled();
    expect(two.shown()).toEqual([other]);
  });

  it('una copia restaurada en otra pestaña mientras viajaba el guardado no se pisa', async () => {
    const t = tab();
    await t.open();
    server.saveDrawings.mockImplementationOnce(async () => {
      browser.data.set('dibujos', JSON.stringify({ ...JSON.parse(stored()), symbols: {} }));
      server.list = [other];
      server.version++;
      throw httpError(409);
    });
    await t.draw([a, b]);
    await vi.advanceTimersByTimeAsync(60_000);
    expect(server.list).toEqual([other]);
    expect(t.shown()).toEqual([other]);
    expect(t.queue().getState().state).toBe('saved');
  });

  it('borrado al caducar la sesión y vuelto a empezar por otro valor, lo de este no se da por enviado', async () => {
    const t = tab();
    await t.open();
    offline();
    await t.draw([a, b]);
    // Se ha borrado, se ha vuelto a entrar en otra pestaña y allí se ha dibujado en otro valor.
    browser.data.set('dibujos', JSON.stringify({ account: 'ana', record: 'otro', symbols: { 'BBVA.MC': [] } }));
    server.fail = null;
    await vi.advanceTimersByTimeAsync(60_000);
    expect(server.list).toEqual([a, b]);
  });

  it('dibujar no reenvía lo que ya envió otra pestaña: lo que ella cambió después se queda', async () => {
    const one = tab();
    await one.open();
    offline();
    await one.draw([a, b]);
    const two = tab();
    await two.open().catch(() => {});
    vi.clearAllTimers();
    server.fail = null;
    two.queue().retry();
    await settle();
    await two.open();
    await two.draw([a]); // y lo borra
    expect(server.list).toEqual([a]);
    server.seen = 0; // cada pestaña tiene su versión: la de esta es de antes
    await one.draw([a, b, c]);
    await settle();
    expect(server.list).toEqual([a, c]);
  });

  it('se apunta antes de que salga la petición, y solo lo que cambia', async () => {
    const t = tab();
    await t.open();
    server.saveDrawings.mockImplementationOnce(() => new Promise(() => {}));
    void t.draw([a, b]);
    expect(stored()).toContain('"b"');
    expect(stored()).not.toContain('"id":"a"');
  });
});
