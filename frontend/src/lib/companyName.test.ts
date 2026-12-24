import { describe, expect, it } from 'vitest';
import { shortCompany } from './companyName.ts';

describe('shortCompany', () => {
  it.each([
    ['International Business Machines Corporation', 'International Business Machines'],
    ['Uber Technologies, Inc.', 'Uber Technologies'],
    ['MERLIN Properties SOCIMI, S.A.', 'MERLIN Properties'],
    ['Colonial SFL, Socimi S. A.', 'Colonial SFL'],
    ['BE Semiconductor Industries N.V.', 'BE Semiconductor Industries'],
    ['Enel S.p.A.', 'Enel'],
    ['SAP SE', 'SAP'],
  ])('%s', (full, short) => expect(shortCompany(full)).toBe(short));

  it('sin nombre no falla', () => { expect(shortCompany(null)).toBe(''); });

  it('no toca lo que no es una forma jurídica', () => {
    for (const n of ['Visa', 'AB InBev', 'iShares Core MSCI World UCITS ETF USD (Acc)', 'Coca-Cola', 'SE']) expect(shortCompany(n)).toBe(n);
  });
});
