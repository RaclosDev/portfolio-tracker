import { describe, expect, it } from 'vitest';
import type { Item } from '@/shared';
import { type Cell, overStored, parseTable } from './importTable.ts';

/* Los niveles de compra y de venta al importar sobre lo guardado (435). */
const today = '2026-12-30';
const NEW = 95;
/** Cada celda: qué puede traer, qué queda de ese nivel y si se avisa. */
const TABLE = {
  'sin columna': { cells: [undefined], left: (had?: number) => had, warns: false },
  'en blanco': { cells: [null, '', ' – ', 0], left: () => undefined, warns: false },
  ilegible: { cells: ['#N/A', '#¡REF!', '95 USD', 'aprox. 95', -5], left: (had?: number) => had, warns: true },
  'un precio': { cells: [NEW, '95,00 €'], left: () => NEW, warns: false },
} as const satisfies Record<string, { cells: readonly Cell[]; left: (had?: number) => number | undefined; warns: boolean }>;
type State = keyof typeof TABLE;
const STATES = Object.keys(TABLE) as State[];
const STORED = [undefined, [], [100], [100, 90], [100, 90, 80]];
const SIDES = [
  { name: 'compra', title: 'Compra', levels: 'buyPrices', f: ['orderActive', 'orderPrice', 'orderUntil'], order: ['Orden', 'Precio orden', 'Hasta'] },
  { name: 'venta', title: 'Venta', levels: 'sellPrices', f: ['sellOrderActive', 'sellOrderPrice', 'sellOrderUntil'], order: ['Orden venta', 'Precio orden venta', 'Venta hasta'] },
] as const;
const item = (x: Partial<Item>) => ({ symbol: 'SAN.MC', buyPrices: [], sellPrices: [], orderActive: false, orderPrice: null, orderUntil: null,
  sellOrderActive: false, sellOrderPrice: null, sellOrderUntil: null, investAmount: null, ...x }) as Item;
/** `cells` por título; undefined, esa columna no está. */
const load = (cells: Record<string, Cell>, stored?: Item) => {
  const given = Object.entries({ Ticker: 'SAN.MC', ...cells }).filter(([, v]) => v !== undefined);
  const table = parseTable([given.map(([h]) => h), given.map(([, v]) => v)])!;
  const row = overStored(table.rows[0]!, stored, { today, defaultInvest: 1500, sides: table.sides.get('SAN.MC') });
  return { row, after: { ...item({}), ...stored, ...row }, warnings: table.warnings };
};

describe.each(SIDES)('los niveles de $name', ({ title, levels, f: [active, price, until], order: [placed, at, to] }) => {
  const cases = STATES.flatMap((a) => STATES.flatMap((b) => STATES.map((c) => [a, b, c] as const)));
  it.each(cases)('%s, %s y %s', (...states) => {
    for (const had of STORED) for (let variant = 0; variant < 5; variant++) {
      const cells = states.map((s) => TABLE[s].cells[variant % TABLE[s].cells.length]);
      const { row, after, warnings } = load(Object.fromEntries(cells.map((v, i) => [`${title} ${i + 1}`, v])), had && item({ [levels]: had }));
      // Una celda vacía no quita su nivel si detrás queda otro guardado del que el archivo no dice nada (517).
      const behind = (i: number) => states.some((s, j) => j > i && (s === 'sin columna' || s === 'ilegible') && had?.[j] != null);
      expect(after[levels], JSON.stringify([had, cells])).toEqual(states.map((s, i) => (s === 'en blanco' && behind(i) ? had?.[i] : TABLE[s].left(had?.[i]))).filter((v) => v != null));
      expect(warnings).toHaveLength(states.filter((s) => TABLE[s].warns).length);
      // Lo que el archivo no dice no se manda.
      if (states.every((s) => s === 'sin columna' || s === 'ilegible')) expect(row).not.toHaveProperty(levels);
    }
  });

  it('subir dos veces el mismo archivo deja lo mismo que subirlo una (517)', () => {
    // Precios nuevos en cada celda, los mismos que ya hay y repetidos entre celdas.
    const PRICES = [[95, 85, 75], [100, 90, 80], [90, 80, 70], [95, 95, 95], [80, 100, 90]];
    const had = [undefined, [], [100], [95], [100, 90], [95, 85], [90, 80], [85, 75], [100, 90, 80], [95, 85, 75], [100, 95, 85]];
    const cell = (s: State, p: number, i: number): Cell => ({ 'sin columna': undefined, 'en blanco': [null, '–', 0][i], ilegible: '#N/A', 'un precio': p })[s];
    let tried = 0;
    for (const states of cases) for (const prices of PRICES) for (const stored of had) for (const order of [undefined, '–', 'Sí', 'No']) {
      const cells = { ...Object.fromEntries(states.map((s, i) => [`${title} ${i + 1}`, cell(s, prices[i]!, i)])), [placed]: order };
      const once = load(cells, stored && item({ [levels]: stored })).after;
      expect(load(cells, once).after, JSON.stringify([stored, cells])).toEqual(once);
      // Ningún nivel del que el archivo no dice nada se pierde, y los precios del archivo están todos.
      const after = once[levels];
      stored?.forEach((p, i) => { if (states[i] === 'sin columna' || states[i] === 'ilegible') expect(after).toContain(p); });
      states.forEach((s, i) => { if (s === 'un precio') expect(after).toContain(prices[i]); });
      tried++;
    }
    expect(tried).toBe(64 * 5 * 11 * 4);
  });

  const had = [100, 90, 80];
  const LIVE = [90, '2027-06-01'], EXPIRED = [90, '2026-12-01'];
  //  Lo guardado, lo que trae el archivo → la orden y los niveles que quedan.
  const ORDERS: [string, (number | string)[] | null, Record<string, Cell>, unknown[] | null, number[]][] = [
    ['el nivel de la orden no está en el archivo', LIVE, { [`${title} 1`]: 100, [placed]: 'Sí', [at]: 90, [to]: '01/06/2027' }, LIVE, had],
    ['el nivel de la orden se quita, y la orden se queda', LIVE, { [`${title} 1`]: 100, [`${title} 2`]: null, [`${title} 3`]: 80, [placed]: 'Sí', [at]: 90 }, LIVE, [100, 80]],
    ['el nivel de la orden es ilegible', LIVE, { [`${title} 2`]: '#N/A', [placed]: 'Sí', [at]: 90 }, LIVE, had],
    ['orden nueva sin precio ni columnas de niveles: el primero guardado', null, { [placed]: 'Sí' }, [100, null], had],
    ['orden nueva sin precio, con el primero quitado: el primero que queda', null, { [`${title} 1`]: null, [`${title} 2`]: 90, [`${title} 3`]: 80, [placed]: 'Sí' }, [90, null], [90, 80]],
    ['orden nueva sin precio, con el primero ilegible: el guardado', null, { [`${title} 1`]: '95 USD', [placed]: 'Sí' }, [100, null], had],
    ['caducada, sin columna de fecha: sigue caducada', EXPIRED, { [placed]: 'Sí', [at]: 90 }, EXPIRED, had],
    ['caducada, con la fecha ilegible: sigue caducada', EXPIRED, { [placed]: 'Sí', [at]: 90, [to]: '#N/A' }, EXPIRED, had],
    ['caducada, con la fecha en blanco: sin fecha', EXPIRED, { [placed]: 'Sí', [at]: 90, [to]: null }, [90, null], had],
    ['precio de la orden ilegible: la que había', LIVE, { [placed]: 'Sí', [at]: '#N/A' }, LIVE, had],
    ['con «–» y el precio ilegible: la que había', LIVE, { [placed]: '–', [at]: '95 USD' }, LIVE, had],
  ];
  it.each(ORDERS)('%s', (_, was, cells, result, left) => {
    const { after } = load(cells, item({ [levels]: had, ...(was && { [active]: true, [price]: was[0], [until]: was[1] }) }));
    expect([after[active] ? [after[price], after[until]] : null, after[levels]]).toEqual([result, left]);
  });
});

describe('los demás campos', () => {
  it('un número ilegible se avisa y deja lo que había; una nota que empieza por # es una nota', () => {
    const { row, warnings } = load({ 'Objetivo bróker': '#N/D', 'Importe a invertir': '3.000 al mes', 'Acciones fijadas': 'doce', Hasta: '#¡VALOR!', Notas: '#dividendo' }, item({ brokerTarget: 12 }));
    expect(row).toEqual({ symbol: 'SAN.MC', notes: '#dividendo' });
    expect(warnings).toEqual(['Fila 2: «#N/D» en «Objetivo bróker» no es válido y no se importa.', 'Fila 2: «3.000 al mes» en «Importe a invertir» no es válido y no se importa.',
      'Fila 2: «doce» en «Acciones fijadas» no es válido y no se importa.', 'Fila 2: la fecha «#¡VALOR!» no es válida y no se importa.']);
  });
  it('sin la columna «Importe fijado», el importe por defecto del título no se fija, y el que es otro sí (437)', () => {
    const invest = (title: string, value: Cell) => parseTable([['Ticker', title], ['SAN.MC', value]])!.rows[0]!.investAmount;
    const own = 'Importe a invertir (por defecto 1500)';
    expect([invest(own, 1500), invest(own, '1.500,00 €'), invest(own, 3000), invest('Invertir', 1500)]).toEqual([undefined, undefined, 3000, 1500]);
  });
});
