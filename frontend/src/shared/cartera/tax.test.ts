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

describe('auditoría 20-dic, segunda tanda', () => {
  it('C6: la retención del reembolso de un fondo se descuenta de la cuota', () => {
    // Fondo comprado por 10.000 € y reembolsado por 15.000 €: 5.000 € de ganancia, 950 € retenidos por la gestora.
    const ledger = computeLedger(ops([
      { date: '2025-01-10', ticker: 'FND', type: 'buy', shares: 100, amountEur: 10_000 },
      { date: '2025-06-01', ticker: 'FND', type: 'sell', shares: 100, amountEur: 15_000, withholdingEs: 950 },
    ]));
    const y = computeTaxYears(ledger, 2025).find((x) => x.year === 2025)!;
    expect(r2(y.taxEstimate)).toBe(950);
    expect(r2(y.salesWithholdingEs)).toBe(950);
    expect(r2(y.withholdingEs)).toBe(950);
    // Antes: «a pagar 950 €». Ya está pagado.
    expect(r2(y.balanceEstimate)).toBe(0);
  });

  it('C12: los saldos pendientes se compensan primero cada uno con lo suyo y después cruzados (Manual de Renta, cap. 12)', () => {
    // 2024: pérdida de 1.000 € y RCM negativo de 1.000 € (comisiones de cobro sin cobro). 2025: 1.000 € de dividendos.
    const ledger = computeLedger(ops([
      { date: '2024-01-10', ticker: 'P', type: 'buy', shares: 10, amountEur: 2000 },
      { date: '2024-03-01', ticker: 'P', type: 'sell', shares: 10, amountEur: 1000 },
      { date: '2024-01-10', ticker: 'R', type: 'buy', shares: 10, amountEur: 100 },
      { date: '2024-05-01', ticker: 'R', type: 'dividend', amountEur: 0, fees: 1000 },
      { date: '2025-05-01', ticker: 'R', type: 'dividend', amountEur: 1000 },
    ]));
    const y = computeTaxYears(ledger, 2025).find((x) => x.year === 2025)!;
    expect(y.taxBase).toBe(0);
    // Antes la pérdida de 2024 se llevaba el 25 % del RCM (250 €) y quedaban 250 € de RCM negativo pendientes.
    // El RCM negativo de 2024 va primero contra el RCM de 2025; la pérdida no encuentra ganancias y sigue pendiente.
    expect(y.carriedUsed).toEqual([{ year: 2024, amount: 1000, kind: 'rcm' }]);
    expect(y.carriedPending).toEqual([{ year: 2024, amount: 1000 }]);
  });

  it('C12: el 25 % cruzado es uno solo con la compensación del propio año', () => {
    // 2025: RCM negativo de 800 € y 4.000 € de ganancias (el ejemplo del Manual). Pendiente de 2024: 1.000 € de RCM negativo.
    const ledger = computeLedger(ops([
      { date: '2024-01-10', ticker: 'R', type: 'buy', shares: 10, amountEur: 100 },
      { date: '2024-05-01', ticker: 'R', type: 'dividend', amountEur: 0, fees: 1000 },
      { date: '2025-05-01', ticker: 'R', type: 'dividend', amountEur: 0, fees: 800 },
      { date: '2025-01-10', ticker: 'G', type: 'buy', shares: 10, amountEur: 1000 },
      { date: '2025-06-01', ticker: 'G', type: 'sell', shares: 10, amountEur: 5000 },
    ]));
    const y = computeTaxYears(ledger, 2025).find((x) => x.year === 2025)!;
    expect(r2(y.crossCompensation)).toBe(800);
    // Del límite de 1.000 € (25 % de 4.000 €) solo quedan 200 € para el RCM negativo de 2024.
    expect(y.carriedUsed).toEqual([{ year: 2024, amount: 200, kind: 'rcm' }]);
    expect(r2(y.gpBase)).toBe(3000);
  });
});
