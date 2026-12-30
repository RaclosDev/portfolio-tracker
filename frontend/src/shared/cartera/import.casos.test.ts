import { describe, expect, it } from 'vitest';
import {
  amountBoxes, asksCurrency, asksNegativeAmount, dateOrder, detectImportColumns, detectImportHeader, discoverImportInstruments, importOptionsSchema, importMappingProblems, orderRows, previewImport, rememberedOptions, sameOperations, signedTypes, typeColumns, withCurrencyColumn, withTypeColumn, writtenAmountCurrency,
  type Cell, type ColumnMap, type DayFx, type ImportOptions,
} from './import.ts';
import type { OperationData } from './schemas.ts';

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
  ['todas compra a mano, con una venta escrita', 'Fecha;Ticker;Concepto;Títulos;Precio;Importe EUR\n14/03/2025;SAN;COMPRA VALORES;10;5;50\n14/04/2025;SAN;VENTA VALORES;10;5;50', 'buy sell', { defaultType: 'buy' }],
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
    expect(read(concept('Clase', 'compra', '', '', 'compra barata'), { defaultType: 'buy' }, saved).types).toBe('duda sell sell duda');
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

/** Como el diálogo: reconoce tipo, divisa y casillas, y luego `cols`, lo que se asigna a mano (por su título o su posición). */
function file(csv: string, { cols = {}, sep = csv.split('\n')[0]!.includes(';') ? ';' : ',', accepted, dayFx, ...patch }: { accepted?: ReadonlySet<number>; dayFx?: DayFx; cols?: Partial<Record<keyof ColumnMap, string | number>>; sep?: string } & Partial<ImportOptions> = {}) {
  const raw = csv.split('\n').map((line): Cell[] => (line.match(new RegExp(`("[^"]*"|[^${sep}]*)(${sep}|$)`, 'g')) ?? []).map((v) => v.replace(new RegExp(`${sep}$`), '').replace(/^"|"$/g, '') || null));
  const at = detectImportHeader(raw), data = orderRows(raw, at), head = data[at]!, body = data.slice(at + 1);
  const chosen = Object.fromEntries(Object.entries(cols).map(([field, c]) => [field, typeof c === 'number' ? c : head.indexOf(c)]));
  const columns = withCurrencyColumn(head, body, withTypeColumn(body, { ...detectImportColumns(head), ...chosen }));
  const found = importOptionsSchema.parse({ columns, dateFormat: columns.date == null ? 'auto' : dateOrder(body.map((row) => row[columns.date!]), head[columns.date]) });
  const base = { ...found, amountCurrency: writtenAmountCurrency(head, body, found) ?? 'EUR' as const };
  const options = importOptionsSchema.parse({ ...base, ...amountBoxes(head, body, base), ...patch });
  const instruments = discoverImportInstruments(body, options, [], head);
  const rows = previewImport(raw, at, options, instruments, accepted, dayFx);
  const problems = importMappingProblems(options, signedTypes(body, options) != null, [], asksCurrency(head, body, options, []), asksNegativeAmount(body, options) && !options.negativeAmount);
  return { rows, options, instruments, problems, types: rows.map((r) => r.skipped ? 'omitida' : r.operation?.type ?? (r.doubt ? 'duda' : 'error')).join(' ') };
}

const TRADES = 'Fecha;Ticker;Títulos;Precio;Importe EUR';
const TYPED = 'Fecha;Ticker;Tipo;Títulos;Precio;Importe EUR';
type FileCase = [name: string, csv: string, expected: string, patch?: Parameters<typeof file>[1]];

/** Conceptos que ninguna lista previó: la fila que no dice compra ni venta es duda (183). */
const UNFORESEEN = ['DVDO. SAN', 'DIV SAN', 'RDTO. SAN', 'AMORTIZACION', 'CANJE VALORES', 'FUSION POR ABSORCION', 'AMPLIACION DE CAPITAL', 'IMPUESTO TRANSACCIONES', 'ITF', 'INTERES DEMORA', 'ABONO EN CUENTA',
  'CANON BOLSA', 'ASIGNACION GRATUITA', 'GASTOS ADMINISTRACION', 'ENTREGA ACCIONES', 'REINTEGRO', 'PAGO CUPON', 'RETROCESION COMISION', 'ANULACION DIVIDENDO', 'BONIFICACION', 'TASA ADR',
  'LIQ. DIVIDENDO', 'PAGO EFECTIVO DIVIDENDO', 'NETO DIVIDENDO', 'IRPF DIVIDENDO', 'ADMINISTRACION DE VALORES', 'Payment in lieu of dividend', 'Merger', 'Lending income', 'Adjustment', 'Cancelled sell', 'Bond maturity',
  'Deposit', 'Stock lending', 'Cash in lieu', 'Corporate action', 'Qualified Dividend', 'Foreign tax withheld', 'ADR Fee', 'Payout', 'Venta SAN (cancelada)', 'XYZ 123'];

const FILES: FileCase[] = [
  // 183
  ...UNFORESEEN.map((n): FileCase => [`concepto «${n}»`, concept('Concepto', 'COMPRA VALORES', 'VENTA VALORES', n), 'buy sell duda']),
  ...['ANULACION COMPRA', 'Compra anulada'].map((n): FileCase => [`«${n}» aparta también la compra (216)`, concept('Concepto', 'COMPRA VALORES', 'VENTA VALORES', n), 'duda sell duda']),
  ['un solo «COMPRA» y un cobro', concept('Concepto', 'COMPRA VALORES', 'DVDO. SANTANDER'), 'buy duda'],
  ['«VTA.» y «CPA.» son venta y compra', concept('Concepto', 'CPA. VALORES', 'VTA. VALORES', 'RDTO. VALORES'), 'buy sell duda'],
  ['«VTA.» y «CPA.» en la columna de tipo', concept('Clase', 'CPA.', 'VTA.'), 'buy sell'],
  ['concepto vacío entre otros que dicen compra o venta', concept('Concepto', 'COMPRA VALORES', 'VENTA VALORES', 'VENTA VALORES', ''), 'buy sell sell duda'],
  ['todas compra a mano, con un cobro no previsto', concept('Concepto', 'COMPRA VALORES', 'RDTO. VALORES').replace('-50', '50'), 'buy duda', { defaultType: 'buy' }],
  ['cobro no previsto en la columna del nombre', 'Fecha;ISIN;Nombre;Títulos;Precio;Importe EUR\n14/03/2025;ES0113900J37;SANTANDER;10;5;-50\n14/04/2025;ES0113900J37;DVDO. SANTANDER;10;5;50', 'buy duda'],
  ['cobro sin ningún texto: lo delata el precio', `${TRADES}\n14/03/2025;SAN;10;5;-50\n14/04/2025;SAN;10;0,11;1,10\n15/04/2025;SAN;5;4;20`, 'buy duda sell'],
  ['cobro con cantidad entre cantidades con signo', `${TRADES}\n14/03/2025;SAN;10;5;-50\n14/04/2025;SAN;10;0,11;1,10\n15/04/2025;SAN;-5;4;20`, 'buy duda sell'],
  ['importes con el signo de la inversión', `${TRADES}\n14/03/2025;SAN;10;5;50\n15/04/2025;SAN;-5;4;-20`, 'buy sell'],
  ['cantidades con signo e importes sin él', `${TRADES}\n14/03/2025;SAN;10;5;50\n15/04/2025;SAN;-5;4;20`, 'buy sell'],
  // 184
  ['compra elegida, y el mes trae una venta', `${TRADES}\n14/04/2025;SAN;-10;6;60`, 'duda', { defaultType: 'buy' }],
  ['venta elegida, y el mes trae una compra', `${TRADES}\n14/04/2025;SAN;10;6;-60`, 'duda', { defaultType: 'sell' }],
  ['compra elegida para los tipos vacíos', `${TYPED}\n14/03/2025;SAN;Compra;10;5;-50\n14/04/2025;SAN;;-10;6;-60\n14/04/2025;SAN;;-10;6;60`, 'buy duda sell', { typeMap: { '': 'buy' } }],
  ['compra elegida para un tipo vacío, solo y con signo de venta', `${TYPED}\n14/04/2025;SAN;;-10;6;60`, 'duda', { typeMap: { '': 'buy' } }],
  ['compra elegida, sin signos', `${TRADES}\n14/03/2025;SAN;10;5;50\n14/04/2025;SAN;10;6;60`, 'buy buy', { defaultType: 'buy' }],
  // 186
  ['órdenes de MyInvestor', 'Fecha de la orden;ISIN;Importe estimado;Nº de participaciones;Estado\n14/03/2025;IE00B03HCZ61;500,00;10,52;Finalizada\n15/03/2025;IE00B03HCZ61;500,00;10,41;Rechazada\n16/03/2025;IE00B03HCZ61;500,00;10,33;Cancelada\n17/03/2025;IE00B03HCZ61;500,00;10;En curso\n18/03/2025;IE00B03HCZ61;500,00;10;Lo que sea',
    'buy duda duda duda duda', { cols: { date: 0, amount: 2, shares: 3 }, defaultType: 'buy' }],
  ['estado con columna de tipo', `${TYPED};Estado\n14/03/2025;SAN;Compra;10;5;50;Ejecutada\n15/03/2025;SAN;Compra;10;5;50;Rechazada\n16/03/2025;SAN;Venta;10;5;50;Cancelada`, 'buy duda duda'],
  ['estado en inglés', 'Date,Type,Symbol,Quantity,Price,Status,Total\n2025-03-14,Buy,AAPL,10,5,Filled,50\n2025-03-15,Buy,AAPL,10,5,Cancelled,50\n2025-03-15,Sell,AAPL,10,5,Rejected,50', 'buy duda duda'],
  ['estado con otro título', `${TYPED};Resultado\n14/03/2025;SAN;Compra;10;5;50;Completada\n15/03/2025;SAN;Compra;10;5;50;Parcial`, 'buy duda'],
  ['todas rechazadas', `${TYPED};Estado\n14/03/2025;SAN;Compra;10;5;50;Rechazada\n15/03/2025;SAN;Compra;10;5;50;No ejecutada`, 'duda duda'],
  ['solo la rechazada lo dice', `${TYPED};Incidencia\n14/03/2025;SAN;Compra;10;5;50;\n15/03/2025;SAN;Compra;10;5;50;Rechazada`, 'buy duda'],
  ['todas ejecutadas', `${TYPED};Estado\n14/03/2025;SAN;Compra;10;5;50;Ejecutada\n15/03/2025;SAN;Venta;10;5;50;Ejecutada`, 'buy sell'],
  ['una nota no es un estado', `${TYPED};Notas\n14/03/2025;SAN;Compra;10;5;50;Cancelada la otra orden\n15/03/2025;SAN;Compra;10;5;50;Ejecutada en dos veces`, 'buy buy'],
  ['un texto libre sin asignar no es un estado', `${TYPED};Texto libre\n14/03/2025;SAN;Compra;10;5;50;Compré tras ver la otra orden cancelada\n15/03/2025;SAN;Compra;10;5;50;Orden ejecutada en dos veces por el bróker`, 'buy buy'],
  // 187
  ['anulación de compra y de venta', `${TYPED}\n14/03/2025;SAN;Compra;100;5;-500\n15/03/2025;SAN;Compra;-100;5;500\n16/03/2025;SAN;Compra;20;5;-100\n17/03/2025;SAN;Venta;10;5;50\n18/03/2025;SAN;Venta;-10;5;-50`, 'duda duda buy duda duda'],
  ['anulación sola', `${TYPED}\n15/03/2025;SAN;Compra;-10;5;50`, 'duda'],
  ['anulación solo en la cantidad', `${TYPED}\n14/03/2025;SAN;Compra;10;5;\n15/03/2025;SAN;Compra;-10;5;`, 'duda duda'],
  ['anulación solo en el importe', `${TYPED}\n14/03/2025;SAN;Venta;10;5;50\n15/03/2025;SAN;Venta;10;5;-50`, 'duda duda'],
  ['ventas en negativo, como IBKR, y una anulada', `${TYPED}\n14/03/2025;SAN;Venta;-10;5;50\n15/03/2025;SAN;Venta;10;5;-50`, 'duda duda'],
  ['todas las compras y ventas en negativo', `${TYPED}\n14/03/2025;SAN;Compra;-10;5;-50\n15/03/2025;SAN;Compra;-10;5;-50\n16/03/2025;SAN;Venta;-5;5;-25\n17/03/2025;SAN;Venta;-5;5;-25`, 'buy buy sell sell'],
  // Descartados por el revisor: se pregunta, no se adivina.
  ['«C/V» se pregunta aunque se eligiera compra', concept('C/V', 'C', 'V').replace('-50', '50'), 'error error', { defaultType: 'buy' }],
];

describe('una operación solo entra marcada si hay prueba de lo que es (183, 184, 186 y 187)', () => {
  it.each(FILES)('%s', (_name, csv, expected, patch) => { expect(file(csv, patch).types).toBe(expected); });

  it('no se recuerda el tipo dado a todas las filas ni a las vacías, tampoco de un formato ya guardado', () => {
    const saved = importOptionsSchema.parse({ columns: { date: 0 }, defaultBroker: 'ING', defaultType: 'buy', typeMap: { '': 'buy', 'open position': 'buy' } });
    expect(rememberedOptions(saved)).toEqual({ ...saved, defaultType: undefined, typeMap: { 'open position': 'buy' } });
    expect('defaultType' in rememberedOptions(saved)).toBe(false);
  });

  it('una fila con varias dudas tiene un solo aviso, y al marcarla entra', () => {
    const csv = `${TYPED};Estado\n14/03/2025;SAN;Compra;10;5;-50;Ejecutada\n15/03/2025;SAN;Compra;-10;5;50;Cancelada`;
    expect(read(csv).rows[1]!.errors).toHaveLength(1);
    expect(read(csv, {}, undefined, new Set([3])).types).toBe('duda buy');
  });
});

describe('divisa y cambio (185)', () => {
  const fx = (currency: string) => `Fecha;Ticker;Tipo;Títulos;Precio;Importe EUR;Cambio${currency && ';Divisa'}\n14/03/2025;AAPL;Compra;10;213,49;-1963,33;1,0885${currency && `;${currency}`}`;
  it('el cambio 1 es solo para la fila que dice EUR', () => {
    expect(file(fx('')).types).toBe('error');
    expect(file(fx('')).rows[0]!.errors.join()).toContain('el tipo de cambio debe ser 1');
    // La columna dice EUR, pero 10 × 213,49 solo da el importe si el precio va en la otra divisa.
    expect(file(fx('EUR')).types).toBe('duda');
    expect(file(fx('EUR')).rows[0]!.doubt).toContain('El precio no está en euros');
    expect(file(fx('EUR').replace('213,49', '196,33')).rows[0]!.operation).toMatchObject({ fxRate: 1, amountEur: 1963.33 });
    expect(file(fx('USD')).rows[0]!.operation).toMatchObject({ fxRate: 1.0885, amountEur: 1963.33 });
  });

  it('propone la columna sin título que sigue al precio, y no la confunde con otras', () => {
    const head = ['Precio', null, 'Valor', null, 'Bolsa'];
    expect(withCurrencyColumn(head, [[1, 'USD', 2, 'EUR', 'NDQ'], [1, 'GBX', 2, 'EUR', 'LSE']], { price: 0 })).toEqual({ price: 0, currency: 1 });
    expect(withCurrencyColumn(head, [[1, 'USD', 2, 'EUR', 'NDQ']], {})).toEqual({});
    expect(withCurrencyColumn(head, [[1, 'NDQ', 2, 3, 'EUR']], { price: 0 })).toEqual({ price: 0 });
    expect(withCurrencyColumn(['Precio', 'Bolsa'], [[1, 'EUR']], { price: 0 })).toEqual({ price: 0 });
  });
});

describe('importe bruto o neto (188)', () => {
  const amounts = (csv: string) => file(csv).rows.map((r) => r.operation?.amountEur);
  it('según el título', () => {
    const csv = (title: string, amount: string) => `Fecha;Ticker;Tipo;Títulos;Precio;${title};Comisiones;Ret. España\n14/03/2025;SAN;Compra;10;;${amount};3;\n15/03/2025;SAN;Dividendo;10;;8,10;;1,90`;
    expect(amounts(csv('Bruto', '50'))).toEqual([53, 8.1]);
    expect(amounts(csv('Neto', '53'))).toEqual([53, 10]);
    expect(amounts(csv('Importe', '53'))).toEqual([53, 8.1]);
  });
  it('la cuenta de cantidad por precio manda sobre el título, también con cambio', () => {
    const csv = (title: string, buy: string, sell: string) => `Fecha;Ticker;Tipo;Títulos;Precio;${title};Comisiones\n14/03/2025;SAN;Compra;10;5;${buy};3\n15/03/2025;SAN;Venta;10;6;${sell};3`;
    expect(amounts(csv('Bruto', '50', '60'))).toEqual([53, 57]);
    expect(amounts(csv('Importe', '-50', '60'))).toEqual([53, 57]);
    expect(amounts(csv('Bruto', '53', '57'))).toEqual([53, 57]);
    expect(amounts(csv('Neto', '53', '57'))).toEqual([53, 57]);
    expect(amounts('Fecha;Ticker;Tipo;Títulos;Precio;Importe;Comisiones;Divisa;Cambio\n14/03/2025;KO;Compra;10;50;400;5;USD;1,25')).toEqual([404]);
  });
});

/** Lo que se guarda de una fila, entero. */
type Saved = [type: string, shares: number | null, price: number | null, currency: string, fxRate: number, amountEur: number, fees: number, date: string];
/** Extractos de cada bróker con todo lo que se guarda de cada fila; null, la que no entra marcada. */
const BROKERS: [name: string, csv: string, expected: (Saved | null)[], patch?: Parameters<typeof file>[1]][] = [
  ['DEGIRO', `Fecha,Hora,Producto,ISIN,Bolsa de,Centro de ejecución,Número,Precio,,Valor local,,Valor,,Tipo de cambio,Costes de transacción,,Total,,ID Orden
14-03-2025,15:35,APPLE INC. - COMMON ST,US0378331005,NDQ,XNAS,10,"213,49",USD,"-2134,90",USD,"-1961,33",EUR,"1,0885","-2,00",EUR,"-1963,33",EUR,a1
17-03-2025,09:05,ISHARES EURO DIVIDEND UCITS ETF EUR DIST,IE00B0M62S72,MAD,XMAD,100,"6,10",EUR,"-610,00",EUR,"-610,00",EUR,,"-3,90",EUR,"-613,90",EUR,a2
20-03-2025,15:40,APPLE INC. - COMMON ST,US0378331005,NDQ,XNAS,-4,"214,10",USD,"856,40",USD,"789,02",EUR,"1,0854","-2,00",EUR,"787,02",EUR,a3
21-03-2025,10:00,VODAFONE GROUP PLC,GB00BH4HKS39,LSE,XLON,500,"72,50",GBX,"-36250,00",GBX,"-433,00",EUR,"83,7100","-4,90",EUR,"-437,90",EUR,a4`,
  // La comisión viene en euros y se guarda en la divisa del valor.
  [['buy', 10, 213.49, 'USD', 1.0885, 1963.33, 2.18, '2025-03-14'], ['buy', 100, 6.1, 'EUR', 1, 613.9, 3.9, '2025-03-17'], ['sell', 4, 214.1, 'USD', 1.0854, 787.02, 2.17, '2025-03-20'], ['buy', 500, 0.725, 'GBP', 0.8371, 437.9, 4.1, '2025-03-21']],
  { cols: { fees: 'Costes de transacción' } }],
  ['DEGIRO, en inglés', `Date,Time,Product,ISIN,Reference,Venue,Quantity,Price,,Local value,,Value,,Exchange rate,Transaction and/or third,,Total,,Order ID
14-03-2025,15:35,APPLE INC. - COMMON ST,US0378331005,NDQ,XNAS,10,213.49,USD,-2134.90,USD,-1961.33,EUR,1.0885,-2.00,EUR,-1963.33,EUR,a1
20-03-2025,15:40,APPLE INC. - COMMON ST,US0378331005,NDQ,XNAS,-4,214.10,USD,856.40,USD,789.02,EUR,1.0854,-2.00,EUR,787.02,EUR,a3`,
  [['buy', 10, 213.49, 'USD', 1.0885, 1963.33, 0, '2025-03-14'], ['sell', 4, 214.1, 'USD', 1.0854, 787.02, 0, '2025-03-20']]],
  ['Trade Republic', `date,type,symbol,name,shares,price,amount,fee,tax,currency,original_amount,original_currency,fx_rate
2025-03-14,BUY,US0378331005,Apple,1.5,196.2,-294.30,-1.00,,EUR,,,
2025-03-20,DIVIDEND,US0378331005,Apple,1.5,,0.35,,-0.05,EUR,0.38,USD,1.0850
2025-03-21,SELL,US0378331005,Apple,0.5,200,100,-1.00,,EUR,,,
2025-03-22,INTEREST_PAYMENT,,,,,3.2,,,EUR,,,`,
  // El dividendo trae 0,05 € en «tax», que nadie ha asignado: entraba sin su retención y sin decirlo (246).
  [['buy', 1.5, 196.2, 'EUR', 1, 295.3, 1, '2025-03-14'], null, ['sell', 0.5, 200, 'EUR', 1, 99, 1, '2025-03-21'], null]],
  ['Interactive Brokers, actividad', `Trades,Header,DataDiscriminator,Asset Category,Currency,Symbol,Date/Time,Quantity,T. Price,C. Price,Proceeds,Comm/Fee,Basis,Realized P/L,MTM P/L,Code
Trades,Data,Order,Stocks,EUR,SAN,"2025-03-14, 10:30:00",10,5.1,5,-51,-1,52,0,5,O
Trades,Data,Order,Stocks,EUR,SAN,"2025-03-20, 10:30:00",-4,6.1,6,24.4,-1,-20.8,2.6,5,C
Trades,Data,Order,Stocks,EUR,SAN,"2025-03-21, 10:30:00",-2,6.1,6,12.2,-1,-10.4,1,5,C`,
  [['buy', 10, 5.1, 'EUR', 1, 52, 1, '2025-03-14'], ['sell', 4, 6.1, 'EUR', 1, 23.4, 1, '2025-03-20'], ['sell', 2, 6.1, 'EUR', 1, 11.2, 1, '2025-03-21']], { cols: { date: 'Date/Time', price: 'T. Price', amount: 'Proceeds', fees: 'Comm/Fee' } }],
  ['Interactive Brokers, historial', `Date,Account,Description,Transaction Type,Symbol,Quantity,Price,Price Currency,Gross Amount ,Commission,Net Amount
2025-03-14,U1,VANG FTSE HIGH DIVIDEND YIELD,Buy,VHYL,10,60,EUR,-600,-1,-601
2025-03-14,U1,SCHWAB US DIVIDEND EQUITY,Buy,SCHD,10,27.5,USD,-252.64,-0.92,-253.56
2025-04-14,U1,SCHD CASH DIVIDEND USD 0.25,Dividend,SCHD,,,,2.3,,2.3
2025-04-14,U1,SCHD CASH DIVIDEND US TAX,Foreign Tax Withholding,SCHD,,,,-0.37,,-0.37
2025-05-14,U1,VANG FTSE HIGH DIVIDEND YIELD,Sell,VHYL,-5,61,EUR,305,-1,304`,
  // Lo comprado en dólares, sin su cambio en el archivo, no entra como euros.
  [['buy', 10, 60, 'EUR', 1, 601, 1, '2025-03-14'], null, ['dividend', null, null, 'USD', 1, 2.3, 0, '2025-04-14'], null, ['sell', 5, 61, 'EUR', 1, 304, 1, '2025-05-14']], { cols: { amount: 'Net Amount' }, numberFormat: 'dot' }],
  ['Schwab, con el cambio añadido', `"Date","Action","Symbol","Description","Quantity","Price","Fees & Comm","Amount","FX Rate"
"05/14/2025","Sell","AAPL","APPLE INC","5","$228.50","$0.03","$1,142.47","1.12"
"04/14/2025","Qualified Dividend","AAPL","APPLE INC","","","","$2.50","1.13"
"03/14/2025","Buy","AAPL","APPLE INC","10","$213.49","","-$2,134.90","1.0885"`,
  [['sell', 5, 228.5, 'USD', 1.12, 1020.06, 0.03, '2025-05-14'], null, ['buy', 10, 213.49, 'USD', 1.0885, 1961.32, 0, '2025-03-14']], { cols: { fees: 'Fees & Comm' } }],
  ['Trading 212', `Action,Time,ISIN,Ticker,Name,Notes,ID,No. of shares,Price / share,Currency (Price / share),Exchange rate,Result,Currency (Result),Total,Currency (Total),Withholding tax,Currency (Withholding tax)
Market buy,2025-03-14 14:30:05,US0378331005,AAPL,Apple,,E1,10.0000000000,213.4900000000,USD,1.08850000,,,1961.33,EUR,,
Dividend (Ordinary),2025-03-20 14:30:05,US0378331005,AAPL,Apple,,,10.0000000000,0.25,USD,Not available,,,2.10,EUR,,
Limit sell,2025-04-14 14:30:05,US0378331005,AAPL,Apple,,E2,5.0000000000,220.1000000000,USD,1.10000000,30,EUR,1000.45,EUR,,
Market buy,2025-04-15 09:30:05,GB00BH4HKS39,VOD,Vodafone,,E3,100.0000000000,72.5,GBX,85.60,,,84.70,EUR,,`,
  [['buy', 10, 213.49, 'USD', 1.0885, 1961.33, 0, '2025-03-14'], ['dividend', 10, 0.25, 'USD', 1, 2.1, 0, '2025-03-20'], ['sell', 5, 220.1, 'USD', 1.1, 1000.45, 0, '2025-04-14'], ['buy', 100, 0.725, 'GBP', 0.856, 84.7, 0, '2025-04-15']],
  { cols: { type: 'Action', date: 'Time', shares: 'No. of shares', price: 'Price / share' }, typeMap: { 'market buy': 'buy', 'limit sell': 'sell', 'dividend (ordinary)': 'dividend' } }],
  ['Revolut', `Date,Ticker,Type,Quantity,Price per share,Total Amount,Currency,FX Rate
2025-01-02T10:00:00.123456Z,,CASH TOP-UP,,,EUR 1000,EUR,1.0000
2025-01-03T15:31:05.123456Z,AAPL,BUY - MARKET,2.5,USD 243.10,USD 607.75,USD,1.0300
2025-02-13T05:31:05.123456Z,AAPL,DIVIDEND,,,USD 0.53,USD,1.0400
2025-03-03T15:31:05.123456Z,AAPL,SELL - MARKET,1,USD 238,USD 238,USD,1.0500
2025-03-05T15:31:05.123456Z,,CUSTODY FEE,,,USD -0.10,USD,1.05`,
  [null, ['buy', 2.5, 243.1, 'USD', 1.03, 590.05, 0, '2025-01-03'], ['dividend', null, null, 'USD', 1.04, 0.51, 0, '2025-02-13'], ['sell', 1, 238, 'USD', 1.05, 226.67, 0, '2025-03-03'], null],
  { cols: { price: 'Price per share', amount: 'Total Amount' }, typeMap: { 'buy market': 'buy', 'sell market': 'sell' } }],
  ['eToro', `Date,Type,Details,Amount,Units,Realized Equity Change,Balance,Position ID,Asset type,NWA
14/03/2025 15:30:00,Open Position,AAPL/USD,500.00,2.342,0,500,1,Stocks,0
20/03/2025 15:30:00,Dividend,AAPL/USD,0.53,,0.53,500,1,Stocks,0
21/03/2025 15:30:00,Position closed,AAPL/USD,520.00,2.342,20,1020,1,Stocks,0
22/03/2025 15:30:00,Overnight fee,AAPL/USD,-0.10,,-0.10,1020,1,Stocks,0`,
  // El importe lo dice la persona en el diálogo: aquí, euros.
  [['buy', 2.342, null, 'EUR', 1, 500, 0, '2025-03-14'], ['dividend', null, null, 'EUR', 1, 0.53, 0, '2025-03-20'], ['sell', 2.342, null, 'EUR', 1, 520, 0, '2025-03-21'], null], { cols: { shares: 'Units', name: 'Details' }, numberFormat: 'dot', typeMap: { 'open position': 'buy', 'position closed': 'sell' } }],
  ['Coinbase', `Timestamp,Transaction Type,Asset,Quantity Transacted,Price Currency,Price at Transaction,Subtotal,Total (inclusive of fees and/or spread),Fees and/or Spread,Notes
2025-03-14 10:00:00 UTC,Buy,BTC,0.001,EUR,€80000,€80,€81,€1,Bought 0.001 BTC for 81 EUR
2025-03-15 23:30:00 UTC,Sell,BTC,-0.001,EUR,€80000,€80,€79,€1,Sold 0.001 BTC`,
  [['buy', 0.001, 80000, 'EUR', 1, 81, 1, '2025-03-14'], ['sell', 0.001, 80000, 'EUR', 1, 79, 1, '2025-03-16']], { cols: { date: 'Timestamp', ticker: 'Asset', shares: 'Quantity Transacted', price: 'Price at Transaction', fees: 'Fees and/or Spread' } }],
  ['MyInvestor', `Fecha;ISIN;Denominación;Participaciones;Precio;Importe EUR;Estado
14/03/2025;ES0138534054;SANTANDER DIVIDENDO EUROPA FI;10,5;100,20;-1052,10;Finalizada
14/04/2025;ES0138534054;SANTANDER DIVIDENDO EUROPA FI;-2,5;101,20;253;Finalizada
15/04/2025;IE00B03HCZ61;VANGUARD GLOBAL STOCK;3;40;-120;Rechazada
16/04/2025;IE00B03HCZ61;VANGUARD GLOBAL STOCK;4;40;-160;Finalizada`,
  [['buy', 10.5, 100.2, 'EUR', 1, 1052.1, 0, '2025-03-14'], ['sell', 2.5, 101.2, 'EUR', 1, 253, 0, '2025-04-14'], null, ['buy', 4, 40, 'EUR', 1, 160, 0, '2025-04-16']]],
  ['ING', `Fecha operación;Valor;Mercado;Operación;Nº Títulos;Precio;Importe
14/03/2025;IBERDROLA;MCE;COMPRA;10;12,5;-125
14/06/2025;IBERDROLA;MCE;DIVIDENDO;10;0,25;2,5
14/07/2025;IBERDROLA;MCE;VENTA;5;13;65
15/07/2025;IBERDROLA;MCE;DVDO.;5;0,25;1,25`, [['buy', 10, 12.5, 'EUR', 1, 125, 0, '2025-03-14'], ['dividend', 10, 0.25, 'EUR', 1, 2.5, 0, '2025-06-14'], ['sell', 5, 13, 'EUR', 1, 65, 0, '2025-07-14'], null]],
  ['ING, por concepto', `Fecha;Valor;Concepto;Títulos;Precio;Importe
14/03/2025;IBERDROLA;COMPRA VALORES;10;12,5;-125
14/06/2025;IBERDROLA;ABONO DVDO.;10;0,25;2,5
14/07/2025;IBERDROLA;VENTA VALORES;5;13;65`, [['buy', 10, 12.5, 'EUR', 1, 125, 0, '2025-03-14'], null, ['sell', 5, 13, 'EUR', 1, 65, 0, '2025-07-14']]],
  ['Renta 4', `Fecha;Tipo Movimiento;Tipo Operación;Valor;ISIN;Títulos;Precio;Comisión;Importe
14/03/2025;Valores;Compra;SAN;ES0113900J37;10;5;1;-51
14/04/2025;Valores;Venta;SAN;ES0113900J37;10;5;1;49
15/04/2025;Valores;Rdto.;SAN;ES0113900J37;10;0,11;;1,1
16/04/2025;Valores;Compra;SAN;ES0113900J37;20;5;1;-101`, [['buy', 10, 5, 'EUR', 1, 51, 1, '2025-03-14'], ['sell', 10, 5, 'EUR', 1, 49, 1, '2025-04-14'], null, ['buy', 20, 5, 'EUR', 1, 101, 1, '2025-04-16']]],
  ['Excel propio', `Fecha;Ticker;ISIN;Tipo;Cantidad;Precio;Importe (€);Comisiones;Divisa;Cambio;Bróker;Notas
14/03/2025;SAN;ES0113900J37;Compra;10;5;51;1;EUR;1;ING;Aportación sin comisión
14/04/2025;SAN;ES0113900J37;Dividendo;;;1,1;0;EUR;1;ING;
15/04/2025;SAN;ES0113900J37;Scrip (acciones liberadas);1;;0;0;EUR;1;ING;
16/04/2025;SAN;ES0113900J37;Venta;5;6;29;1;EUR;1;ING;Cancelada la otra orden
17/04/2025;KO;US1912161007;Compra;2;60;111,57;1;USD;1,0845;ING;compra`,
  [['buy', 10, 5, 'EUR', 1, 51, 1, '2025-03-14'], ['dividend', null, null, 'EUR', 1, 1.1, 0, '2025-04-14'], ['scrip', 1, null, 'EUR', 1, 0, 0, '2025-04-15'], ['sell', 5, 6, 'EUR', 1, 29, 1, '2025-04-16'], ['buy', 2, 60, 'USD', 1.0845, 111.57, 1, '2025-04-17']]],
];

describe('extractos de cada bróker: cada fila entra con todo bien o no entra marcada', () => {
  const run = (csv: string, patch?: Parameters<typeof file>[1]) => {
    const { rows, instruments } = file(csv, patch);
    return rows.map(({ operation: o }): Saved | null => o ? [o.type, o.shares, o.price && +o.price.toFixed(6), instruments.find((i) => i.ticker === o.ticker)!.currency, o.fxRate, o.amountEur, o.fees, o.date] : null);
  };
  it.each(BROKERS)('%s', (_name, csv, expected, patch) => {
    expect(run(csv, patch)).toEqual(expected);
    // El orden de las filas no cambia nada.
    const lines = csv.split('\n');
    expect(run([lines[0], ...lines.slice(1).reverse()].join('\n'), patch)).toEqual([...expected].reverse());
    // Quitando cualquier fila, las demás siguen sin entrar con otros datos (un cobro sin divisa la toma de las compras de su valor).
    expected.forEach((_, out) => {
      const kept = expected.filter((__, i) => i !== out);
      run(lines.filter((__, i) => i !== out + 1).join('\n'), patch).forEach((saved, i) => { if (saved) expect(saved[0] === 'dividend' ? saved.with(3, '') : saved).toEqual(saved[0] === 'dividend' ? kept[i]?.with(3, '') : kept[i]); });
    });
  });

  it('IBKR: los lotes cerrados, las ejecuciones, los subtotales y el cambio de divisa no son compras (214)', () => {
    const [, csv, expected, patch] = BROKERS.find(([name]) => name.includes('actividad'))!;
    const [head, first, ...rest] = csv.split('\n') as [string, string, ...string[]];
    const full = [head, first, first.replace('Order', 'Trade'), rest[0], 'Trades,Data,ClosedLot,Stocks,EUR,SAN,2025-03-14,4,5.2,,,,20.8,2.6,,ST', rest[1], 'Trades,SubTotal,,Stocks,EUR,SAN,,4,,,-14.4,-3,,,,'].join('\n');
    expect(run(full, patch)).toEqual(expected);
    expect(file(full, patch).rows.map((r) => r.line)).toEqual([2, 4, 6]);
    const forex = file(`${full}\n${head}\nTrades,Data,Order,Forex,EUR,USD.EUR,"2025-03-14, 10:20:00",-1000,0.92,,920,-1.8,,,0.1,`, patch).rows;
    expect(forex).toHaveLength(4);
    expect(forex[3]!.doubt).toContain('es un cambio de divisa');
  });
});

describe('la divisa que dice el archivo no se pierde (213)', () => {
  const buy = (title: string, value: string, price = '70') => `Fecha;Ticker;Tipo;Títulos;Precio;Comisión;${title}\n14/03/2025;KO;Compra;10;${price};1;${value}`;
  it('la columna se reconoce por lo que contiene y por su título', () => {
    for (const title of ['Divisa', 'Moneda valor', 'Divisa precio', 'Divisa del valor', 'Price Currency', 'CCY', 'Currency (Price)']) {
      const { instruments, rows } = file(buy(title, 'USD'));
      expect(instruments[0]!.currency, title).toBe('USD');
      expect(rows[0]!.errors, title).toEqual(['Falta el cambio a euros de ese día.']);
    }
    // La del importe o la de la cuenta no es la del valor.
    expect(file(`${buy('Divisa cuenta', 'EUR')}`).options.columns.currency).toBeUndefined();
    expect(file(buy('Divisa', '€')).rows[0]!.operation).toMatchObject({ amountEur: 701, fxRate: 1 });
  });
  it('el símbolo o el código del precio, o su título', () => {
    for (const [price, currency] of [['$70,10', 'USD'], ['70,10 USD', 'USD'], ['£4,10', 'GBP'], ['70,10 CHF', 'CHF'], ['70,10 €', 'EUR']] as const)
      expect(file(buy('Nota', '', price)).instruments[0]!.currency, price).toBe(currency);
    expect(file(buy('Nota', '').replace('Precio', 'Precio USD')).instruments[0]!.currency).toBe('USD');
  });
  it('si contradice la del valor o la del importe, no entra', () => {
    expect(file(buy('Divisa', 'EUR', '$70,10')).rows[0]!.errors.join()).toContain('El precio está en dólares y el valor, en EUR');
    expect(file(buy('Divisa', 'CAD', '$70,10')).rows[0]!.errors).toEqual(['Falta el cambio a euros de ese día.']);
    expect(file('Fecha;Ticker;Tipo;Títulos;Importe EUR\n14/03/2025;KO;Compra;10;$701', { amountCurrency: 'EUR' }).rows[0]!.errors.join()).toContain('El importe está en dólares, no en euros');
    expect(file('Fecha;Ticker;Tipo;Títulos;Precio\n14/03/2025;KO;Compra;500 €;50').rows[0]!.errors.join()).toContain('La cantidad lleva una divisa');
  });
  it('sin divisa, solo se pregunta si algo apunta a otra', () => {
    const asks = (csv: string) => file(csv).problems.some((p) => p.includes('en qué divisa'));
    const isin = (code: string, price: string, amount: string) => `Fecha;ISIN;Tipo;Títulos;Precio;Importe EUR\n14/03/2025;${code};Compra;10;${price};${amount}`;
    expect(asks('Fecha;ISIN;Tipo;Títulos;Precio\n14/03/2025;ES0113900J37;Compra;10;5')).toBe(false);
    expect(asks('Fecha;ISIN;Tipo;Títulos;Precio\n14/03/2025;US0378331005;Compra;10;213,49')).toBe(true);
    // Acciones de EE. UU. con un bróker que lo apunta todo en euros.
    expect(asks(isin('US0378331005', '196,13', '1963,33'))).toBe(false);
    expect(asks(isin('US0378331005', '213,49', '1963,33'))).toBe(true);
    expect(file(isin('US0378331005', '196,13', '1963,33'), { currencyChosen: true }).types).toBe('buy');
  });
  it('un valor sin divisa en todas sus filas, entre otros en dólares, la pide', () => {
    const csv = 'Fecha;Ticker;Tipo;Títulos;Importe EUR;Divisa;Cambio\n14/03/2025;KO;Compra;10;700;USD;1,08\n14/04/2025;KO;Dividendo;;5;;\n14/03/2025;PEP;Compra;10;700;;';
    expect(file(csv).rows.map((r) => r.errors.join())).toEqual(['', '', expect.stringContaining('no dice la divisa')]);
  });
});

describe('las cifras tienen que cuadrar entre sí', () => {
  const row = (shares: string, price: string, amount: string, currency = 'USD', fx = '1,0885') => file(`Fecha;Ticker;Tipo;Títulos;Precio;Importe EUR;Divisa;Cambio\n14/03/2025;AAPL;Compra;${shares};${price};${amount};${currency};${fx}`).rows[0]!;
  it('el cambio al revés, el importe en la otra divisa y la cantidad que no da el importe quedan en duda', () => {
    expect(row('10', '213,49', '1961,33').errors).toEqual([]);
    expect(row('10', '213,49', '1961,33', 'USD', '0,9187').doubt).toContain('al revés');
    expect(row('10', '213,49', '2134,90').doubt).toContain('El importe parece estar en USD');
    expect(row('10', '213,49', '1961,33', 'USD', '1').doubt).toContain('no parece el de USD por 1 €');
    expect(row('100', '213,49', '1961,33').doubt).toContain('La cantidad por el precio no da el importe');
    expect(row('10', '5', '60', 'EUR', '').errors).toEqual([]);
  });
  it('una fecha futura queda en duda, y 03/04 en un archivo en inglés se pregunta', () => {
    expect(file('Fecha;Ticker;Tipo;Títulos;Precio\n14/03/2125;SAN;Compra;10;5').rows[0]!.doubt).toContain('futura');
    expect(dateOrder(['03/04/2025'], 'Date')).toBe('auto');
    expect(dateOrder(['03/04/2025'], 'Fecha')).toBe('dmy');
    expect(dateOrder(['03/14/2025'], 'Date')).toBe('mdy');
  });
  it('la retención en dólares se pasa a euros, y si no se sabe en qué está, es duda', () => {
    const csv = (title: string, value: string) => `Fecha;Ticker;Tipo;Títulos;Importe;Divisa;Cambio;${title}\n14/03/2025;AAPL;Dividendo;10;2,50;USD;1,25;${value}`;
    const cols = { withholdingForeign: 7 }, amountCurrency = 'instrument' as const;
    expect(file(csv('Retención', '0,50 USD'), { cols, amountCurrency }).rows[0]!.operation).toMatchObject({ withholdingForeign: 0.4, amountEur: 2 });
    expect(file(csv('Retención €', '0,40'), { cols, amountCurrency }).rows[0]!.operation).toMatchObject({ withholdingForeign: 0.4 });
    expect(file(csv('Retención', '0,40'), { cols, amountCurrency }).rows[0]!.doubt).toContain('no dice si la retención');
  });
});

describe('dudas: con qué entran y cuáles van juntas (215, 216, 219, 220 y 217)', () => {
  it('la duda enseña la operación que se añadiría', () => {
    const csv = concept('Concepto', 'COMPRA VALORES', 'VENTA VALORES', 'DVDO. SAN');
    expect(file(csv).rows[2]).toMatchObject({ doubt: expect.stringContaining('DVDO. SAN'), proposed: { type: 'sell', shares: 10, amountEur: 50, date: '2025-03-12' } });
  });
  it('«VENTA VALORES» es una venta aunque se dijera que todas son compras', () => {
    const csv = concept('Concepto', 'COMPRA VALORES', 'VENTA VALORES').replace('-50', '50');
    expect(file(csv, { defaultType: 'buy' }).types).toBe('buy sell');
  });
  it('una compra anulada se aparta con su anulación, y las demás iguales se quedan', () => {
    const csv = `${TYPED}\n14/03/2025;SAN;Compra;100;5;-500\n14/03/2025;SAN;Compra;100;5;-500\n15/03/2025;SAN;Compra;-100;5;500\n16/03/2025;SAN;Venta;100;5;500`;
    expect(file(csv).types).toBe('buy duda duda sell');
    // Comprar y vender lo mismo otro día no es una anulación.
    expect(file(`${TRADES}\n14/03/2025;SAN;100;5;-500\n15/03/2025;SAN;-100;5;500`).types).toBe('buy sell');
  });
  it('un cobro sin precio ni texto y una nota «Rechazada» no entran', () => {
    expect(file(`${TRADES}\n14/03/2025;SAN;100;5;-500\n14/05/2025;SAN;50;;5`).types).toBe('buy duda');
    expect(file(`${TRADES}\n14/03/2025;SAN;100;5;-500\n14/05/2025;BBVA;50;;5`).types).toBe('buy duda');
    expect(file(`${TYPED};Observaciones\n14/03/2025;SAN;Compra;100;5;500;\n15/03/2025;SAN;Compra;100;5;500;Rechazada`).types).toBe('buy duda');
  });
  it('pide la cantidad antes que el tipo, y «Número» lo es junto a un ISIN y un precio', () => {
    expect(file('Fecha;ISIN;Precio\n14/03/2025;ES0113900J37;5').problems).toEqual(['Indica la columna de cantidad.']);
    expect(detectImportColumns(['Número', 'ISIN', 'Precio'])).toMatchObject({ shares: 0 });
    expect(detectImportColumns(['Número', 'Ticker', 'Precio']).shares).toBeUndefined();
  });
});

describe('el cambio del día, si el archivo no lo trae', () => {
  const rates: Record<string, number> = { '2025-03-14': 1.0885, '2025-05-14': 1.12, '2025-04-14': 1.13 };
  const dayFx: DayFx = (currency, date) => currency === 'USD' ? rates[date] : currency === 'GBP' ? 0.84 : undefined;
  const saved = (csv: string, patch: Parameters<typeof file>[1] = {}) => file(csv, { dayFx, ...patch }).rows.map((r) => r.operation ? [r.operation.type, r.operation.fxRate, r.operation.amountEur, r.fxFrom] : r.doubt ?? r.errors.join());
  const schwab = `"Date","Action","Symbol","Description","Quantity","Price","Fees & Comm","Amount"
"05/14/2025","Sell","AAPL","APPLE INC","5","$228.50","$0.03","$1,142.47"
"03/14/2025","Buy","AAPL","APPLE INC","10","$213.49","","-$2,134.90"`;
  it('Schwab en dólares', () => {
    expect(file(schwab).rows.map((r) => r.missingFx)).toEqual([{ currency: 'USD', date: '2025-05-14' }, { currency: 'USD', date: '2025-03-14' }]);
    expect(saved(schwab)).toEqual([['sell', 1.12, 1020.06, 'day'], ['buy', 1.0885, 1961.32, 'day']]);
    // Un día sin dato: esa fila sigue con su error.
    expect(saved(schwab.replace('05/14', '05/15'))[0]).toBe('Falta el cambio a euros de ese día.');
  });
  const ibkr = `Date,Account,Description,Transaction Type,Symbol,Quantity,Price,Price Currency,Gross Amount ,Commission,Net Amount
2025-03-14,U1,APPLE INC,Buy,AAPL,10,213.49,USD,-1961.33,-0.92,-1962.25`;
  it('IBKR historial: con el importe en euros, el cambio es el que sale del archivo', () => {
    expect(saved(ibkr, { cols: { amount: 'Net Amount' }, numberFormat: 'dot' })).toEqual([['buy', 1.0885, 1962.25, 'amount']]);
    // Un importe que en realidad va en dólares no pasa por euros.
    expect(saved(ibkr.replace('-1962.25', '-2135.82'), { cols: { amount: 'Net Amount' }, numberFormat: 'dot' })[0]).toContain('dan un cambio de 1 y el de ese día es 1,0885');
  });
  it('el del archivo manda, y no se pide si no es lo único que falta', () => {
    const csv = (fx: string, shares = '10') => `Fecha;Ticker;Tipo;Títulos;Precio;Divisa;Cambio\n14/03/2025;KO;Compra;${shares};70;USD;${fx}`;
    expect(saved(csv('1,05'))).toEqual([['buy', 1.05, 666.67, undefined]]);
    expect(file(csv('1,05')).rows[0]!.missingFx).toBeUndefined();
    expect(file(csv('', '')).rows[0]!.missingFx).toBeUndefined();
    expect(file(csv('').replace('USD', 'EUR')).rows[0]!.missingFx).toBeUndefined();
    expect(saved('Fecha;Ticker;Tipo;Títulos;Precio;Divisa\n14/03/2025;VOD;Compra;100;72,5;GBX')).toEqual([['buy', 0.84, 86.31, 'day']]);
  });
  it('la comisión que falta en el archivo no es una duda', () => {
    expect(saved('Fecha;Ticker;Tipo;Títulos;Precio;Divisa;Importe EUR\n14/03/2025;KO;Compra;2;70;USD;133,62')).toEqual([['buy', 1.0885, 133.62, 'day']]);
  });
  it('la misma compra con el cambio de otro momento es una posible duplicada', () => {
    const [today, tomorrow] = [1.0885, 1.09].map((rate) => file(schwab, { dayFx: () => rate }).rows[1]!.operation!);
    const same = (registered: OperationData, operation: OperationData) => {
      const row = { line: 2, label: '', errors: [], operation, proposed: operation };
      return sameOperations([row], { registered: [registered], existing: [], incoming: [] }).has(row);
    };
    expect(same(today!, tomorrow!)).toBe(true);
    expect(same(today!, { ...tomorrow!, shares: 11 })).toBe(false);
    // En otro bróker, la misma ejecución por su precio (430); a otro precio, no.
    expect(same({ ...today!, broker: 'ING' }, { ...tomorrow!, broker: 'DEGIRO' })).toBe(true);
    expect(same({ ...today!, broker: 'ING' }, { ...tomorrow!, broker: 'DEGIRO', price: tomorrow!.price! + 0.01 })).toBe(false);
  });
});

describe('sin tipo, sin texto y con las cantidades sin signo, se pregunta qué es un importe negativo', () => {
  const csv = `${TRADES}\n14/03/2025;SAN;10;5;-50\n15/03/2025;SAN;5;6;30`;
  const asks = (text: string) => file(text).problems.some((p) => p.includes('importe negativo'));
  it('y manda la respuesta', () => {
    expect(asks(csv)).toBe(true);
    expect(file(csv, { negativeAmount: 'buy' })).toMatchObject({ types: 'buy sell', problems: [] });
    expect(file(csv, { negativeAmount: 'sell' })).toMatchObject({ types: 'sell buy', problems: [] });
  });
  it('no, si la cantidad lleva signo o algún texto lo dice, y entonces manda el texto', () => {
    expect(asks(`${TRADES}\n14/03/2025;SAN;10;5;-50\n15/03/2025;SAN;-5;6;30`)).toBe(false);
    expect(asks(`${TRADES}\n14/03/2025;SAN;10;5;50\n15/03/2025;SAN;5;6;30`)).toBe(false);
    expect(asks(concept('Concepto', 'COMPRA VALORES', 'VENTA VALORES'))).toBe(false);
    const inverse = `Fecha;Ticker;Concepto;Títulos;Precio;Importe EUR\n14/03/2025;SAN;COMPRA VALORES;10;5;50\n15/03/2025;SAN;VENTA VALORES;5;6;-30`;
    expect(file(inverse)).toMatchObject({ types: 'buy sell', problems: [] });
    // Un cobro es dinero que entra.
    const income = `Fecha;Ticker;Detalle;Títulos;Precio;Importe EUR\n14/03/2025;SAN;;10;5;-50\n15/03/2025;SAN;;5;6;30\n16/03/2025;SAN;Dividendo SAN;10;0,5;5`;
    expect(file(income)).toMatchObject({ types: 'buy sell duda', problems: [] });
    expect(file(income.replace('-50', '50').replace(';30', ';-30').replace(/5$/, '-5')).types).toBe('buy sell duda');
  });
});
