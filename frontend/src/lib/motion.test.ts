import { afterEach, describe, expect, it, vi } from 'vitest';
import { scrollBehavior } from './motion.ts';

const withReduce = (reduce: boolean) =>
  vi.stubGlobal('matchMedia', (q: string) => ({ matches: reduce && q.includes('prefers-reduced-motion: reduce') }));

describe('scrollBehavior', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('anima si el sistema no pide reducir el movimiento', () => {
    withReduce(false);
    expect(scrollBehavior()).toBe('smooth');
  });

  it('salta sin animar con «reducir movimiento»', () => {
    withReduce(true);
    expect(scrollBehavior()).toBe('auto');
  });

  it('sin matchMedia (fuera del navegador) anima', () => {
    vi.stubGlobal('matchMedia', undefined);
    expect(scrollBehavior()).toBe('smooth');
  });
});
