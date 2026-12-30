import type { Instrument } from '@/shared';
import { expect, it } from 'vitest';
import { changes } from '../../lib/changes.ts';
import { instrumentData, rebaseFields, storedFields } from './instrumentFields.ts';

const inst = (x: Partial<Instrument> = {}): Instrument =>
  ({ ticker: 'ITX', symbol: 'ITX.MC', name: 'Inditex', sector: 'Moda', currency: 'EUR', isin: null, notes: 'vieja', kind: null, ...x }) as Instrument;

it('lo cambiado en otro dispositivo se ve, salvo en el campo que se está escribiendo, y solo se manda lo escrito', () => {
  const was = storedFields(inst());
  const form = was.with(0, 'Inditex SA').with(4, 'mía');
  const now = storedFields(inst({ sector: 'Consumo', notes: 'suya', kind: 'EQUITY' as Instrument['kind'] }));
  const next = rebaseFields(form, was, was, now);
  expect(next).toEqual({ form: ['Inditex SA', 'ITX.MC', 'Consumo', 'EUR', 'mía', 'EQUITY'], saved: now });
  expect(changes(instrumentData(now), instrumentData(next.form))).toEqual({ name: 'Inditex SA', notes: 'mía' });
  // Sin haberlo visto todavía, tampoco se manda lo que no se ha tocado.
  expect(changes(instrumentData(was), instrumentData(form))).toEqual({ name: 'Inditex SA', notes: 'mía' });
});

it('el nombre que rellena la cotización sigue puesto mientras la cuenta no tenga otro', () => {
  const was = storedFields(inst({ name: null }));
  const filled = was.with(0, 'De la cotización');
  expect(rebaseFields(filled, filled, was, storedFields(inst({ name: null, notes: 'suya' }))).form.slice(0, 5)).toEqual(['De la cotización', 'ITX.MC', 'Moda', 'EUR', 'suya']);
  expect(rebaseFields(filled, filled, was, storedFields(inst({ name: 'Puesto fuera' }))).form[0]).toBe('Puesto fuera');
});
