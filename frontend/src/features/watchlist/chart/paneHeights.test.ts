import { describe, expect, it } from 'vitest';
import { dragPair, heightsAfterDrag, moveBorder, staysMaximized } from './paneHeights.ts';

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

describe('borde junto a un panel plegado', () => {
  const [abierto, plegado] = [false, true];
  it.each([
    ['plegado encima: el precio y el de debajo', [abierto, plegado, abierto], 2, [0, 2]],
    ['plegado debajo: los mismos dos', [abierto, plegado, abierto], 1, [0, 2]],
    ['dos plegados seguidos', [abierto, abierto, plegado, plegado, abierto], 3, [1, 4]],
    ['todos plegados por debajo: nadie con quien repartir', [abierto, abierto, plegado], 2, null],
    ['sin plegados', [abierto, abierto, abierto], 2, [1, 2]],
  ])('%s', (_, folded, at, pair) => {
    expect(dragPair(folded, at)).toEqual(pair);
  });
  it('reparte lo mismo entre los dos y ninguno baja de 30 px', () => {
    expect(moveBorder([0, 2], [3, 0.3, 1], [300, 28, 100], -50)).toEqual([2.5, 1.5]);
    expect(moveBorder([0, 2], [3, 0.3, 1], [300, 28, 100], 500)).toEqual([3.7, expect.closeTo(0.3)]);
    expect(moveBorder([0, 1], [1, 1], [25, 25], 10)).toEqual([1, 1]);
  });
});

describe('panel maximizado al cambiar los indicadores a la vista', () => {
  const before = new Map([['sma', 'main'], ['rsi', 'rsi'], ['macd', 'macd']]);
  it.each([
    ['nada cambia', 'rsi', [...before], true],
    ['uno nuevo en otro panel', 'rsi', [...before, ['atr', 'atr']], false],
    ['uno nuevo sobre el precio', 'rsi', [...before, ['ema', 'main']], false],
    ['uno nuevo en el mismo panel', 'rsi', [...before, ['ema', 'rsi']], true],
    ['sobre el precio, con el del precio maximizado', 'main', [...before, ['ema', 'main']], true],
    ['uno que pasa a otro panel', 'rsi', [['sma', 'main'], ['rsi', 'rsi'], ['macd', 'main']], false],
    ['se quita otro', 'rsi', [['rsi', 'rsi']], true],
    ['se quita el suyo', 'rsi', [['sma', 'main']], false],
    ['sin indicadores, el del precio', 'main', [], true],
  ] as [string, string, [string, string][], boolean][])('%s', (_, max, now, stays) => {
    expect(staysMaximized(max, before, new Map(now))).toBe(stays);
  });
});
