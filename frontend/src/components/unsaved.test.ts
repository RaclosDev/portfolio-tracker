import { expect, it, vi } from 'vitest';

vi.mock('./feedback.tsx', () => ({ confirmAction: vi.fn(async () => false) }));
const { confirmAction } = await import('./feedback.tsx');
const { confirmLeave, trackUnsaved } = await import('./unsaved.ts');

it('cerrar una ficha pregunta solo si hay algo sin guardar, y se queda si se dice que no', async () => {
  expect(await confirmLeave()).toBe(true);
  expect(confirmAction).not.toHaveBeenCalled();

  const done = trackUnsaved();
  expect(await confirmLeave()).toBe(false);
  vi.mocked(confirmAction).mockResolvedValueOnce(true);
  expect(await confirmLeave()).toBe(true);

  done();
  expect(await confirmLeave()).toBe(true);
  expect(confirmAction).toHaveBeenCalledTimes(2);
});

it('la edición de un campo guarda al cerrar en vez de preguntar', async () => {
  const save = vi.fn(async () => true);
  const done = trackUnsaved(save);
  expect(await confirmLeave()).toBe(true);
  expect(save).toHaveBeenCalledOnce();
  done();
});
