import type { Instrument, InstrumentKind, InstrumentPatch } from '@/shared';

/** Los campos de «Datos», en su orden: nombre, símbolo, sector, divisa, notas y tipo. */
export const storedFields = (inst: Instrument | undefined): string[] =>
  [inst?.name ?? '', inst?.symbol ?? '', inst?.sector ?? '', inst?.currency ?? 'EUR', inst?.notes ?? '', inst?.kind ?? ''];

export function instrumentData([name, symbol, sector, currency, notes, kind]: readonly string[]) {
  const text = (v: string | undefined) => v?.trim() || null;
  return {
    name: text(name), symbol: text(symbol), sector: text(sector), currency: currency?.trim().toUpperCase() || 'EUR', notes: text(notes),
    kind: (kind || null) as InstrumentKind | null,
  } satisfies InstrumentPatch;
}

/**
 * La cuenta ha pasado de `was` a `now` con el formulario abierto: cada campo cambiado allí se pone al día, salvo el que se
 * está escribiendo (distinto de `saved`, lo que había sin tocar nada).
 */
export function rebaseFields(form: readonly string[], saved: readonly string[], was: readonly string[], now: readonly string[]) {
  const moved = (i: number) => now[i] !== was[i];
  return {
    form: form.map((v, i) => (moved(i) && v === saved[i] ? now[i]! : v)),
    saved: saved.map((v, i) => (moved(i) ? now[i]! : v)),
  };
}
