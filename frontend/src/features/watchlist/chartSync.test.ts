import { describe, expect, it, vi } from 'vitest';
import { createChartSync, indexAtOrBefore } from './chartSync.ts';

describe('cursor sincronizado de la cuadrícula', () => {
  const bars = [{ t: '2026-01-05' }, { t: '2026-01-06' }, { t: '2026-01-08' }];

  it('busca la vela de esa fecha o la anterior', () => {
    expect(indexAtOrBefore(bars, '2026-01-06')).toBe(1);
    expect(indexAtOrBefore(bars, '2026-01-07')).toBe(1);
    expect(indexAtOrBefore(bars, '2026-02-01')).toBe(2);
    expect(indexAtOrBefore(bars, '2025-12-31')).toBe(-1);
  });

  it('avisa a todos los suscritos y deja de avisar al quitarse', () => {
    const sync = createChartSync();
    const a = vi.fn();
    const off = sync.on(a);
    const me = {};
    sync.emit(me, '2026-01-05');
    expect(a).toHaveBeenCalledWith(me, '2026-01-05');
    off();
    sync.emit(me, null);
    expect(a).toHaveBeenCalledTimes(1);
  });
});
