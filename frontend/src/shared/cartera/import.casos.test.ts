import { describe, expect, it } from 'vitest';
import {
  detectImportColumns, discoverImportInstruments, importOptionsSchema, importMappingProblems, previewImport, signedTypes, typeColumns, withTypeColumn,
  type Cell, type ColumnMap, type ImportOptions,
} from './import.ts';

/**
 * Ficheros enteros, sin columna de tipo reconocible por su título. Los dos lados a la vez: un cobro, una comisión o un
 * traspaso no entra como compra o venta sin que se note (75 y 125), y una compra o una venta normal ni se aparta ni
 * cambia de sentido por una palabra del nombre o de una nota (152 y 153).
 * Resultado por fila: su tipo; «duda», apartada pero se puede marcar; «error», no se puede añadir.
 */
function read(csv: string, patch: Partial<ImportOptions> = {}, saved?: ColumnMap, accepted?: ReadonlySet<number>) {
  const [head, ...body] = csv.split('\n').map((l): Cell[] => l.split(';').map((v) => v || null)) as [Cell[], ...Cell[][]];
  const columns = withTypeColumn(body, saved ?? detectImportColumns(head));
  const options = importOptionsSchema.parse({ columns, amountCurrency: 'EUR', dateFormat: 'dmy', numberFormat: 'comma', ...patch });
  const rows = previewImport([head, ...body], 0, options, discoverImportInstruments(body, options, []), accepted);
  const asks = options.columns.type == null ? typeColumns(body, options.columns).map((i) => String(head[i])) : [];
  return { rows, columns, problems: importMappingProblems(options, signedTypes(body, options) != null, asks), types: rows.map((r) => r.operation?.type ?? (r.doubt ? 'duda' : 'error')).join(' ') };
}

/** Compra, venta y la fila en cuestión (dinero que entra, como un cobro), con el texto de cada una en la columna `title`. */
const concept = (title: string, ...texts: string[]) => [`Fecha;Ticker;${title};Títulos;Precio;Importe EUR`,
  ...texts.map((t, i) => `1${i}/03/2025;SAN;${t};10;5;${i === 0 ? -50 : 50}`)].join('\n');
/** Compra y venta de un fondo cuyo nombre va en la columna `title`, junto a otro valor. */
const fund = (title: string, name: string) => [`Fecha;ISIN;${title};Participaciones;Precio;Importe EUR`,
  `14/03/2025;ES0138534054;${name};10,5;100,20;-1052,10`, `14/04/2025;ES0138534054;${name};-2,5;101,20;253`, '15/04/2025;IE00B4L5Y983;ISHARES CORE MSCI WORLD;3;90;-270'].join('\n');
/** Compra (con la nota) y venta (con la nota). */
const note = (text: string, title = 'Notas') => [`Fecha;Ticker;Títulos;Precio;Importe EUR;${title}`, `14/03/2025;SAN;10;5;-50;${text}`, `14/04/2025;SAN;-5;5;25;${text}`, '15/04/2025;SAN;5;5;-25;'].join('\n');

const CASES: [name: string, csv: string, expected: string, patch?: Partial<ImportOptions>][] = [
  // Nombres de fondos y ETF: nunca se apartan, ocupen la columna que ocupen.
  ...['Denominación', 'Fondo', 'Nombre del fondo', 'Nombre', 'Descripción', 'Activo'].map((t): [string, string, string] => [`fondo en «${t}»`, fund(t, 'SANTANDER DIVIDENDO EUROPA FI'), 'buy sell buy']),
  ...['DIVIDENDO EUROPA FI', 'DIVIDEND SELECT FUND', 'INTEREST INCOME FUND', 'DIVIDEND 15 SPLIT CORP', 'SPDR S&P US DIVIDEND ARISTOCRATS', 'ISHARES EURO DIVIDEND UCITS ETF EUR DIST',
    'JPM Global Income A (dist)', 'Rights Issue Opportunities Fund', 'BANKINTER DIVIDENDO EUROPA FI', 'Tax Managed Equity Fund', 'SALESFORCE INC', 'Fidelity Interest Rate ETF']
    .flatMap((n): [string, string, string][] => ['Descripción', 'Nombre'].map((t) => [`«${n}» en «${t}»`, fund(t, n), 'buy sell buy'])),
  // Notas de compras y ventas normales.
  ...['Aportación mensual sin comisión', 'Comisiones incluidas', 'Comisión 2 €', 'Comisión: 2 €', 'Orden limitada, comisión 2 €', 'Reinvierto los dividendos de Iberdrola', 'Dividendos reinvertidos',
    'Aprovecho antes del dividendo', 'Tax free account', 'Pendiente del traspaso a ING', 'Bought before the split', 'No withholding tax', 'Ordinaria']
    .flatMap((n): [string, string, string][] => [[`nota «${n}»`, note(n), 'buy sell buy'], [`«${n}» en «Comentarios»`, note(n, 'Comentarios'), 'buy sell buy']]),
  ['todas compra a mano, con dividendo en el nombre y comisión en la nota', 'Fecha;ISIN;Fondo;Participaciones;Precio;Importe EUR;Notas\n14/03/2025;ES0138534054;SANTANDER DIVIDENDO EUROPA FI;10;100;1000;\n14/04/2025;IE00B4L5Y983;ISHARES CORE;2;100;200;Aportación sin comisión', 'buy buy', { defaultType: 'buy' }],
  // Conceptos reales de extractos: la fila se aparta.
  ...['DIVIDENDO IBERDROLA', 'Abono dividendo', 'Cobro de dividendo SAN', 'Comisión de custodia', 'Retención dividendo', 'Abono en cuenta de dividendos', 'Pago dividendo SAN', 'Traspaso interno', 'Dividend SAN',
    'Withholding tax SAN', 'SAN CASH DIVIDEND USD 0.25', 'SAN dividendo 0,25', 'Split 2:1', 'Devolución prima de emisión', 'Venta de derechos SAN', 'Intereses', 'Cupón', 'Div. SAN', 'DIVIDENDO SANTANDER DIVIDENDO EUROPA FI']
    .flatMap((n): [string, string, string][] => [[`concepto «${n}»`, concept('Concepto', 'COMPRA VALORES', 'VENTA VALORES', n), 'buy sell duda'], [`concepto «${n}», el resto vacío`, concept('Concepto', '', '', n), 'buy sell duda']]),
  ...['Venta con comisión', 'Venta SAN, comisión 2 €', 'Reembolso con retención'].map((n): [string, string, string] => [`concepto «${n}»`, concept('Concepto', 'Compra con comisión', 'VENTA', n), 'buy sell sell']),
  ['reinversión de dividendo', 'Fecha;Ticker;Concepto;Títulos;Precio;Importe EUR\n14/03/2025;SAN;Reinversión de dividendo;10;5;-50\n14/04/2025;SAN;Venta SAN;5;5;25', 'buy sell'],
  ['dividendo en la columna del nombre', concept('Nombre', 'IBERDROLA SA', 'IBERDROLA SA', 'DIVIDENDO IBERDROLA SA'), 'buy sell duda'],
  ['dividendo de un ETF en la única columna que identifica', 'Fecha;Valor;Títulos;Precio;Importe EUR\n14/03/2025;VANGUARD FTSE ETF;10;5;-50\n14/04/2025;DIVIDENDO VANGUARD FTSE ETF;10;0,5;5', 'buy duda'],
  ['un dividendo de otro valor, sin más filas suyas', 'Fecha;Ticker;Descripción;Títulos;Precio;Importe EUR\n14/03/2025;BBVA;BBVA;10;5;-50\n14/04/2025;KO;DIVIDEND COCA COLA CO;10;0,5;5', 'buy duda'],
  ['nota «Dividendo» en un cobro', 'Fecha;Ticker;Títulos;Precio;Importe EUR;Notas\n14/03/2025;SAN;10;5;-50;\n14/04/2025;SAN;10;0,5;5;Dividendo', 'buy duda'],
  // Tipo elegido a mano: manda, salvo la fila que empieza diciendo otra cosa.
  ['todas compra a mano, con un dividendo', 'Fecha;Ticker;Concepto;Títulos;Precio;Importe EUR\n14/03/2025;SAN;COMPRA;10;5;50\n14/04/2025;SAN;DIVIDENDO SAN;10;0,5;5', 'buy duda', { defaultType: 'buy' }],
  ['todas compra a mano, con una venta escrita', 'Fecha;Ticker;Concepto;Títulos;Precio;Importe EUR\n14/03/2025;SAN;COMPRA VALORES;10;5;50\n14/04/2025;SAN;VENTA VALORES;10;5;50', 'buy duda', { defaultType: 'buy' }],
  ['todas compra a mano, con una nota que empieza por venta', 'Fecha;Ticker;Títulos;Precio;Importe EUR;Notas\n14/03/2025;SAN;10;5;50;Venta de BBVA para comprar esto', 'buy', { defaultType: 'buy' }],
  ['todas dividendo a mano', 'Fecha;Ticker;Concepto;Títulos;Precio;Importe EUR\n14/03/2025;SAN;DIVIDENDO SAN;10;0,5;5', 'dividend', { defaultType: 'dividend' }],
  // Columnas de tipo con un título raro.
  ['«Clase» con todas las filas', concept('Clase', 'Compra', 'Venta', 'Dividendo'), 'buy sell dividend'],
  ['«Clase» con una fila vacía: se pregunta', concept('Clase', 'Compra', 'Venta', '', 'Dividendo'), 'buy sell error dividend'],
  ['«Clase» medio vacía: signo, y el dividendo se aparta', concept('Clase', 'Compra', '', '', '', 'Dividendo'), 'buy sell sell sell duda'],
  ['«Clase» con tipos desconocidos: se preguntan', concept('Clase', 'Compra', 'Venta', 'Comisión', 'Retención'), 'buy sell error error'],
  ['tipo vacío resuelto como compra: la venta la dice el signo', 'Fecha;Ticker;Clase;Títulos;Precio;Importe EUR\n14/03/2025;SAN;Compra;10;5;-50\n14/04/2025;SAN;;-5;5;25\n15/04/2025;SAN;;5;5;-25\n16/04/2025;SAN;Dividendo;;;3', 'buy sell buy dividend', { columns: { date: 0, ticker: 1, type: 2, shares: 3, price: 4, amount: 5 }, typeMap: { '': 'buy' } }],
  // Notas que dicen «compra».
  ['dos notas «compra» no anulan el signo', 'Fecha;Ticker;Títulos;Precio;Importe EUR;Notas\n14/03/2025;SAN;10;5;-50;compra\n14/04/2025;SAN;-5;5;25;\n15/04/2025;SAN;5;5;-25;compra\n16/04/2025;BBVA;5;5;-25;', 'buy sell buy buy'],
  ['lo mismo en una columna sin reconocer', 'Fecha;Ticker;Títulos;Precio;Importe EUR;Texto libre\n14/03/2025;SAN;10;5;-50;compra\n14/04/2025;SAN;-5;5;25;\n15/04/2025;SAN;5;5;-25;compra', 'buy sell buy'],
  ['todas las notas «compra», con una venta: se aparta', 'Fecha;Ticker;Títulos;Precio;Importe EUR;Notas\n14/03/2025;SAN;10;5;-50;compra\n14/04/2025;SAN;-5;5;25;compra', 'buy duda'],
  ['Notas con el tipo en todas las filas', 'Fecha;Ticker;Títulos;Precio;Importe EUR;Notas\n14/03/2025;SAN;10;5;50;Compra\n14/04/2025;SAN;5;5;25;Venta', 'buy sell'],
];

describe('compras, ventas y lo que no lo es, con ficheros enteros (75, 125, 152 y 153)', () => {
  it.each(CASES)('%s', (_name, csv, expected, patch) => { expect(read(csv, patch).types).toBe(expected); });

  it('un formato recordado sin columna de tipo la toma si el archivo la trae, y si no, sigue por el signo', () => {
    const saved = { date: 0, ticker: 1, shares: 3, price: 4, amount: 5 };
    expect(read(concept('Clase', 'Compra', 'Venta', 'Dividendo'), { defaultType: 'buy' }, saved).types).toBe('buy sell dividend');
    expect(read(concept('Clase', '', '', 'Dividendo SAN'), { defaultType: 'buy' }, saved).types).toBe('buy sell duda');
    expect(read(concept('Clase', 'compra', '', '', 'compra barata'), { defaultType: 'buy' }, saved).types).toBe('buy sell sell duda');
  });

  it('la fila apartada dice cómo resolverla, y al marcarla entra con su tipo', () => {
    const csv = concept('Concepto', 'COMPRA VALORES', 'VENTA VALORES', 'Dividendo SAN');
    const { rows, problems } = read(csv);
    expect(problems).toEqual([]);
    expect(rows[2]!.errors).toEqual(['«Dividendo SAN» no parece una compra ni una venta. Márcala si lo es, o elige «Concepto» como tipo de operación.']);
    expect(read(csv, {}, undefined, new Set([4])).types).toBe('buy sell sell');
    // Con esa columna como tipo, se pregunta por cada texto y el dividendo entra como tal.
    const columns = { ...detectImportColumns(csv.split('\n')[0]!.split(';')), type: 2 };
    expect(read(csv, { columns, typeMap: { 'compra valores': 'buy', 'venta valores': 'sell', 'dividendo san': 'dividend' } }).types).toBe('buy sell dividend');
  });
});

describe('importes en euros de un valor en euros con su cambio (154)', () => {
  const csv = 'Fecha;Tipo;Ticker;Títulos;Precio;Importe;Divisa;Cambio\n20/03/2025;Dividendo;AAPL;1,5;;0,9;EUR;1,08\n21/03/2025;Compra;AAPL;1;100;-101;EUR;1,08';
  it('el cambio de la fila no se usa', () => {
    expect(read(csv).rows.map((r) => [r.operation?.amountEur, r.operation?.fxRate])).toEqual([[0.9, 1], [101, 1]]);
  });
  it('con los importes en la divisa del valor, o sin importe, sigue el aviso', () => {
    expect(read(csv, { amountCurrency: 'instrument' }).types).toBe('error error');
    expect(read(csv.replace('-101', '')).types).toBe('dividend error');
  });
});
