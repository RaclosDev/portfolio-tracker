import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const toast = vi.hoisted(() => vi.fn(() => 1));
const reload = vi.hoisted(() => vi.fn(async () => undefined));
const unsaved = vi.hoisted(() => ({ on: false }));
vi.mock('../components/feedback.tsx', () => ({ toast, dismissToast: vi.fn() }));
vi.mock('../components/unsaved.ts', () => ({ hasUnsaved: () => unsaved.on }));
vi.mock('./saving.ts', () => ({ reloadWhenSaved: reload }));
const answer = vi.fn(async () => new Response('<script type="module" src="/assets/index-1.js"></script>'));
const { onMissingChunk, preloadQuietly } = await import('./missingChunk.ts');

class Storage {
  data = new Map<string, string>();
  works = true;
  getItem(k: string) { return this.data.get(k) ?? null; }
  setItem(k: string, v: string) { if (this.works) this.data.set(k, v); }
}
/** Como Vite: primero avisa y luego lanza el mismo error. */
const settle = () => vi.advanceTimersByTimeAsync(50);
const fail = () => {
  const payload = new Error('Failed to fetch dynamically imported module');
  onMissingChunk(Object.assign(new Event('vite:preloadError'), { payload }));
  throw payload;
};
let session: Storage;
beforeEach(() => {
  vi.useFakeTimers();
  toast.mockClear();
  reload.mockClear();
  unsaved.on = false;
  session = new Storage();
  vi.stubGlobal('Storage', Storage);
  vi.stubGlobal('sessionStorage', session);
  vi.stubGlobal('navigator', { onLine: true });
  answer.mockClear();
  vi.stubGlobal('fetch', answer);
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

it('un trozo que ya no existe recarga una vez por minuto como mucho', async () => {
  onMissingChunk();
  onMissingChunk();
  await settle();
  onMissingChunk();
  await settle();
  expect(reload).toHaveBeenCalledTimes(1);
  vi.advanceTimersByTime(61_000);
  onMissingChunk();
  await settle();
  expect(reload).toHaveBeenCalledTimes(2);
});

it('sin red, o al bajarlo por adelantado, no hace nada; con algo a medias, lo ofrece', async () => {
  vi.stubGlobal('navigator', { onLine: false });
  onMissingChunk();
  vi.stubGlobal('navigator', { onLine: true });
  await preloadQuietly(async () => fail());
  await settle();
  expect(answer).not.toHaveBeenCalled();
  expect(toast).not.toHaveBeenCalled();
  unsaved.on = true;
  onMissingChunk();
  await settle();
  expect(toast).toHaveBeenCalledTimes(1);
  expect(reload).not.toHaveBeenCalled();
});

it('si falla lo que se ha pedido mientras otra cosa baja por adelantado, sí recarga', async () => {
  void preloadQuietly(() => new Promise(() => undefined));
  expect(fail).toThrow();
  await settle();
  expect(reload).toHaveBeenCalledTimes(1);
});

it('si no puede apuntar que ha recargado, lo ofrece en vez de recargar sin fin', async () => {
  session.works = false;
  onMissingChunk();
  await settle();
  vi.stubGlobal('sessionStorage', { getItem: () => null, setItem: () => undefined });
  onMissingChunk();
  await settle();
  expect(reload).not.toHaveBeenCalled();
  expect(toast).toHaveBeenCalledTimes(2);
});

it.each([
  ['no llega nada', async () => { throw new TypeError('Failed to fetch'); }],
  ['contesta la página de una wifi', async () => new Response('<h1>Entra en la wifi</h1>')],
  ['el servidor está caído', async () => new Response('', { status: 502 })],
])('el navegador dice que hay red y %s: no recarga, y con algo a medias lo dice sin ofrecerlo', async (_, net) => {
  vi.stubGlobal('fetch', net);
  onMissingChunk();
  await settle();
  expect(toast).not.toHaveBeenCalled();
  unsaved.on = true;
  onMissingChunk();
  await settle();
  expect(toast).toHaveBeenCalledExactlyOnceWith('No se ha podido cargar una parte de la app.', { kind: 'error' });
  expect(reload).not.toHaveBeenCalled();
});
