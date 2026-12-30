import { describe, expect, it } from 'vitest';
import type { Item } from '@/shared';
import { type Cell, overStored, parseTable } from './importTable.ts';

/* Todas las combinaciones de una orden en el Excel: lo que dice «Orden», su precio, su fecha y lo que ya había. */
const today = '2026-12-30';
const F = '2027-03-01';
type State = [price: number | null, until: string | null] | null;
/** Lo guardado antes de importar. «Restos»: quitada por Excel en una versión anterior, que dejaba su precio y su fecha. */
const STORED = {
  'sin orden': { active: false, price: null, until: null },
  viva: { active: true, price: 9, until: '2027-06-01' },
  caducada: { active: true, price: 9, until: '2026-12-01' },
  restos: { active: false, price: 9, until: '2026-12-01' },
};
const LIVE: State = [9, '2027-06-01'], EXPIRED: State = [9, '2026-12-01'];
/** Mismo resultado para las cuatro. */
const all = (s: State): State[] => [s, s, s, s];
const NEW_DATE: State[] = [[10, F], [9, F], [9, F], [10, F]];
//  Orden, precio, fecha → cómo queda si no había orden, si estaba viva, si estaba caducada y si quedaban restos.
const TABLE: [string | null, number | null, string | null, State[]][] = [
  ['Sí', null, null, [[10, null], LIVE, EXPIRED, [10, null]]],
  ['Sí', 12, null, all([12, null])],
  ['Sí', 9, null, [[9, null], LIVE, [9, null], [9, null]]],
  ['Sí', null, F, NEW_DATE],
  ['Sí', 12, F, all([12, F])],
  ...([[null, null], [12, null], [null, F], [12, F]] as const).map(([p, d]): [string, number | null, string | null, State[]] => ['No', p, d, all(null)]),
  ['–', null, null, all(null)],
  ['–', 12, null, all([12, null])],
  ['–', 9, null, [[9, null], LIVE, [9, null], [9, null]]],
  ['–', null, F, NEW_DATE],
  ['–', 12, F, all([12, F])],
  [null, null, null, [null, LIVE, EXPIRED, null]],
  [null, 12, null, all([12, null])],
  [null, 9, null, [[9, null], LIVE, [9, null], [9, null]]],
  [null, null, F, NEW_DATE],
  [null, 12, F, all([12, F])],
];
const SIDES = [
  { name: 'compra', header: ['Compra 1', 'Orden', 'Precio orden', 'Hasta'], f: ['orderActive', 'orderPrice', 'orderUntil', 'buyPrices'] },
  { name: 'venta', header: ['Venta 1', 'Orden venta', 'Precio orden venta', 'Venta hasta'], f: ['sellOrderActive', 'sellOrderPrice', 'sellOrderUntil', 'sellPrices'] },
] as const;

describe.each(SIDES)('la orden de $name al importar (394)', ({ header, f: [active, price, until, levels] }) => {
  const cases = TABLE.flatMap(([says, p, d, results]) => Object.keys(STORED).map((had, i) => ({ says, p, d, had: had as keyof typeof STORED, result: results[i]! })));
  it.each(cases)('«$says», precio $p, fecha $d, $had', ({ says, p, d, had, result }) => {
    const was = STORED[had];
    const stored = { symbol: 'SAN.MC', buyPrices: [], sellPrices: [], orderActive: false, orderPrice: null, orderUntil: null, sellOrderActive: false, sellOrderPrice: null, sellOrderUntil: null,
      investAmount: null, [active]: was.active, [price]: was.price, [until]: was.until, [levels]: [10] } as unknown as Item;
    const cells: Cell[] = ['SAN.MC', 10, says, p, d && new Date(`${d}T00:00:00Z`)];
    const row = overStored(parseTable([['Ticker', ...header], cells])!.rows[0]!, stored, { today, defaultInvest: 1500 });
    const after = { ...stored, ...row };
    expect(after[active] ? [after[price], after[until]] : null).toEqual(result);
    // Quitada, no deja nada que pueda volver. Si la fila no dice nada, no se toca.
    if (!result && says != null) expect([after[price], after[until]]).toEqual([null, null]);
  });
  const fields = (cells: Cell[]) => {
    const { rows, warnings } = parseTable([['Ticker', ...header], ['SAN.MC', 10, ...cells]])!;
    return { says: rows[0]![active], price: rows[0]![price], warnings };
  };
  it.each([
    [true, ['VERDADERO', 'Verdadero', 'TRUE', true, 'Sí', 'si', 'S', 'Yes', 'Y', 'x', 1, '1', 'On', 'Activa', '✓', '✔️', '✅']],
    [false, ['FALSO', 'falso', 'FALSE', false, 'No', 'N', 0, '0', 'Off', 'Inactiva', 'Cancelada', 'Sin orden', '❌', '☐']],
  ] as [boolean, Cell[]][])('se entiende como %s en Excel español e inglés (512)', (result, cells) => {
    for (const cell of cells) {
      expect(fields([cell]), String(cell)).toEqual({ says: result, price: undefined, warnings: [] });
      const { says, price: at, warnings } = fields([cell, 12]);
      expect([says, at, warnings.length], String(cell)).toEqual(result ? [true, 12, 0] : [false, undefined, 1]);
    }
  });
  it('lo que no se entiende no quita la orden guardada, y se dice (512)', () => {
    for (const cell of ['Pendiente', 'Ejecutada', '?', 'n/a', 'Limitada']) {
      expect(fields([cell]), cell).toEqual({ says: undefined, price: undefined, warnings: [`Fila 2: «${cell}» en «${header[1]}» no es válido y no se importa.`] });
      expect(fields([cell, 12]), cell).toEqual({ says: undefined, price: undefined, warnings: [`Fila 2: «${header[1]}» dice «${cell}»: su precio y su fecha no se importan.`] });
    }
    expect(fields(['#N/A'])).toEqual({ says: undefined, price: undefined, warnings: [`Fila 2: «#N/A» en «${header[1]}» no es válido y no se importa.`] });
  });
  it('en un valor que no está en la lista, como si no hubiera orden', () => {
    for (const [says, p, d, [result]] of TABLE) {
      const row = overStored(parseTable([['Ticker', ...header], ['SAN.MC', 10, says, p, d]])!.rows[0]!, undefined, { today, defaultInvest: 1500 });
      expect(row[active] ? [row[price], row[until]] : null, `${says} ${p} ${d}`).toEqual(result);
    }
  });
});

describe('el importe a invertir', () => {
  const read = (title: string, cells: [Cell, Cell][], base = 'EUR') => parseTable([['Ticker', title, 'Importe fijado'], ...cells.map((c, i) => [`V${i}`, ...c])], { base })!;
  const own = 'Importe a invertir (por defecto 1500)';
  it('sin saber el de por defecto, cuenta el que no coincide con lo guardado (395)', () => {
    const invest = (cells: [Cell, Cell][], investAmount: number | null = null, inList = true) => {
      const t = read('Invertir', cells);
      return t.rows.map((r) => overStored(r, inList ? { investAmount } as Item : undefined, { today, defaultInvest: 1500, unsure: t.unsureInvest.get(r.symbol) }).investAmount);
    };
    expect(invest([[2200, 'No']])).toEqual([2200]);
    expect(invest([[1500, 'No']])).toEqual([undefined]);
    expect(invest([[2200, 'No']], 2200)).toEqual([undefined]);
    expect(invest([[2200, 'No']], null, false)).toEqual([2200]);
    // El que se repite sin fijar es el de por defecto de cuando se exportó, aunque ahora sea otro.
    expect(invest([[1000, 'No'], [1000, 'No'], [2200, 'No'], [900, 'Sí']])).toEqual([undefined, undefined, 2200, 900]);
  });
  it.each(['EUR', 'USD', 'GBP', 'CHF'])('se lee con la divisa escrita si es la base (%s) y, si es otra, se dice (396)', (base) => {
    const symbol = { EUR: '€', USD: '$', GBP: '£', CHF: 'CHF' }[base]!;
    const t = read(own, [[`3.000,50 ${base}`, 'Sí'], [`${symbol} 2.200,00`, 'No'], [`1.500,00 ${base}`, 'No']], base);
    expect([t.rows.map((r) => r.investAmount), t.warnings]).toEqual([[3000.5, 2200, undefined], []]);
    const other = base === 'EUR' ? 'USD' : 'EUR';
    const bad = read(own, [[`3.000,50 ${other}`, 'Sí'], [`1.500,00 ${other}`, 'No'], [1500, `700 ${other}`]], base);
    expect(bad.rows.map((r) => r.investAmount)).toEqual([undefined, undefined, undefined]);
    expect(bad.warnings).toEqual([`Fila 2: «3.000,50 ${other}» no está en ${base} y no se importa.`, `Fila 4: «700 ${other}» no está en ${base} y no se importa.`]);
  });
});
