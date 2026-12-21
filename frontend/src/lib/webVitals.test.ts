import { describe, expect, it } from 'vitest';
import { clsTracker, pageGroup } from './webVitals.ts';

describe('tiempos de las visitas', () => {
  it('manda el grupo de la pantalla, nunca la ruta', () => {
    expect(['/', '/demo/cartera', '/lista/4', '/cartera/renta', '/valor/SAN.MC'].map(pageGroup))
      .toEqual(['portada', 'demo', 'lista', 'cartera', 'otra']);
  });

  it('CLS es el peor grupo de saltos seguidos, no la suma de toda la visita', () => {
    const cls = clsTracker();
    cls.add(0.05, 100);
    cls.add(0.05, 600);
    cls.add(0.02, 5000);
    expect(cls.value()).toBeCloseTo(0.1);
  });
});
