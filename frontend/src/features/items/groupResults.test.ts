import { describe, expect, it } from 'vitest';
import { groupResults } from './groupResults.ts';

const t = (symbol: string, name: string, isin?: string) => ({ symbol, name, exchange: null, type: 'EQUITY', isin });
const p = (isin: string, name: string) => ({ isin, name, type: 'EQUITY' });
const none = () => [];

describe('groupResults', () => {
  it('una fila por empresa aunque llegue como producto y como tickers', () => {
    const r = groupResults('santander', [t('SAN.MC', 'Banco Santander, S.A.'), t('BSD2.DE', 'BANCO SANTANDER')], [p('ES0113900J37', 'Banco Santander S.A.')], none);
    expect(r).toHaveLength(1);
    expect(r[0]!.tickers.map((x) => x.symbol)).toEqual(['SAN.MC', 'BSD2.DE']);
    expect(r[0]!.direct).toBeNull();
  });

  it('el ticker escrito va primero y se elige directamente', () => {
    const r = groupResults('aapl', [t('AAPL', 'Apple Inc.'), t('AAPL.MX', 'Apple Inc.')], [p('US0000000001', 'Leverage AAPL'), p('US0378331005', 'Apple')], none);
    expect(r.map((c) => c.name)).toEqual(['Apple', 'Leverage AAPL']);
    expect(r[0]!.direct?.symbol).toBe('AAPL');
  });

  it('con otro nombre, lo junta por ISIN o por sus bolsas', () => {
    const inditex = p('ES0148396007', 'Inditex');
    expect(groupResults('inditex', [t('ITX.MC', 'Industria de Diseño Textil', 'ES0148396007')], [inditex], none)).toHaveLength(1);
    expect(groupResults('inditex', [t('ITX.MC', 'Industria de Diseño Textil')], [inditex], () => ['ITX.MC'])).toHaveLength(1);
  });

  it('no mezcla dos clases de fondo con el mismo nombre', () => {
    const r = groupResults('fondo', [t('0P0001', 'Fondo X')], [p('LU0000000001', 'Fondo X'), p('LU0000000002', 'Fondo X')], none);
    expect(r).toHaveLength(3);
    expect(r[2]!.direct?.symbol).toBe('0P0001');
  });

  it('un ticker con otro ISIN no se junta por el nombre', () => {
    expect(groupResults('fondo', [t('F.PA', 'Fondo X', 'LU0000000002')], [p('LU0000000001', 'Fondo X')], none)).toHaveLength(2);
  });
});
