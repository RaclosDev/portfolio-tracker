import { describe, expect, it } from 'vitest';
import { fromGoogle } from './googleTicker.ts';
import { type Cell, decodeCsv, parseCsv, parseTable, symbolCandidates, tickersWithMarket, toIsoDate } from './importTable.ts';

describe('parseTable', () => {
  it('entiende el Excel original («Vigilar nuevas»)', () => {
    const header = ['Acción', 'Ticker', 'Variación dia', 'P Actual', 'P Com 1', 'Diferencia', 'P Com 2', 'Diferencia', null, 'P.O. R4', null, 'Invertir €', 'acc calc', 'Acc compr', 'Neto', 'Dif. en €', 'Hasta', 'Notas'];
    const t = parseTable([
      ['Vigilar nuevas'],
      header,
      ['#VALUE!', 'ALM', -0.0017, 11.22, 8.5, -0.24, 7.6, -0.32, null, 14, 0.24, 2500, 294.1, null, 0, 0, null, null],
      ['#VALUE!', 'COL', 0.006, 5.27, 4.64, -0.11, null, null, null, 8.3, 0.57, 2500, 538.8, 540, 2505.6, 340.2, new Date(Date.UTC(2026, 11, 31)), 'revisar'],
      [null, null, null],
      ['#VALUE!', 'ALM', 1, 2, 3],
    ])!;
    expect(t.headerRow).toBe(1);
    expect(t.skipped).toBe(1);
    expect(t.rows).toEqual([
      { symbol: 'ALM', buyPrices: [8.5, 7.6], brokerTarget: 14, brokerName: 'Renta 4', investAmount: 2500 },
      {
        symbol: 'COL',
        buyPrices: [4.64],
        brokerTarget: 8.3,
        brokerName: 'Renta 4',
        investAmount: 2500,
        sharesOverride: 540,
        orderActive: true,
        orderUntil: '2026-12-31',
        notes: 'revisar',
      },
    ]);
  });

  it('la columna «Orden» con la celda vacía no quita la orden que ya tenga el valor', () => {
    const t = parseTable([['Ticker', 'Orden', 'Orden venta'], ['SAN.MC', '', ''], ['BBVA.MC', 'No', 'Sí']])!;
    expect(t.rows[0]).toEqual({ symbol: 'SAN.MC' });
    expect(t.rows[1]).toEqual({ symbol: 'BBVA.MC', orderActive: false, sellOrderActive: true });
  });

  it('«Importe a invertir» se fija si lo estaba o si se ha cambiado, y nunca por ser el de Ajustes', () => {
    const read = (title: string, ...cells: Cell[]) =>
      parseTable([['Ticker', title, 'Importe fijado'], ['SAN.MC', ...cells]])!.rows[0]!.investAmount;
    const own = 'Importe a invertir (por defecto 1500,5)';
    const cases: [string, Cell[], number | undefined][] = [
      ['sin fijar', [1500.5, 'No'], undefined],
      ['sin fijar, en un CSV', ['1.500,50 €', 'No'], undefined],
      ['sin fijar y cambiado', [5000, 'No'], 5000],
      ['fijado', [700, 'Sí'], 700],
      ['fijado y cambiado', [900, 'Sí'], 900],
      ['fijado en el mismo que el de Ajustes', [1500.5, 'Sí'], 1500.5],
      ['marcado como fijado a mano', [1500.5, 'sí'], 1500.5],
      ['fila nueva sin decir si está fijado', [2500, null], 2500],
      ['fila nueva con el de Ajustes', [1500.5, null], undefined],
      ['fila nueva sin importe', [null, null], undefined],
      ['el importe escrito en «Importe fijado»', [1500.5, 700], 700],
      ['importe borrado', [null, 'Sí'], undefined],
    ];
    for (const [name, cells, expected] of cases) expect(read(own, ...cells), name).toBe(expected);
    // Los exportados antes: la cifra fijada en su columna, o sin esa columna.
    expect(read('Importe a invertir', 1500, 700)).toBe(700);
    expect(read('Importe a invertir', 1500, null)).toBeUndefined();
    expect(parseTable([['Ticker', 'Importe a invertir'], ['SAN.MC', 700]])!.rows[0]!.investAmount).toBe(700);
  });

  it('un precio o una fecha junto a «–» es una orden nueva; junto a «No», se ha quitado y se avisa', () => {
    const day = new Date(Date.UTC(2027, 0, 15));
    const t = parseTable([
      ['Ticker', 'Orden', 'Precio orden', 'Hasta', 'Orden venta', 'Precio orden venta', 'Venta hasta'],
      ['A', '–', 9.5, day, '–', null, null],
      ['B', '–', null, null, '–', 12, null],
      ['C', 'No', 9.5, day, 'No', 12, null],
      ['D', 'No', null, null, 'Sí', 12, day],
    ])!;
    expect(t.rows).toEqual([
      { symbol: 'A', orderActive: true, orderPrice: 9.5, orderUntil: '2027-01-15', sellOrderActive: false },
      { symbol: 'B', orderActive: false, sellOrderActive: true, sellOrderPrice: 12 },
      { symbol: 'C', orderActive: false, sellOrderActive: false },
      { symbol: 'D', orderActive: false, sellOrderActive: true, sellOrderPrice: 12, sellOrderUntil: '2027-01-15' },
    ]);
    expect(t.warnings).toEqual(['Orden', 'Orden venta'].map((c) => `Fila 4: «${c}» dice «No»: su precio y su fecha no se importan.`));
  });

  it('entiende lo que exporta la app y no toca lo que viene vacío', () => {
    const t = parseTable([
      ['Nombre', 'Ticker', 'Compra 1', 'Dist. 1', 'Objetivo bróker', 'Bróker', 'Orden', 'Precio orden', 'Hasta'],
      ['Fluidra', 'fdr.mc', '17,01', '-12 %', '', '', 'No', '', ''],
      ['Viscofan', 'VIS.MC', 46.1, null, 72.7, 'Renta 4', 'Sí', 46, '15/01/27'],
    ])!;
    expect(t.rows[0]).toEqual({ symbol: 'FDR.MC', name: 'Fluidra', buyPrices: [17.01], orderActive: false });
    expect(t.rows[1]).toMatchObject({ orderActive: true, orderPrice: 46, orderUntil: '2027-01-15', brokerName: 'Renta 4' });
  });

  it('lee los precios de venta y la orden de venta que exporta la app', () => {
    const t = parseTable([
      ['Ticker', 'Compra 1', 'Hasta', 'Venta 1', 'Dist. V1', 'Venta 2', 'Orden venta', 'Precio orden venta', 'Venta hasta'],
      ['SAN.MC', 5, null, 7.5, 0.1, 8, 'Sí', 7.6, new Date(Date.UTC(2027, 0, 15))],
      ['IBE.MC', null, null, 15, 0.05, null, 'No', null, null],
    ])!;
    expect(t.rows).toEqual([
      { symbol: 'SAN.MC', buyPrices: [5], sellPrices: [7.5, 8], sellOrderActive: true, sellOrderPrice: 7.6, sellOrderUntil: '2027-01-15' },
      { symbol: 'IBE.MC', sellPrices: [15], sellOrderActive: false },
    ]);
  });

  it('sin columna de ticker no hay tabla', () => {
    expect(parseTable([['Nombre', 'Precio'], ['A', 1]])).toBeNull();
  });
});

describe('parseCsv y fechas', () => {
  it('respeta sep=, los preámbulos y los separadores dentro de títulos entrecomillados', () => {
    expect(parseCsv('sep=;\r\nFecha;Importe\n2026-01-01;12,30')).toEqual([['Fecha', 'Importe'], ['2026-01-01', '12,30']]);
    expect(parseCsv('Extracto\nFecha,Ticker\n2026-01-01,AAA')).toEqual([['Extracto'], ['Fecha', 'Ticker'], ['2026-01-01', 'AAA']]);
    expect(parseCsv('"Nombre, ticker, ISIN";Cantidad\n"Valor, S.A.";1')).toEqual([['Nombre, ticker, ISIN', 'Cantidad'], ['Valor, S.A.', '1']]);
    expect(() => parseCsv('Ticker,Notas\nAAA,"incompleto')).toThrow('sin cerrar');
  });
  it('lee CSV con punto y coma, comillas y saltos de línea', () => {
    expect(parseCsv('﻿Ticker;Notas\r\nITX.MC;"hola; ""amigo"""\nSAN.MC;\n')).toEqual([
      ['Ticker', 'Notas'],
      ['ITX.MC', 'hola; "amigo"'],
      ['SAN.MC', ''],
    ]);
  });

  it('convierte fechas de Excel', () => {
    expect(toIsoDate(46387)).toBe('2026-12-31');
    expect(toIsoDate('2026-1-5')).toBe('2026-01-05');
    expect(toIsoDate('5/1/2026')).toBe('2026-01-05');
    expect(toIsoDate('mañana')).toBeNull();
  });
});

describe('symbolCandidates', () => {
  it('traduce los tickers del Excel a los de Yahoo', () => {
    expect(symbolCandidates('4COP XETRA', '.MC')).toEqual(['4COP.DE']);
    expect(symbolCandidates('GRF.P', '.MC')).toEqual(['GRF-P.MC', 'GRF-P', 'GRF.P']);
    expect(symbolCandidates('ALM', '.MC')).toEqual(['ALM.MC', 'ALM']);
    expect(symbolCandidates('BP.L', '.MC')).toEqual(['BP.L']);
    expect(symbolCandidates('0P0001OJNQ.F', '.MC')).toEqual(['0P0001OJNQ.F']);
    expect(symbolCandidates('0P0001OJNQ', '.MC')).toEqual(['0P0001OJNQ']);
    expect(symbolCandidates('IE00B3VXGD32', '.MC')).toEqual(['IE00B3VXGD32']);
    expect(symbolCandidates('MCD', '')).toEqual(['MCD']);
  });
  it('lee los de Google Finance, y deja los propios y los de un prefijo desconocido como estaban (516)', () => {
    const read = (s: string) => symbolCandidates(s, '.MC');
    for (const [google, yahoo] of [['BME:SAN', 'SAN.MC'], ['NASDAQ:AAPL', 'AAPL'], ['nyse: brk.b', 'BRK-B'], ['EPA:MC', 'MC.PA'], ['AMS:ASML', 'ASML.AS'], ['ETR:SAP', 'SAP.DE'], ['LON:RR.', 'RR.L'],
      ['LON:BT.A', 'BT-A.L'], ['STO:VOLV-B', 'VOLV-B.ST'], ['HKG:0700', '0700.HK'], ['TSE:BBD.B', 'BBD-B.TO'], ['TYO:7203', '7203.T'], ['SAN BME', 'SAN.MC'], ['SAP ETR', 'SAP.DE'], ['KO NYSE', 'KO']] as const) {
      expect(read(google), google).toEqual([yahoo]);
    }
    for (const own of ['FT:SEC0:GER:EUR', 'FT:IE00B4L5Y983:EUR', 'XETRA:IE00B4L5Y983', 'TRADEGATE:IE00B4L5Y983', 'FRANKFURT:IE00B4L5Y983', 'GETTEX:IE00B4L5Y983', 'LSX:IE00B4L5Y983', 'STUTTGART:IE00B4L5Y983',
      'BORSA:XS0123456789', 'INDEXBME:IB', 'CURRENCY:EURUSD', 'OTRA:SAN', 'BME:', ':SAN']) {
      expect(fromGoogle(own), own).toBe(own);
      expect(read(own), own).toContain(own);
    }
  });
});

describe('importar números y codificación', () => {
  it('«1.500» de un CSV entra como 1500, no como 1,5', () => {
    const t = parseTable(parseCsv('Ticker;Importe a invertir;Compra 1\nAAA;1.500;12,5\nBBB;2.500,50;0.500'))!;
    expect(t.rows.map((r) => [r.investAmount, r.buyPrices])).toEqual([
      [1500, [12.5]],
      [2500.5, [0.5]],
    ]);
  });

  it('un CSV en Windows-1252 conserva los acentos y reconoce las columnas', () => {
    // «Acción» con la «ó» como el byte 0xF3 de Windows-1252, que no es UTF-8 válido.
    const bytes = Uint8Array.from('Acción;Ticker;Importe a invertir\nIberdrola;IBE.MC;1.500'.split('').map((c) => c.charCodeAt(0)));
    const text = decodeCsv(bytes);
    expect(text).toContain('Acción');
    const t = parseTable(parseCsv(text))!;
    expect(t.columns.name).toBe(0);
    expect(t.rows[0]).toMatchObject({ symbol: 'IBE.MC', name: 'Iberdrola', investAmount: 1500 });
  });

  it('un CSV en UTF-8 no se toca', () => {
    expect(decodeCsv(new TextEncoder().encode('Cotización;€'))).toBe('Cotización;€');
  });
});

describe('P2-8: números y fechas con dos lecturas', () => {
  const read = (lines: string[], choice?: Parameters<typeof parseTable>[1]) => parseTable(parseCsv(lines.join('\n')), choice)!;

  it('el separador lo deciden los valores claros de la columna: con «4.12», «3.985» es 3,985', () => {
    const t = read(['Ticker;Compra 1', 'AAA;3.985', 'BBB;4.12']);
    expect(t.rows.map((r) => r.buyPrices)).toEqual([[3.985], [4.12]]);
    expect(t.doubts.decimal).toBeNull();
    expect(read(['Ticker;Compra 1', 'AAA;3,985', 'BBB;4,12']).rows[0]!.buyPrices).toEqual([3.985]);
  });

  it('cada columna decide la suya, y la que no dice nada sigue al resto del fichero', () => {
    const t = read(['Ticker;Compra 1;Importe a invertir', 'AAA;12,5;1.500', 'BBB;7,25;2.500']);
    expect(t.rows.map((r) => r.investAmount)).toEqual([1500, 2500]);
    expect(t.doubts.decimal).toBeNull();
    // Con las dos columnas en estilos distintos y claros, cada una por su lado.
    const mixed = read(['Ticker;Compra 1;Importe a invertir', 'AAA;3.985;1.500,50', 'BBB;4.12;2.500']);
    expect(mixed.rows.map((r) => [r.buyPrices, r.investAmount])).toEqual([[[3.985], 1500.5], [[4.12], 2500]]);
  });

  it('si nada lo aclara, avisa con un ejemplo y vale lo que se elija', () => {
    const lines = ['Ticker;Compra 1', 'AAA;3.985', 'BBB;12'];
    expect(read(lines).doubts.decimal).toBe('3.985');
    expect(read(lines, { decimal: 'dot' })).toMatchObject({ doubts: { decimal: null }, rows: [{ buyPrices: [3.985] }, { buyPrices: [12] }] });
    expect(read(lines, { decimal: 'comma' }).rows[0]!.buyPrices).toEqual([3985]);
  });

  it('los miles van en grupos de tres: «1.234.56» no es un número', () => {
    expect(read(['Ticker;Compra 1;Compra 2', 'AAA;1.234.56;1.234.567']).rows[0]!.buyPrices).toEqual([1234567]);
  });

  it('una fecha imposible no se importa y se avisa; «12/31/2026» es el 31 de diciembre', () => {
    const t = read(['Ticker;Orden;Hasta', 'AAA;Sí;12/31/2026', 'BBB;Sí;31/02/2027', 'CCC;Sí;01/02/2027']);
    expect(t.rows.map((r) => r.orderUntil)).toEqual(['2026-12-31', undefined, expect.anything()]);
    expect(t.warnings).toEqual(['Fila 3: la fecha «31/02/2027» no es válida y no se importa.']);
    expect(toIsoDate('2026-02-31')).toBeNull();
    expect(toIsoDate('31/31/2026')).toBeNull();
  });

  it('el orden de día y mes también lo decide la columna, o se pregunta', () => {
    expect(read(['Ticker;Hasta', 'AAA;03/04/2027', 'BBB;12/31/2026']).rows[0]!.orderUntil).toBe('2027-03-04');
    expect(read(['Ticker;Hasta', 'AAA;03/04/2027', 'BBB;31/12/2026']).rows[0]!.orderUntil).toBe('2027-04-03');
    const lines = ['Ticker;Hasta', 'AAA;03/04/2027'];
    expect(read(lines).doubts.dates).toBe('03/04/2027');
    expect(read(lines, { dates: 'mdy' })).toMatchObject({ doubts: { dates: null }, rows: [{ orderUntil: '2027-03-04' }] });
  });
});

describe('separador de un CSV con líneas sueltas delante', () => {
  it('una primera línea con comas no rompe un fichero con «;», ni los decimales con coma', () => {
    const rows = parseCsv('Titular: ANA, Cuenta 1234\nFecha;Ticker;Cantidad;Precio\n14/03/2025;SAN;43,12;11,5');
    expect(rows[1]).toEqual(['Fecha', 'Ticker', 'Cantidad', 'Precio']);
    expect(rows[2]).toEqual(['14/03/2025', 'SAN', '43,12', '11,5']);
    expect(parseCsv('Ticker;Compra 1\nSAN;5,1\nITX;6,2')[1]).toEqual(['SAN', '5,1']);
  });
  it('y al revés, un preámbulo con «;» no rompe uno con comas', () => {
    expect(parseCsv('Cuenta; 1234\nFecha,Ticker,Precio\n14/03/2025,SAN,"5,1"')[2]).toEqual(['14/03/2025', 'SAN', '5,1']);
    expect(parseCsv('Fecha\tTicker\n14/03/2025\tSAN')[1]).toEqual(['14/03/2025', 'SAN']);
  });
});

describe('tickers que ya van como en Yahoo', () => {
  it('lo dicen las columnas «Bolsa» y «Divisa» del Excel de la app', () => {
    expect(tickersWithMarket(['Nombre', 'Ticker', 'Bolsa', 'Divisa'])).toBe(true);
    expect(tickersWithMarket(['Ticker', 'Compra 1'])).toBe(false);
    expect(tickersWithMarket(['Ticker', 'Divisa'])).toBe(false);
  });

  it('el Excel de la app se reconoce aunque le falten «Bolsa» y «Divisa»; una lista escrita a mano, no (522)', () => {
    for (const app of [['Ticker', 'Importe a invertir (por defecto 1500)'], ['Ticker', 'Dist. 1', 'Pot. bróker'], ['Ticker', 'Importe fijado', 'Ahorro (EUR)']]) expect(tickersWithMarket(app), app.join()).toBe(true);
    for (const own of [['Ticker', 'Compra 1', 'Dist. 1', 'Dist. 2'], ['Ticker', 'Importe a invertir', 'Acciones fijadas', 'Orden venta', 'Venta hasta'], ['Ticker', 'Importe fijado']]) expect(tickersWithMarket(own), own.join()).toBe(false);
  });

  it('la divisa o la bolsa de una fila dicen que no es de Madrid (522)', () => {
    const abroad = (title: string, value: Cell) => parseTable([['Ticker', title], ['RIO', value]])!.abroad.has('RIO');
    for (const v of ['USD', '$', 'GBp', 'CHF']) expect(abroad('Divisa', v), v).toBe(true);
    for (const v of ['EUR', '€', 'euros', '', null, '–', '#N/A']) expect(abroad('Divisa', v), String(v)).toBe(false);
    for (const v of ['NYSE', 'NasdaqGS', 'Xetra', 'LON', 'Paris']) expect(abroad('Bolsa', v), v).toBe(true);
    for (const v of ['BME', 'MCE', 'Madrid', 'Sí', 1200, null]) expect(abroad('Bolsa', v), String(v)).toBe(false);
  });
});
