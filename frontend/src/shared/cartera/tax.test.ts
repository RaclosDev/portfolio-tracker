import { describe, expect, it } from 'vitest';
import { computeLedger } from './ledger.ts';
import { operationInputSchema, type Operation, type OperationInput } from './schemas.ts';
import { computeTaxYears, treatyRate } from './tax.ts';

const ops = (inputs: OperationInput[]): Operation[] => inputs.map((input, index) => ({ id: index + 1, ...operationInputSchema.parse(input) }));
const r2 = (n: number) => Math.round(n * 100) / 100;

/** Informe del año de un dividendo extranjero de 1.000 € brutos con `withheld` € retenidos en origen. */
function dividendYear(isin: string, year: number, withheld: number) {
  const ledger = computeLedger(
    ops([
      { date: `${year}-01-10`, ticker: 'X', type: 'buy', shares: 10, amountEur: 1000 },
      { date: `${year}-06-01`, ticker: 'X', type: 'dividend', amountEur: 1000, withholdingForeign: withheld },
    ]),
    [{ ticker: 'X', symbol: null, isin }],
  );
  return computeTaxYears(ledger, year).find((y) => y.year === year)!;
}

describe('tipo del convenio: Japón', () => {
  // Toyota (JP3633400001). Japón retiene el 15,315 % a los no residentes.
  it('hasta 2021 rige el convenio de 1974: 15 %', () => {
    expect(treatyRate('JP3633400001', 2021)).toBe(0.15);
    expect(treatyRate('JP3633400001', 2015)).toBe(0.15);
    // De los 153,15 € retenidos se deducen 150 € (antes, con el 10 %, 100 €).
    expect(r2(dividendYear('JP3633400001', 2021, 153.15).foreignDeduction)).toBe(150);
  });

  it('desde 2022 rige el convenio de 2018: 5 %', () => {
    expect(treatyRate('JP3633400001', 2022)).toBe(0.05);
    expect(treatyRate('JP3633400001', 2026)).toBe(0.05);
    // Sin año, el tipo vigente.
    expect(treatyRate('JP3633400001')).toBe(0.05);
    // De los 153,15 € retenidos se deducen 50 € (antes, con el 10 %, 100 €); el resto se reclama en Japón.
    const y = dividendYear('JP3633400001', 2023, 153.15);
    expect(r2(y.foreignDeduction)).toBe(50);
    expect(r2(y.balanceEstimate)).toBe(r2(y.taxEstimate - 50));
  });
});

describe('tipo del convenio: Irlanda', () => {
  it('sigue en 0: el convenio deja exentos en Irlanda los dividendos de un residente en España', () => {
    // Accenture (IE00B4BNMY34) con el 25 % retenido por no haber pedido la exención: no se deduce en España
    // (art. 10.1.c del convenio); esa retención se reclama a la Hacienda irlandesa.
    expect(treatyRate('IE00B4BNMY34', 2024)).toBe(0);
    const y = dividendYear('IE00B4BNMY34', 2024, 250);
    expect(y.foreignDeduction).toBe(0);
    expect(r2(y.balanceEstimate)).toBe(190);
  });
});

describe('tipo del convenio: los demás países no dependen del año', () => {
  it('EE. UU., Alemania y un país fuera de la tabla', () => {
    for (const year of [2010, 2021, 2022, 2026]) {
      expect(treatyRate('US0378331005', year)).toBe(0.15);
      expect(treatyRate('DE0007164600', year)).toBe(0.15);
      expect(treatyRate('ZZ0000000000', year)).toBe(0.15);
      expect(treatyRate(null, year)).toBe(0.15);
    }
  });
});
