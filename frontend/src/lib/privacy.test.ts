import { afterEach, beforeEach, expect, it, vi } from 'vitest';

/* Dos pestañas: el cambio llega por `storage` y se aplica sin volver a guardarlo. */
let onStorage: (e: { key: string | null; newValue: string | null }) => void;
const setItem = vi.fn();
const toggle = vi.fn();

beforeEach(() => {
  vi.resetModules();
  setItem.mockClear();
  vi.stubGlobal('localStorage', { getItem: () => null, setItem });
  vi.stubGlobal('document', { documentElement: { classList: { toggle } } });
  vi.stubGlobal('window', { addEventListener: (_: string, l: typeof onStorage) => { onStorage = l; } });
});
afterEach(() => vi.unstubAllGlobals());

it('el modo privado puesto o quitado en otra pestaña llega a esta sin volver a escribirlo', async () => {
  const { isPrivate } = await import('./privacy.ts');
  const { money, qty } = await import('./format.ts');
  onStorage({ key: 'watchlist.privado', newValue: '1' });
  expect([isPrivate(), money(1234), qty(12)]).toEqual([true, '•••', '•••']);
  expect(toggle).toHaveBeenLastCalledWith('is-private', true);
  onStorage({ key: 'otra', newValue: '0' });
  onStorage({ key: null, newValue: null });
  expect(isPrivate()).toBe(true);
  onStorage({ key: 'watchlist.privado', newValue: '0' });
  expect(isPrivate()).toBe(false);
  expect(setItem).not.toHaveBeenCalled();
});

it('el aviso de que se vende de más no dice cuántas tienes', async () => {
  const { privateText, setPrivate } = await import('./privacy.ts');
  const text = 'Se venden 1.234,5 acciones pero solo hay 40,25.';
  expect(privateText(text)).toBe(text);
  setPrivate(true);
  expect(privateText(text)).toBe('Se venden ••• acciones pero solo hay •••.');
  expect(privateText('El 05/11/25 se venden 3 acciones pero solo hay 0.')).toBe('El 05/11/25 se venden ••• acciones pero solo hay •••.');
  expect(privateText('El valor 2 ya existe.')).toBe('El valor 2 ya existe.');
});
