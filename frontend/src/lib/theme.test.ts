import { expect, it, vi } from 'vitest';

it('el icono retirado (o uno desconocido) pasa al normal; los demás se respetan', async () => {
  const root = { style: { setProperty: () => {} }, dataset: {} };
  vi.stubGlobal('localStorage', { getItem: () => 'paper', setItem: () => {} });
  vi.stubGlobal('window', { matchMedia: () => ({ addEventListener: () => {} }), addEventListener: () => {}, location: { search: '', pathname: '/' } });
  vi.stubGlobal('getComputedStyle', () => ({ getPropertyValue: () => '' }));
  const icon = { setAttribute: vi.fn() };
  vi.stubGlobal('document', { documentElement: root, querySelector: () => icon, querySelectorAll: () => [] });
  const { applyIcon, knownIcon } = await import('./theme.ts');
  // Al arrancar con el retirado en el navegador no se pide un fichero que ya no existe.
  expect(icon.setAttribute).not.toHaveBeenCalled();
  expect(['paper', undefined, 'ink', 'night'].map(knownIcon)).toEqual(['ink', 'ink', 'ink', 'night']);
  applyIcon('paper' as 'ink');
  expect(icon.setAttribute).toHaveBeenCalledWith('href', '/icons/ink.svg');
  vi.unstubAllGlobals();
});
