import { afterEach, beforeEach, expect, it, vi } from 'vitest';

const toast = vi.hoisted(() => vi.fn(() => 1));
const reload = vi.hoisted(() => vi.fn(async () => undefined));
const unsaved = vi.hoisted(() => ({ on: false }));
vi.mock('../components/feedback.tsx', () => ({ toast, dismissToast: vi.fn() }));
vi.mock('../components/unsaved.ts', () => ({ hasUnsaved: () => unsaved.on }));
vi.mock('./saving.ts', () => ({ reloadWhenSaved: reload }));
const { onMissingChunk, preloadQuietly } = await import('./missingChunk.ts');

class Storage {
  data = new Map<string, string>();
  works = true;
  getItem(k: string) { return this.data.get(k) ?? null; }
  setItem(k: string, v: string) { if (this.works) this.data.set(k, v); }
}
/** Como Vite: primero avisa y luego lanza el mismo error. */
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
});
afterEach(() => { vi.useRealTimers(); vi.unstubAllGlobals(); });

it('un trozo que ya no existe recarga una vez por minuto como mucho', () => {
  onMissingChunk();
  onMissingChunk();
  expect(reload).toHaveBeenCalledTimes(1);
  vi.advanceTimersByTime(61_000);
  onMissingChunk();
  expect(reload).toHaveBeenCalledTimes(2);
});

it('sin red, o al bajarlo por adelantado, no hace nada; con algo a medias, lo ofrece', async () => {
  vi.stubGlobal('navigator', { onLine: false });
  onMissingChunk();
  vi.stubGlobal('navigator', { onLine: true });
  await preloadQuietly(async () => fail());
  vi.runAllTimers();
  expect(toast).not.toHaveBeenCalled();
  unsaved.on = true;
  onMissingChunk();
  expect(toast).toHaveBeenCalledTimes(1);
  expect(reload).not.toHaveBeenCalled();
});

it('si falla lo que se ha pedido mientras otra cosa baja por adelantado, sí recarga', () => {
  void preloadQuietly(() => new Promise(() => undefined));
  expect(fail).toThrow();
  vi.runAllTimers();
  expect(reload).toHaveBeenCalledTimes(1);
});

it('si no puede apuntar que ha recargado, lo ofrece en vez de recargar sin fin', () => {
  session.works = false;
  onMissingChunk();
  vi.stubGlobal('sessionStorage', { getItem: () => null, setItem: () => undefined });
  onMissingChunk();
  expect(reload).not.toHaveBeenCalled();
  expect(toast).toHaveBeenCalledTimes(2);
});
