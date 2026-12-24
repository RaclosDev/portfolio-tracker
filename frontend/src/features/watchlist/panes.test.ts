import { describe, expect, it } from 'vitest';
import { MAIN_PANE, movePane, moveToNewPane, moveToPane, normalizeIndicator, paneOf, paneOrder, type Indicator } from './indicators.ts';

const ind = (id: string, kind: Indicator['kind'], pane?: string): Indicator => ({ id, kind, params: {}, color: '#2962FF', ...(pane ? { pane } : {}) });
const sma = ind('sma', 'sma');
const rsi = ind('rsi', 'rsi');
const macd = ind('macd', 'macd');
const vol = ind('vol', 'volume');

describe('paneles de indicadores', () => {
  it('cada uno en el de su tipo si no se ha movido', () => {
    expect(paneOf(sma)).toBe(MAIN_PANE);
    expect(paneOf(vol)).toBe(MAIN_PANE);
    expect(paneOrder([sma, rsi, macd])).toEqual([MAIN_PANE, 'rsi', 'macd']);
  });

  it('arrastrar el RSI al panel del MACD los junta en uno', () => {
    const next = moveToPane([sma, rsi, macd], 'rsi', 'macd');
    expect(paneOrder(next)).toEqual([MAIN_PANE, 'macd']);
    expect(next.filter((i) => paneOf(i) === 'macd').map((i) => i.id)).toEqual(['rsi', 'macd']);
  });

  it('superponer un oscilador al precio y volverlo a sacar a un panel nuevo debajo', () => {
    const over = moveToPane([sma, rsi, macd], 'macd', MAIN_PANE);
    expect(paneOrder(over)).toEqual([MAIN_PANE, 'rsi']);
    const out = moveToNewPane(over, 'macd', 'below');
    expect(paneOrder(out)).toHaveLength(3);
    expect(paneOrder(out)[1]).toBe(paneOf(out.find((i) => i.id === 'macd')!));
  });

  it('un panel nuevo encima de otro queda entre el precio y ese', () => {
    const joined = moveToPane([sma, rsi, macd], 'rsi', 'macd');
    const out = moveToNewPane(joined, 'rsi', 'above');
    const order = paneOrder(out);
    expect(order).toHaveLength(3);
    expect(order[1]).toBe(paneOf(out.find((i) => i.id === 'rsi')!));
    expect(order[2]).toBe('macd');
  });

  it('subir y bajar paneles; el del precio no se mueve', () => {
    expect(paneOrder(movePane([sma, rsi, macd], 'macd', -1))).toEqual([MAIN_PANE, 'macd', 'rsi']);
    expect(movePane([sma, rsi, macd], 'rsi', -1)).toEqual([sma, rsi, macd]);
    expect(movePane([sma, rsi, macd], MAIN_PANE, 1)).toEqual([sma, rsi, macd]);
  });

  it('quitar un panel quita lo que tiene dentro', () => {
    const joined = moveToPane([sma, rsi, macd], 'rsi', 'macd');
    expect(joined.filter((i) => paneOf(i) !== 'macd').map((i) => i.id)).toEqual(['sma']);
  });

  it('el panel se guarda y se lee de la cuenta', () => {
    expect(normalizeIndicator({ ...rsi, pane: 'macd' })?.pane).toBe('macd');
    expect(normalizeIndicator({ ...rsi, pane: '<script>' })?.pane).toBeUndefined();
  });
});
