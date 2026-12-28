import { describe, expect, it } from 'vitest';
import { INDICATOR_DEFS } from '../watchlist/indicators.ts';
import { ALERT_INDICATORS, ALERT_KINDS, buildInd, defaultOther, draftParams, indDraft, KIND_ORDER } from './indicatorAlert.ts';

describe('avisos de indicador', () => {
  it('los parámetros y sus valores de serie son los del gráfico', () => {
    for (const kind of KIND_ORDER) {
      const chart = INDICATOR_DEFS[kind].params.filter((p) => p.key !== 'src' && p.key !== 'off').map((p) => [p.key, p.def]);
      expect(ALERT_KINDS[kind].params.map((p) => [p.key, p.def])).toEqual(chart);
      expect(INDICATOR_DEFS[kind].lines.map((l) => l.key).sort()).toEqual(ALERT_INDICATORS[kind]!.map(([k]) => k).sort());
    }
  });

  it('un aviso guardado se abre y se vuelve a guardar igual, con su desplazamiento', () => {
    const params = { n: 20, k: 2.5, off: 3 };
    expect(draftParams(indDraft('bb', 'upper', params))).toEqual(params);
  });

  it('cruce de la media de 50 con la de 200', () => {
    const a = indDraft('sma', 'v', { n: 50 });
    expect(buildInd(a, 'line', defaultOther(a))).toEqual({
      kind: 'sma', params: { n: 50 }, line: 'v', target: 'line', label: 'SMA 50',
      other: { kind: 'sma', params: { n: 200 }, line: 'v', label: 'SMA 200' },
    });
  });

  it('no deja periodos imposibles, cruces de una línea consigo misma ni escalas distintas', () => {
    const a = indDraft('sma', 'v', { n: 50 });
    for (const n of ['', '0', '1,5', '501', 'x']) expect(draftParams({ ...a, text: { n } })).toBeNull();
    expect(buildInd(a, 'line', a)).toBeNull();
    expect(buildInd(a, 'line', indDraft('rsi'))).toBeNull();
    expect(buildInd(indDraft('rsi'), 'price', a)).toBeNull();
  });

  it('un oscilador se cruza por defecto con su propia media o señal', () => {
    const macd = indDraft('macd');
    expect(buildInd(macd, 'line', defaultOther(macd))!.other).toMatchObject({ kind: 'macd', line: 'signal', label: 'Señal del MACD 12 26 9' });
    expect(defaultOther(indDraft('rsi'))).toMatchObject({ kind: 'rsi', line: 'ma' });
  });
});
