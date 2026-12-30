import { describe, expect, it } from 'vitest';
import { heightsAfterDrag } from './paneHeights.ts';

const known = new Set(['main', 'rsi', 'macd', 'atr']);
const saved = { rsi: 0.5, macd: 0.4 };
const none = { collapsed: [], maxPane: null, known, usual: 0.32 };

describe('altos de los paneles tras arrastrar un separador', () => {
  it.each([
    ['todos abiertos', saved, ['main', 'rsi', 'macd'], [300, 180, 120], none, { rsi: 0.6, macd: 0.4 }],
    ['sin nada guardado', {}, ['main', 'rsi'], [300, 150], none, { rsi: 0.5 }],
    ['sin nada guardado y sin tirar de nada', {}, ['main', 'rsi'], [1, 0.32], none, null],
    ['uno plegado conserva el suyo', saved, ['main', 'rsi', 'macd'], [300, 28, 180], { ...none, collapsed: ['rsi'] }, { rsi: 0.5, macd: 0.6 }],
    ['uno oculto conserva el suyo', saved, ['main', 'macd'], [300, 180], none, { rsi: 0.5, macd: 0.6 }],
    ['uno quitado se olvida', { ...saved, viejo: 1 }, ['main', 'rsi', 'macd'], [300, 180, 120], none, { rsi: 0.6, macd: 0.4 }],
    ['quitar uno plegado no impide guardar', saved, ['main', 'macd'], [300, 180], { ...none, collapsed: ['rsi'], known: new Set(['main', 'macd']) }, { macd: 0.6 }],
    ['quitar u ocultar el maximizado no impide guardar', saved, ['main', 'macd'], [300, 180], { ...none, maxPane: 'rsi' }, { rsi: 0.5, macd: 0.6 }],
    ['con uno maximizado no se guarda', saved, ['main', 'rsi', 'macd'], [1, 9000, 1], { ...none, maxPane: 'rsi' }, null],
    ['con el del precio maximizado tampoco', saved, ['main', 'rsi', 'macd'], [9000, 1, 1], { ...none, maxPane: 'main' }, null],
    ['sin cambios', saved, ['main', 'rsi', 'macd'], [300, 150, 120], none, null],
    ['solo plegados', saved, ['main', 'rsi'], [300, 80], { ...none, collapsed: ['rsi'] }, null],
  ])('%s', (_, before, order, factors, state, after) => {
    expect(heightsAfterDrag(before, order, factors, state)).toEqual(after);
  });
});
