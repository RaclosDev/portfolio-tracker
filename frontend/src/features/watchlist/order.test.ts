import { describe, expect, it } from 'vitest';
import { DEFAULT_SORT, nearestGap, nextSort, savedSort } from './order.ts';

describe('nearestGap', () => {
  it('cuenta la compra y la venta: manda la más cercana', () => {
    expect(nearestGap({ nearestDistancePct: -0.2, sellNearestDistancePct: 0.05 })).toBe(-0.05);
    expect(nearestGap({ nearestDistancePct: -0.03, sellNearestDistancePct: 0.4 })).toBe(-0.03);
  });

  it('en zona de venta y sin precio de compra va arriba del todo, no al final', () => {
    expect(nearestGap({ nearestDistancePct: null, sellNearestDistancePct: 0 })).toBe(0);
  });

  it('sin precios puestos, null: al final', () => {
    expect(nearestGap({ nearestDistancePct: null, sellNearestDistancePct: null })).toBeNull();
  });
});

describe('nextSort', () => {
  it('de mayor a menor, al revés y vuelta al orden de siempre', () => {
    const a = nextSort(DEFAULT_SORT, 'price');
    expect(a).toEqual({ id: 'price', dir: 'desc' });
    const b = nextSort(a, 'price');
    expect(b).toEqual({ id: 'price', dir: 'asc' });
    expect(nextSort(b, 'price')).toEqual(DEFAULT_SORT);
  });

  it('los nombres empiezan por la A', () => {
    expect(nextSort(DEFAULT_SORT, 'name')).toEqual({ id: 'name', dir: 'asc' });
    expect(nextSort({ id: 'name', dir: 'asc' }, 'name')).toEqual({ id: 'name', dir: 'desc' });
    expect(nextSort({ id: 'name', dir: 'desc' }, 'name')).toEqual(DEFAULT_SORT);
  });

  it('las órdenes empiezan por la que caduca antes', () => {
    expect(nextSort(DEFAULT_SORT, 'order')).toEqual({ id: 'order', dir: 'asc' });
  });

  it('el propio orden de siempre (cabecera del móvil) solo se invierte', () => {
    expect(nextSort(DEFAULT_SORT, 'near')).toEqual({ id: 'near', dir: 'asc' });
    expect(nextSort({ id: 'near', dir: 'asc' }, 'near')).toEqual(DEFAULT_SORT);
  });
});

describe('savedSort', () => {
  it('quien tenía guardado el orden del mapa de precios conserva el mismo orden', () => {
    expect(savedSort({ id: 'map', dir: 'asc' })).toEqual({ id: 'near', dir: 'asc' });
    expect(savedSort({ id: 'quotePrice', dir: 'desc' })).toEqual({ id: 'price', dir: 'desc' });
    expect(savedSort({})).toEqual(DEFAULT_SORT);
  });
});
