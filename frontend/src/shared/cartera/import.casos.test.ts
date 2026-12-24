import { describe, expect, it } from 'vitest';
import {
  amountBoxes, detectImportColumns, detectImportHeader, discoverImportInstruments, importOptionsSchema, importMappingProblems, previewImport, rememberedOptions, signedTypes, typeColumns, withCurrencyColumn, withTypeColumn,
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

/** Como el diálogo: reconoce tipo, divisa y casillas, y luego `cols`, lo que se asigna a mano (por su título o su posición). */
function file(csv: string, { cols = {}, sep = csv.split('\n')[0]!.includes(';') ? ';' : ',', ...patch }: { cols?: Partial<Record<keyof ColumnMap, string | number>>; sep?: string } & Partial<ImportOptions> = {}) {
  const data = csv.split('\n').map((line): Cell[] => (line.match(new RegExp(`("[^"]*"|[^${sep}]*)(${sep}|$)`, 'g')) ?? []).map((v) => v.replace(new RegExp(`${sep}$`), '').replace(/^"|"$/g, '') || null));
  const at = detectImportHeader(data), head = data[at]!, body = data.slice(at + 1);
  const chosen = Object.fromEntries(Object.entries(cols).map(([field, c]) => [field, typeof c === 'number' ? c : head.indexOf(c)]));
  const columns = withCurrencyColumn(head, body, withTypeColumn(body, { ...detectImportColumns(head), ...chosen }));
  const base = importOptionsSchema.parse({ columns, amountCurrency: 'EUR', dateFormat: 'dmy' });
  const options = importOptionsSchema.parse({ ...base, ...amountBoxes(head, body, base), ...patch });
  const instruments = discoverImportInstruments(body, options, []);
  const rows = previewImport(data, at, options, instruments);
  return { rows, options, instruments, types: rows.map((r) => r.skipped ? 'omitida' : r.operation?.type ?? (r.doubt ? 'duda' : 'error')).join(' ') };
}

const TRADES = 'Fecha;Ticker;Títulos;Precio;Importe EUR';
const TYPED = 'Fecha;Ticker;Tipo;Títulos;Precio;Importe EUR';
type FileCase = [name: string, csv: string, expected: string, patch?: Parameters<typeof file>[1]];

/** Conceptos que ninguna lista previó: la fila que no dice compra ni venta es duda (183). */
const UNFORESEEN = ['DVDO. SAN', 'DIV SAN', 'RDTO. SAN', 'AMORTIZACION', 'CANJE VALORES', 'FUSION POR ABSORCION', 'AMPLIACION DE CAPITAL', 'IMPUESTO TRANSACCIONES', 'ITF', 'INTERES DEMORA', 'ABONO EN CUENTA',
  'CANON BOLSA', 'ASIGNACION GRATUITA', 'GASTOS ADMINISTRACION', 'ENTREGA ACCIONES', 'REINTEGRO', 'PAGO CUPON', 'RETROCESION COMISION', 'ANULACION COMPRA', 'ANULACION DIVIDENDO', 'BONIFICACION', 'TASA ADR',
  'LIQ. DIVIDENDO', 'PAGO EFECTIVO DIVIDENDO', 'NETO DIVIDENDO', 'IRPF DIVIDENDO', 'ADMINISTRACION DE VALORES', 'Payment in lieu of dividend', 'Merger', 'Lending income', 'Adjustment', 'Cancelled sell', 'Bond maturity',
  'Deposit', 'Stock lending', 'Cash in lieu', 'Corporate action', 'Qualified Dividend', 'Foreign tax withheld', 'ADR Fee', 'Payout', 'Compra anulada', 'Venta SAN (cancelada)', 'XYZ 123'];

const FILES: FileCase[] = [
  // 183
  ...UNFORESEEN.map((n): FileCase => [`concepto «${n}»`, concept('Concepto', 'COMPRA VALORES', 'VENTA VALORES', n), 'buy sell duda']),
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
  ['anulación de compra y de venta', `${TYPED}\n14/03/2025;SAN;Compra;100;5;-500\n15/03/2025;SAN;Compra;-100;5;500\n16/03/2025;SAN;Compra;20;5;-100\n17/03/2025;SAN;Venta;10;5;50\n18/03/2025;SAN;Venta;-10;5;-50`, 'buy duda buy sell duda'],
  ['anulación sola', `${TYPED}\n15/03/2025;SAN;Compra;-10;5;50`, 'duda'],
  ['anulación solo en la cantidad', `${TYPED}\n14/03/2025;SAN;Compra;10;5;\n15/03/2025;SAN;Compra;-10;5;`, 'buy duda'],
  ['anulación solo en el importe', `${TYPED}\n14/03/2025;SAN;Venta;10;5;50\n15/03/2025;SAN;Venta;10;5;-50`, 'sell duda'],
  ['ventas en negativo, como IBKR, y una anulada', `${TYPED}\n14/03/2025;SAN;Venta;-10;5;50\n15/03/2025;SAN;Venta;10;5;-50`, 'sell duda'],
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
    expect(read(csv, {}, undefined, new Set([3])).types).toBe('buy buy');
  });
});

describe('divisa y cambio (185)', () => {
  const fx = (currency: string) => `Fecha;Ticker;Tipo;Títulos;Precio;Importe EUR;Cambio${currency && ';Divisa'}\n14/03/2025;AAPL;Compra;10;213,49;-1963,33;1,0885${currency && `;${currency}`}`;
  it('el cambio 1 es solo para la fila que dice EUR', () => {
    expect(file(fx('')).types).toBe('error');
    expect(file(fx('')).rows[0]!.errors.join()).toContain('el tipo de cambio debe ser 1');
    expect(file(fx('EUR')).rows[0]!.operation).toMatchObject({ fxRate: 1, amountEur: 1963.33 });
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

/**
 * Extractos de cada bróker, con el tipo correcto de cada fila: lo que no es compra ni venta entra con su tipo o no entra
 * marcado, y todas las compras y ventas normales entran.
 */
const NOT_MARKED = null;
const BROKERS: [name: string, csv: string, expected: (string | null)[], patch?: Parameters<typeof file>[1]][] = [
  ['DEGIRO', `Fecha,Hora,Producto,ISIN,Bolsa de,Centro de ejecución,Número,Precio,,Valor local,,Valor,,Tipo de cambio,Costes de transacción,,Total,,ID Orden
14-03-2025,15:35,APPLE INC. - COMMON ST,US0378331005,NDQ,XNAS,10,"213,49",USD,"-2134,90",USD,"-1961,33",EUR,"1,0885","-2,00",EUR,"-1963,33",EUR,a1
17-03-2025,09:05,ISHARES EURO DIVIDEND UCITS ETF EUR DIST,IE00B0M62S72,MAD,XMAD,100,"6,10",EUR,"-610,00",EUR,"-610,00",EUR,,"-3,90",EUR,"-613,90",EUR,a2
20-03-2025,15:40,APPLE INC. - COMMON ST,US0378331005,NDQ,XNAS,-4,"214,10",USD,"856,40",USD,"789,02",EUR,"1,0854","-2,00",EUR,"787,02",EUR,a3
21-03-2025,10:00,VODAFONE GROUP PLC,GB00BH4HKS39,LSE,XLON,500,"72,50",GBX,"-36250,00",GBX,"-433,00",EUR,"83,7100","-4,90",EUR,"-437,90",EUR,a4`, ['buy', 'buy', 'sell', 'buy'], { cols: { shares: 'Número' } }],
  ['Trade Republic', `date,type,symbol,name,shares,price,amount,fee,tax,currency,original_amount,original_currency,fx_rate
2025-03-14,BUY,US0378331005,Apple,1.5,196.2,-294.30,-1.00,,EUR,,,
2025-03-20,DIVIDEND,US0378331005,Apple,1.5,,0.35,,-0.05,EUR,0.38,USD,1.0850
2025-03-21,SELL,US0378331005,Apple,0.5,200,100,-1.00,,EUR,,,
2025-03-22,INTEREST_PAYMENT,,,,,3.2,,,EUR,,,`, ['buy', 'dividend', 'sell', NOT_MARKED]],
  ['Interactive Brokers', `Trades,Header,DataDiscriminator,Asset Category,Currency,Symbol,Date/Time,Quantity,T. Price,C. Price,Proceeds,Comm/Fee,Basis,Realized P/L,MTM P/L,Code
Trades,Data,Order,Stocks,EUR,AAPL,"2025-03-14, 10:30:00",10,213.49,214,-2134.9,-1,2135.9,0,5,O
Trades,Data,Order,Stocks,EUR,AAPL,"2025-03-20, 10:30:00",-4,214.1,214,856.4,-1,-854,1,5,C
Trades,Data,Order,Stocks,EUR,AAPL,"2025-03-21, 10:30:00",-2,214.1,214,428.2,-1,-427,1,5,C
Trades,SubTotal,,Stocks,EUR,AAPL,,4,,,-850.3,-3,1281,1,10,`, ['buy', 'sell', 'sell', NOT_MARKED], { cols: { date: 'Date/Time', price: 'T. Price', amount: 'Proceeds', fees: 'Comm/Fee' } }],
  ['Interactive Brokers, historial', `Date,Account,Description,Transaction Type,Symbol,Quantity,Price,Price Currency,Gross Amount ,Commission,Net Amount
2025-03-14,U1,SCHWAB US DIVIDEND EQUITY,Buy,SCHD,10,27.5,USD,-275,-1,-276
2025-04-14,U1,SCHD CASH DIVIDEND USD 0.25,Dividend,SCHD,,,,2.5,,2.5
2025-04-14,U1,SCHD CASH DIVIDEND US TAX,Foreign Tax Withholding,SCHD,,,,-0.37,,-0.37
2025-05-14,U1,SCHWAB US DIVIDEND EQUITY,Sell,SCHD,-5,28.5,USD,142.5,-1,141.5`, ['buy', 'dividend', NOT_MARKED, 'sell'], { cols: { amount: 'Net Amount' }, numberFormat: 'dot' }],
  ['Revolut', `Date,Ticker,Type,Quantity,Price per share,Total Amount,Currency,FX Rate
2025-01-02T10:00:00.123456Z,,CASH TOP-UP,,,EUR 1000,EUR,1.0000
2025-01-03T15:31:05.123456Z,AAPL,BUY - MARKET,2.5,USD 243.10,USD 607.75,USD,1.0300
2025-02-13T05:31:05.123456Z,AAPL,DIVIDEND,,,USD 0.53,USD,1.0400
2025-03-03T15:31:05.123456Z,AAPL,SELL - MARKET,1,USD 238,USD 238,USD,1.0500
2025-03-05T15:31:05.123456Z,,CUSTODY FEE,,,USD -0.10,USD,1.05`, [NOT_MARKED, 'buy', 'dividend', 'sell', NOT_MARKED],
  { cols: { price: 'Price per share', amount: 'Total Amount' }, amountCurrency: 'instrument', typeMap: { 'buy market': 'buy', 'sell market': 'sell' } }],
  ['eToro', `Date,Type,Details,Amount,Units,Realized Equity Change,Balance,Position ID,Asset type,NWA
14/03/2025 15:30:00,Open Position,AAPL/USD,500.00,2.342,0,500,1,Stocks,0
20/03/2025 15:30:00,Dividend,AAPL/USD,0.53,,0.53,500,1,Stocks,0
21/03/2025 15:30:00,Position closed,AAPL/USD,520.00,2.342,20,1020,1,Stocks,0
22/03/2025 15:30:00,Overnight fee,AAPL/USD,-0.10,,-0.10,1020,1,Stocks,0`, ['buy', 'dividend', 'sell', NOT_MARKED], { cols: { shares: 'Units', name: 'Details' }, numberFormat: 'dot', typeMap: { 'open position': 'buy', 'position closed': 'sell' } }],
  ['MyInvestor', `Fecha;ISIN;Denominación;Participaciones;Precio;Importe EUR;Estado
14/03/2025;ES0138534054;SANTANDER DIVIDENDO EUROPA FI;10,5;100,20;-1052,10;Finalizada
14/04/2025;ES0138534054;SANTANDER DIVIDENDO EUROPA FI;-2,5;101,20;253;Finalizada
15/04/2025;IE00B03HCZ61;VANGUARD GLOBAL STOCK;3;40;-120;Rechazada
16/04/2025;IE00B03HCZ61;VANGUARD GLOBAL STOCK;3;40;-120;Finalizada`, ['buy', 'sell', NOT_MARKED, 'buy']],
  ['ING', `Fecha operación;Valor;Mercado;Operación;Nº Títulos;Precio;Importe
14/03/2025;IBERDROLA;MCE;COMPRA;10;12,5;-125
14/06/2025;IBERDROLA;MCE;DIVIDENDO;10;0,25;2,5
14/07/2025;IBERDROLA;MCE;VENTA;5;13;65
15/07/2025;IBERDROLA;MCE;DVDO.;5;0,25;1,25`, ['buy', 'dividend', 'sell', NOT_MARKED], { cols: { date: 0, shares: 'Nº Títulos' } }],
  ['ING, por concepto', `Fecha;Valor;Concepto;Títulos;Precio;Importe
14/03/2025;IBERDROLA;COMPRA VALORES;10;12,5;-125
14/06/2025;IBERDROLA;ABONO DVDO.;10;0,25;2,5
14/07/2025;IBERDROLA;VENTA VALORES;5;13;65`, ['buy', NOT_MARKED, 'sell']],
  ['Renta 4', `Fecha;Tipo Movimiento;Tipo Operación;Valor;ISIN;Títulos;Precio;Comisión;Importe
14/03/2025;Valores;Compra;SAN;ES0113900J37;10;5;1;-51
14/04/2025;Valores;Venta;SAN;ES0113900J37;10;5;1;49
15/04/2025;Valores;Rdto.;SAN;ES0113900J37;10;0,11;;1,1
16/04/2025;Valores;Compra;SAN;ES0113900J37;20;5;1;-101`, ['buy', 'sell', NOT_MARKED, 'buy']],
  ['Excel propio', `Fecha;Ticker;ISIN;Tipo;Cantidad;Precio;Importe (€);Comisiones;Divisa;Cambio;Bróker;Notas
14/03/2025;SAN;ES0113900J37;Compra;10;5;51;1;EUR;1;ING;Aportación sin comisión
14/04/2025;SAN;ES0113900J37;Dividendo;;;1,1;0;EUR;1;ING;
15/04/2025;SAN;ES0113900J37;Scrip (acciones liberadas);1;;0;0;EUR;1;ING;
16/04/2025;SAN;ES0113900J37;Venta;5;6;29;1;EUR;1;ING;Cancelada la otra orden
17/04/2025;KO;US1912161007;Compra;2;60;111,57;1;USD;1,0845;ING;compra`, ['buy', 'dividend', 'scrip', 'sell', 'buy']],
];

describe('extractos de cada bróker: nada entra marcado con otro tipo, y las compras y ventas normales entran', () => {
  const run = (csv: string, patch?: Parameters<typeof file>[1]) => file(csv, patch).rows.map((r) => r.operation?.type ?? NOT_MARKED);
  it.each(BROKERS)('%s', (_name, csv, expected, patch) => {
    expect(run(csv, patch)).toEqual(expected);
    // El orden de las filas no cambia nada.
    const lines = csv.split('\n');
    expect(run([lines[0], ...lines.slice(1).reverse()].join('\n'), patch)).toEqual([...expected].reverse());
    // Quitando cualquier fila, las demás siguen sin entrar con otro tipo.
    expected.forEach((_, out) => {
      const kept = expected.filter((__, i) => i !== out);
      run(lines.filter((__, i) => i !== out + 1).join('\n'), patch).forEach((type, i) => { if (type) expect(type).toBe(kept[i]); });
    });
  });

  it('DEGIRO lleva la divisa de cada valor', () => {
    const { instruments, rows } = file(BROKERS[0]![1], BROKERS[0]![3]);
    expect(instruments.map((i) => i.currency)).toEqual(['USD', 'EUR', 'GBP']);
    expect(rows.map((r) => [r.operation?.fxRate, r.operation?.price, r.operation?.amountEur])).toEqual([[1.0885, 213.49, 1963.33], [1, 6.1, 613.9], [1.0854, 214.1, 787.02], [0.8371, 0.725, 437.9]]);
  });
});
