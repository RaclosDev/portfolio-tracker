import { amountBoxes, dateOrder, detectImportColumns, withCurrencyColumn, withTypeColumn, writtenAmountCurrency, type ImportOptions } from '@/shared';
import type { ReadSheet } from '../../lib/excel.ts';

/** Lo que un archivo sin formato conocido dice de sus columnas, divisas y fechas. */
export function interpret(sheet: ReadSheet, index: number, body: ReadSheet['data'], detected: { options: ImportOptions; restored: boolean }) {
  const header = sheet.data[index] ?? [];
  // Unas Notas que en otro archivo hicieron de tipo se vuelven a mirar: en este pueden ser notas.
  const { type, ...others } = detected.options.columns, notes = detectImportColumns(header).notes;
  if (detected.restored && type != null && type === notes && !Object.keys(detected.options.typeMap).length) detected.options.columns = { ...others, notes };
  // También en un formato recordado: pudo guardarse sin la columna de tipo.
  if (!detected.restored || detected.options.columns.type == null) detected.options.columns = withTypeColumn(body, detected.options.columns);
  detected.options.columns = withCurrencyColumn(header, body, detected.options.columns);
  // Recordadas, las casillas ceden solo ante la cuenta de estas filas, y no ante el título.
  Object.assign(detected.options, amountBoxes(detected.restored ? [] : header, body, detected.options));
  detected.options.amountCurrency ??= writtenAmountCurrency(header, body, detected.options);
  const dates = detected.options.columns.date;
  if (dates == null) return;
  // Con un título que no dice nada, solo el orden que prueban las propias fechas.
  const values = body.map((r) => r[dates]), proven = dateOrder(values, 'date');
  if (proven !== 'auto') detected.options.dateFormat = proven;
  else if (detected.options.dateFormat === 'auto') detected.options.dateFormat = dateOrder(values, header[dates]);
}
