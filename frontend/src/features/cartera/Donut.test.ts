import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import { Donut, type Slice } from './Donut.tsx';

const names = (slices: Slice[]) => [...renderToStaticMarkup(createElement(Donut, { title: 'Reparto', slices })).matchAll(/donut__label" title="([^"]*)">([^<]*)</g)].map((m) => [m[1], m[2]]);

it('un bróker llamado «Otros» sale con su nombre, sin confundirse con el grupo de los pequeños', () => {
  expect(names([{ label: 'Otros', value: 50 }, { label: 'ING', value: 30 }])).toEqual([['Otros', 'Otros'], ['ING', 'ING']]);
  const many = [{ label: 'Otros', value: 500 }, ...Array.from({ length: 11 }, (_, i) => ({ label: `B${i}`, value: 100 - i }))];
  const shown = names(many);
  expect(shown).toHaveLength(10);
  expect(shown[0]).toEqual(['Otros', 'Otros']);
  expect(shown[9]).toEqual(['Otros 3', 'Otros 3']);
});
