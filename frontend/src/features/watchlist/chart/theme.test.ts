import { expect, it } from 'vitest';
import { esVolume } from './theme.ts';

it('el eje de los indicadores de volumen se escribe en español, como la leyenda', () => {
  expect(esVolume.formatter(8_710_000).replace(/\s/g, ' ')).toBe('8,71 M');
});
