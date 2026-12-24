import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { isSaving, reloadWhenSaved, trackSaving, whileSaving } from './saving.ts';

const reload = vi.fn();
const listen = vi.fn();
beforeEach(() => {
  vi.useFakeTimers();
  vi.stubGlobal('location', { reload });
  vi.stubGlobal('window', { addEventListener: listen });
  vi.stubGlobal('navigator', { onLine: true });
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  vi.clearAllMocks();
});

it('un paso posterior cuenta como guardado en curso hasta que acaba, también si falla', async () => {
  let fail = (_: Error) => {};
  const work = whileSaving(new Promise((_, reject) => { fail = reject; })).catch(() => 'fallo');
  expect(isSaving()).toBe(true);
  fail(new Error('x'));
  await expect(work).resolves.toBe('fallo');
  expect(isSaving()).toBe(false);
});

it('«Recargar» espera a que se guarde y no pregunta', async () => {
  let left = true;
  const stop = trackSaving(() => left);
  void reloadWhenSaved();
  await vi.advanceTimersByTimeAsync(500);
  expect(reload).not.toHaveBeenCalled();
  left = false;
  await vi.advanceTimersByTimeAsync(100);
  expect(reload).toHaveBeenCalledTimes(1);
  expect(listen).not.toHaveBeenCalled();
  stop();
});

it('si no se puede guardar, recarga igual, con la pregunta del navegador; sin red, sin esperar', async () => {
  const stop = trackSaving(() => true);
  void reloadWhenSaved();
  await vi.advanceTimersByTimeAsync(3_100);
  expect(reload).toHaveBeenCalledTimes(1);
  expect(listen).toHaveBeenCalledWith('beforeunload', expect.any(Function), { once: true });
  vi.stubGlobal('navigator', { onLine: false });
  void reloadWhenSaved();
  expect(reload).toHaveBeenCalledTimes(2);
  stop();
});
