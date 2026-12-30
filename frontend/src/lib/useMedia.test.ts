import { afterEach, expect, it, vi } from 'vitest';
import { matchesPaper, MOBILE, TOUCH } from './useMedia.ts';

afterEach(() => vi.unstubAllGlobals());

it('el papel no es un móvil aunque se imprima desde uno, y el dedo es el del aparato', () => {
  vi.stubGlobal('window', { matchMedia: (q: string) => ({ matches: q === TOUCH }) });
  expect(matchesPaper(MOBILE)).toBe(false);
  expect(matchesPaper('(max-width: 1050px)')).toBe(true);
  expect(matchesPaper('(min-width: 1024px)')).toBe(false);
  expect(matchesPaper(TOUCH)).toBe(true);
});
