import { describe, expect, it } from 'vitest';
import { detectImportColumns, importOptionsSchema, type ImportOptions } from '@/shared';
import { interpret } from './importSetup.ts';

const HEAD = ['Fecha', 'Valor', 'Tipo', 'Títulos', 'Precio', 'Comisión', 'Importe'];
const read = (rows: string[], saved?: Partial<ImportOptions>, head = HEAD) => {
  const body = rows.map((r) => r.split(';')), options = importOptionsSchema.parse({ columns: detectImportColumns(head), amountCurrency: 'EUR', ...saved });
  interpret({ name: '', data: [head, ...body] }, 0, body, { options, restored: !!saved });
  return options;
};
const DIVIDEND = ['02/05/2025;IBE;Dividendo;50;0,20;0,00;10,00'], APART = ['14/07/2025;IBE;Compra;30;12,60;8,00;378,00', '14/08/2025;IBE;Venta;10;13,00;8,00;130,00'], WITHIN = ['14/07/2025;IBE;Compra;30;12,60;8,00;386,00'];

describe('lo recordado de un formato no salta lo que demuestra el archivo (473)', () => {
  it('las comisiones, dentro o aparte, las dice la cuenta de sus filas', () => {
    const first = read(DIVIDEND);
    expect(first.amountIncludesFees).toBe(true);
    expect(read(APART, first).amountIncludesFees).toBe(false);
    expect(read(WITHIN, { amountIncludesFees: false }).amountIncludesFees).toBe(true);
    // Sin nada que lo demuestre, lo recordado; tampoco lo cambia el título.
    expect(read(DIVIDEND, { amountIncludesFees: false }).amountIncludesFees).toBe(false);
    expect(read(DIVIDEND, { columns: { ...detectImportColumns(HEAD), amount: 6 }, incomeIsNet: false }, HEAD.with(6, 'Importe neto')).incomeIsNet).toBe(false);
  });
  it('el orden de las fechas, también', () => {
    expect(read(['03/25/2025;IBE;Compra;1;1;0;1'], { dateFormat: 'dmy' }).dateFormat).toBe('mdy');
    expect(read(['25/03/2025;IBE;Compra;1;1;0;1'], { dateFormat: 'mdy' }).dateFormat).toBe('dmy');
    expect(read(['03/04/2025;IBE;Compra;1;1;0;1'], { dateFormat: 'mdy' }).dateFormat).toBe('mdy');
    expect(read(['03/04/2025;IBE;Compra;1;1;0;1']).dateFormat).toBe('dmy');
  });
});
