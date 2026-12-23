import { describe, expect, it } from 'vitest';
import { draftInstrument, freeTicker, proposeTicker } from './proposeTicker.ts';

describe('proposeTicker', () => {
  it('propone el ticker corto y, si ya está cogido, el símbolo entero', () => {
    expect(proposeTicker('SAN.MC', [])).toBe('SAN');
    expect(proposeTicker('FT:SEC0:GER:EUR', [])).toBe('SEC0');
    expect(proposeTicker('IE00B03HCZ61', [])).toBe('IE00B03HCZ61');
    expect(proposeTicker('SAN', [{ ticker: 'SAN' }])).toBe('SAN.US');
    expect(proposeTicker('SAN', [{ ticker: 'SAN' }, { ticker: 'SAN.US' }])).toBe('SAN-2');
    expect(proposeTicker('SAN.PA', [{ ticker: 'SAN' }])).toBe('SAN.PA');
  });
});

describe('valor de la cartera al que va un borrador de Vigilar', () => {
  const iag = { ticker: 'IAG', symbol: 'IAG.MC', isin: 'ES0177542018' };
  it('dos empresas con las mismas letras no se mezclan', () => {
    expect(draftInstrument({ symbol: 'IAG', ticker: 'IAG' }, [iag])).toBeUndefined();
    expect(draftInstrument({ symbol: 'IAG', ticker: 'IAG', isin: 'CA4509131088' }, [{ ...iag, symbol: null }])).toBeUndefined();
    expect(freeTicker('IAG', 'IAG', [iag])).toBe('IAG.US');
    expect(freeTicker('OTRO', 'OTRO.MC', [iag])).toBe('OTRO');
  });
  it('el mismo valor se reconoce por símbolo, por ISIN o si aún no tiene cotización', () => {
    expect(draftInstrument({ symbol: 'iag.mc', ticker: 'X' }, [iag])).toBe(iag);
    expect(draftInstrument({ symbol: 'IAG.L', ticker: 'IAG', isin: 'ES0177542018' }, [iag])).toBe(iag);
    const plain = { ...iag, symbol: null };
    expect(draftInstrument({ symbol: 'IAG.MC', ticker: 'IAG' }, [plain])).toBe(plain);
  });
});
