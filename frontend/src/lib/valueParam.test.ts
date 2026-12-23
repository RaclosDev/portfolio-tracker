import { expect, it } from 'vitest';
import { keptSearch, valueParam } from './valueParam.ts';

it('lee el símbolo del aviso y descarta lo que no lo es', () => {
  for (const s of ['IBE.MC', 'BRK-B', '^IBEX', 'EURUSD=X', 'VUSA.L']) expect(valueParam(`?valor=${encodeURIComponent(s)}`)).toBe(s);
  for (const s of ['', '?valor=', '?valor=%3Cscript%3E', '?valor=../api', `?valor=${'A'.repeat(33)}`, '?otro=IBE.MC']) expect(valueParam(s)).toBeNull();
});

it('al pasar por la entrada solo se conservan el atajo y el valor', () => {
  expect(keptSearch('?valor=IBE.MC&utm=x')).toBe('?valor=IBE.MC');
  expect(keptSearch('?atajo=operacion')).toBe('?atajo=operacion');
  expect(keptSearch('?utm=x')).toBe('');
});
