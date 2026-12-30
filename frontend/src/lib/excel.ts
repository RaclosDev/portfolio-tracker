/**
 * Exportar a Excel (.xlsx) con el aspecto del Excel de siempre: filas amarillas con orden puesta y
 * en azul los valores en otra divisa. Las librerías se cargan solo al usarlas.
 */
import { IMPORT_FIELDS, INSTRUMENT_KIND_LABELS, localToday, OPERATION_LABELS, sortOperations, type CarteraValuation, type Instrument, type Operation, type TaxYear, type WatchlistView } from '@/shared';
import type { Cell, Row, Sheet } from 'write-excel-file/browser';
import { decodeCsv, parseCsv, type Cell as InCell } from './importTable.ts';

const ORDER_FILL = '#FFF2A8';
const FX_TEXT = '#1F4E9E';
const HEADER = { fontWeight: 'bold', backgroundColor: '#E7EAF0', bottomBorderStyle: 'thin', bottomBorderColor: '#9AA3B2' } as const;

const PRICE = '#,##0.00##';
const PCT = '0.0%';
const money = (cur: string) => `#,##0.00" ${cur === 'EUR' ? '€' : cur}"`;

const num = (v: number | null | undefined, format: string, style: object = {}): Cell =>
  v == null ? { value: undefined, ...style } : { value: v, type: Number, format, ...style };
/** Hasta ocho decimales, los de una criptomoneda; los enteros, aparte: con decimales opcionales Excel deja la coma suelta («100,»). */
const sharesFormat = (v: number | null | undefined) => (v == null || Number.isInteger(v) ? '#,##0' : '#,##0.########');
const str = (v: string | null | undefined, style: object = {}): Cell => ({ value: v ?? undefined, type: String, ...style });
/** Con los decimales que tiene la cifra (y dos como poco si `min`): en un CSV Excel guarda lo que se ve, y con menos volvía otra operación. */
const exact = (v: number, min = 0, group = true) => {
  const clean = Number(v.toPrecision(15));
  let decimals = min;
  while (decimals < 15 && Number(v.toFixed(decimals)) !== clean) decimals++;
  return `${group ? '#,##' : ''}0${decimals ? `.${'0'.repeat(decimals)}` : ''}`;
};
const full = (v: number | null | undefined, style: object = {}, min = 2, suffix = ''): Cell => num(v, v == null ? '' : exact(v, min) + suffix, style);
/** Ancho para que se lea entera la cifra más larga de la columna: si no cabe, Excel pinta «####». */
const fit = (width: number, values: (number | null | undefined)[]) =>
  Math.max(width, ...values.map((v) => (v == null ? 0 : v.toLocaleString('es-ES', { maximumFractionDigits: 15 }).length + 2)));
/** Ancho de una columna de acciones, sin contar el ruido de sumar decimales. */
const sharesWidth = (values: number[]) => fit(10, values.map((v) => Number(v.toFixed(8))));
const date = (iso: string | null | undefined, style: object = {}): Cell =>
  iso ? { value: new Date(`${iso.slice(0, 10)}T00:00:00Z`), type: Date, format: 'dd/mm/yyyy', ...style } : { value: undefined, ...style };



/** Lo que cabe de un nombre en el de una hoja de Excel, que tampoco admite un apóstrofo al principio ni al final. */
const sheetBase = (name: string) => name.replace(/[[\]:*?/\\]/g, ' ').replace(/^[\s']+/, '').slice(0, 31).replace(/[\s']+$/, '') || 'Hoja';

/** La lista de la que salió una hoja. Con dos que caben igual (o ninguna) no se adivina: importar en otra pisa sus precios. */
export function listOfSheet<T extends { name: string }>(lists: readonly T[], sheet: string): T | null {
  const plain = (s: string) => s.replace(/\s+/g, ' ').trim().toLowerCase();
  const like = (cut: string, length: number) => lists.filter((l) => plain(sheetBase(l.name).slice(0, length)) === plain(cut));
  const same = like(sheet, 31);
  // «Lista 2» puede ser también la segunda de dos que caben igual.
  const repeated = sheet.match(/^(.*) \d+$/s);
  if (repeated) {
    const bases = like(repeated[1]!, 28).map((l) => plain(sheetBase(l.name)));
    if (new Set(bases).size < bases.length) return null;
  }
  return same.length === 1 ? same[0]! : null;
}

/** Nombre de hoja válido para Excel y sin repetir. */
export function sheetName(name: string, used: Set<string>) {
  const base = sheetBase(name);
  let out = base;
  for (let i = 2; used.has(out.toLowerCase()); i++) out = `${base.slice(0, 28)} ${i}`;
  used.add(out.toLowerCase());
  return out;
}

/** Hoja de una lista (exportada para comprobar que lo que se exporta se puede volver a importar). */
export function watchlistSheet(v: WatchlistView, name: string): Sheet<never> {
  const base = v.settings.baseCurrency;
  // En «Orden», «–» es que no la hay: con un precio al lado es una nueva, y un «No» lo ha escrito la persona.
  const placed = (active: boolean, style: object) => str(active ? 'Sí' : '–', style);
  const header: Row = [
    'Nombre', 'Ticker', 'Bolsa', 'Divisa', 'Precio', 'Var. día',
    'Compra 1', 'Dist. 1', 'Compra 2', 'Dist. 2', 'Compra 3', 'Dist. 3', 'Estado',
    'Objetivo bróker', 'Bróker', 'Pot. bróker', 'Consenso', 'Pot. consenso', 'Analistas',
    // Con el importe por defecto de ahora: al volver, solo se fija el que ya lo estaba o el que se haya cambiado.
    `Importe a invertir (por defecto ${String(v.settings.defaultInvest).replace('.', ',')})`, 'Importe fijado', 'Acciones', 'Acciones fijadas', `Importe (${base})`, `Ahorro (${base})`,
    'Orden', 'Precio orden', 'Hasta',
    'Venta 1', 'Dist. V1', 'Venta 2', 'Dist. V2', 'Venta 3', 'Dist. V3', 'Estado venta',
    'Orden venta', 'Precio orden venta', 'Venta hasta', 'Notas',
  ].map((h) => ({ value: h, ...HEADER }));

  const rows: Row[] = v.rows.map(({ item, quote, targets, metrics }) => {
    const style = {
      ...(item.orderActive || item.sellOrderActive ? { backgroundColor: ORDER_FILL } : {}),
      ...(quote?.currency && quote.currency !== base ? { textColor: FX_TEXT } : {}),
    };
    const lvl = (i: number) => metrics.levels[i];
    const sell = (i: number) => metrics.sellLevels?.[i];
    return [
      str(item.name ?? quote?.name, style),
      str(item.symbol, style),
      str(quote?.exchange, style),
      str(quote?.currency, style),
      num(quote?.price, PRICE, style),
      num(quote?.changePct, PCT, style),
      full(lvl(0)?.price, style),
      num(lvl(0)?.distancePct, PCT, style),
      full(lvl(1)?.price, style),
      num(lvl(1)?.distancePct, PCT, style),
      full(lvl(2)?.price, style),
      num(lvl(2)?.distancePct, PCT, style),
      str(metrics.status === 'unknown' ? null : v.settings.statusNames[metrics.status], style),
      full(item.brokerTarget, style),
      str(item.brokerTarget ? item.brokerName : null, style),
      num(metrics.upsideBrokerPct, PCT, style),
      num(targets?.mean, PRICE, style),
      num(metrics.upsideConsensusPct, PCT, style),
      num(targets?.analysts, '0', style),
      num(metrics.investAmount, money(base), style),
      str(item.investAmount != null ? 'Sí' : 'No', style),
      num(metrics.shares, metrics.shares != null && !Number.isInteger(metrics.shares) ? '0.########' : '0', style),
      num(item.sharesOverride, '0', style),
      num(metrics.netBase, money(base), style),
      num(metrics.diffBase, money(base), style),
      placed(item.orderActive, style),
      full(item.orderActive ? item.orderPrice : null, style),
      date(item.orderActive ? item.orderUntil : null, style),
      full(sell(0)?.price, style),
      num(sell(0)?.distancePct, PCT, style),
      full(sell(1)?.price, style),
      num(sell(1)?.distancePct, PCT, style),
      full(sell(2)?.price, style),
      num(sell(2)?.distancePct, PCT, style),
      str(!metrics.sellStatus || metrics.sellStatus === 'unknown' ? null
        : metrics.sellStatus === 'reached' ? 'En zona de venta' : v.settings.statusNames[metrics.sellStatus], style),
      placed(item.sellOrderActive, style),
      full(item.sellOrderActive ? item.sellOrderPrice : null, style),
      date(item.sellOrderActive ? item.sellOrderUntil : null, style),
      str(item.notes, style),
    ];
  });

  const widths = [30, 11, 10, 7, 10, 9, 10, 8, 10, 8, 10, 8, 10, 12, 10, 10, 10, 11, 9, 13, 13, 9, 11, 13, 12, 7, 11, 11,
    10, 8, 10, 8, 10, 8, 14, 11, 15, 11, 40];
  return { sheet: name, data: [header, ...rows], columns: widths.map((width) => ({ width })), stickyRowsCount: 1, stickyColumnsCount: 2 };
}

const EUR = money('EUR');
const BOLD = { fontWeight: 'bold', topBorderStyle: 'thin', topBorderColor: '#9AA3B2' } as const;
const head = (cols: string[]): Row => cols.map((h) => ({ value: h, ...HEADER }));
const sheet = (name: string, data: Row[], widths: number[]): Sheet<never> => ({
  sheet: name,
  data,
  columns: widths.map((width) => ({ width })),
  stickyRowsCount: 1,
});

/** Hojas de la cartera: lo que hay, lo cerrado y el registro de operaciones. */
export function carteraSheets(v: CarteraValuation, operations: Operation[], instruments: readonly Instrument[], used: Set<string>): Sheet<never>[] {
  const held = [...v.open, ...v.transit];
  const open: Row[] = held.map((r) => [
    str(r.inTransit ? `${r.name} (traspaso en camino)` : r.name),
    str(r.ticker),
    str(r.sector),
    num(r.inTransit ? null : r.ledger.shares, sharesFormat(r.ledger.shares)),
    num(r.price, PRICE),
    str(r.currency),
    num(r.valueEur, EUR),
    num(r.ledger.costEur, EUR),
    num(r.unrealizedEur, EUR),
    num(r.unrealizedPct, PCT),
    num(r.ledger.realizedEur, EUR),
    num(r.ledger.dividendsEur + r.ledger.otherIncomeEur, EUR),
    num(r.historicEur, EUR),
    num(r.weight, PCT),
    date(r.ledger.cycleStart),
  ]);
  // La suma de estas filas, como el pie de «En cartera»: lo ya cerrado va en su hoja.
  const sum = (of: (r: CarteraValuation['open'][number]) => number | null) => held.reduce((t, r) => t + (of(r) ?? 0), 0);
  open.push([
    str('Total', BOLD), str('', BOLD), str('', BOLD), str('', BOLD), str('', BOLD), str('', BOLD),
    num(sum((r) => r.valueEur), EUR, BOLD), num(sum((r) => r.ledger.costEur), EUR, BOLD), num(sum((r) => r.unrealizedEur), EUR, BOLD), str('', BOLD),
    num(sum((r) => r.ledger.realizedEur), EUR, BOLD), num(sum((r) => r.ledger.dividendsEur + r.ledger.otherIncomeEur), EUR, BOLD), num(sum((r) => r.historicEur), EUR, BOLD), str('', BOLD), str('', BOLD),
  ]);
  const closed: Row[] = v.closed.map((r) => [
    str(r.name),
    str(r.ticker),
    date(r.ledger.firstDate),
    date(r.ledger.lastDate),
    num(r.ledger.boughtEur, EUR),
    num(r.ledger.realizedEur, EUR),
    num(r.ledger.dividendsEur + r.ledger.otherIncomeEur, EUR),
    num(r.totalEur, EUR),
  ]);
  return [
    sheet(
      sheetName('Cartera', used),
      [head(['Nombre', 'Ticker', 'Sector', 'Acciones', 'Precio', 'Divisa', 'Valor', 'Coste', 'Latente', 'Latente %', 'Realizado', 'Cobros', 'Total histórico', 'Peso', 'Desde']), ...open],
      [30, 10, 16, sharesWidth(held.map((r) => r.ledger.shares)), 10, 7, 13, 13, 13, 10, 13, 12, 14, 8, 11],
    ),
    sheet(
      sheetName('Cerradas', used),
      [head(['Nombre', 'Ticker', 'Primera', 'Última', 'Invertido', 'Realizado', 'Cobros', 'Total']), ...closed],
      [30, 10, 11, 11, 13, 13, 12, 13],
    ),
    registroSheet(operations, instruments, sheetName('Registro', used)),
  ];
}

/**
 * Hoja del registro de operaciones, de la más antigua a la más reciente (el orden en que se procesan). Lleva todo lo que
 * guarda una operación para que «Importar» devuelva exactamente lo mismo (hay una prueba de ida y vuelta): los títulos
 * tienen que estar entre los que reconoce `detectImportColumns`.
 */
export function registroSheet(operations: Operation[], instruments: readonly Instrument[] = [], name = 'Registro'): Sheet<never> {
  const byTicker = new Map(instruments.map((i) => [i.ticker, i]));
  const ops: Row[] = sortOperations(operations).map((o) => {
    const instrument = byTicker.get(o.ticker);
    return [
      date(o.date),
      str(o.ticker),
      str(OPERATION_LABELS[o.type]),
      full(o.shares, {}, 0),
      full(o.price),
      full(o.fees || null),
      // En un valor de otra divisa el 1 también se escribe: es lo guardado (los cobros van en euros) y sin él se pediría.
      num(o.fxRate !== 1 || (instrument && instrument.currency !== 'EUR') ? o.fxRate : null, exact(o.fxRate, 4, false)),
      num(o.amountEur, EUR),
      full(o.withholdingEs, {}, 2, '" €"'),
      full(o.withholdingForeign, {}, 2, '" €"'),
      full(o.splitRatio, {}, 0),
      str(o.broker),
      str(o.notes),
      str(o.transferRef ?? null),
      str(instrument?.currency),
      str(instrument?.isin),
      str(instrument?.name),
      num(o.dayOrder, '0'),
      num(o.sourceRef, '0'),
      num(o.lotRef, '0'),
      str(o.needsReview ? 'Sí' : null),
      str(o.source === 'manual' ? 'Manual' : 'Excel'),
      str(instrument?.symbol),
      str(instrument?.kind && INSTRUMENT_KIND_LABELS[instrument.kind]),
      str(instrument?.sector),
      str(instrument?.notes),
    ];
  });
  return sheet(
    name,
    [head(['Fecha', 'Ticker', 'Tipo', 'Acciones', 'Precio', 'Comisiones', 'Cambio', 'Importe €', 'Ret. España', 'Ret. origen', 'Split', 'Bróker', 'Notas', 'Referencia del traspaso',
      'Divisa', 'ISIN', 'Nombre', IMPORT_FIELDS.dayOrder, IMPORT_FIELDS.sourceRef, IMPORT_FIELDS.lotRef, IMPORT_FIELDS.needsReview, IMPORT_FIELDS.source, IMPORT_FIELDS.symbol, IMPORT_FIELDS.kind, IMPORT_FIELDS.sector, IMPORT_FIELDS.instrumentNotes]), ...ops],
    [11, 10, 22, fit(10, operations.map((o) => o.shares)), fit(10, operations.map((o) => o.price)), fit(11, operations.map((o) => o.fees)),
      fit(9, operations.map((o) => o.fxRate)), 13, 11, 11, fit(7, operations.map((o) => o.splitRatio)), 12, 40, 28, 7, 14, 28, 13, 21, 22, 11, 8, 18, 18, 18, 28],
  );
}

/** Descarga el registro (las operaciones que se ven, con los filtros puestos) en un .xlsx de una hoja. */
export async function exportRegistro(operations: Operation[], instruments: readonly Instrument[]) {
  const { default: writeXlsxFile } = await import('write-excel-file/browser');
  await writeXlsxFile([registroSheet(operations, instruments)]).toFile(`registro-${localToday()}.xlsx`);
}

/** Descarga un .xlsx con una hoja por lista y las de la cartera. */
export async function exportExcel(views: WatchlistView[], cartera: { valuation: CarteraValuation; operations: Operation[]; instruments: readonly Instrument[] } | null) {
  const { default: writeXlsxFile } = await import('write-excel-file/browser');
  const used = new Set<string>();
  const sheets: Sheet<never>[] = views.map((v) => watchlistSheet(v, sheetName(v.list.name, used)));
  if (cartera?.operations.length) sheets.push(...carteraSheets(cartera.valuation, cartera.operations, cartera.instruments, used));
  await writeXlsxFile(sheets).toFile(`portfolio-tracker-${localToday()}.xlsx`);
}

/** Informe de la Renta de un año en Excel: resumen, ventas y rendimientos. */
export async function exportRenta(y: TaxYear, names: Map<string, string>) {
  const { default: writeXlsxFile } = await import('write-excel-file/browser');
  const nm = (t: string) => names.get(t) ?? t;
  const line = (label: string, v: number | null, style: object = {}): Row => [str(label, style), num(v, EUR, style)];
  const summary: Row[] = [
    head([`Renta ${y.year}`, 'Importe']),
    line('Ganancias patrimoniales', y.gains),
    line('Pérdidas patrimoniales', y.losses),
    line('Saldo de ganancias y pérdidas', y.gpBalance, { fontWeight: 'bold' }),
    ...(y.shortTermBalance !== 0 ? [line('Informativo: de un año o menos (base general, fuera de la cuota)', y.shortTermBalance)] : []),
    line('Rendimientos íntegros (dividendos y primas)', y.rcmGross),
    line('Gastos deducibles (comisiones)', -y.rcmFees),
    line('Saldo de rendimientos', y.rcmBalance, { fontWeight: 'bold' }),
    line('Compensación entre saldos', y.crossCompensation),
    line('Pérdidas de años anteriores compensadas', -y.carriedUsed.reduce((s, c) => s + c.amount, 0)),
    line('Base imponible del ahorro', y.taxBase, BOLD),
    line('Cuota estimada', y.taxEstimate),
    line('Retenciones en España', y.withholdingEs),
    line('  de ellas estimadas al 19 % (bróker español)', y.withholdingEsEstimated),
    line('Deducción por doble imposición (estimada)', y.foreignDeduction),
    line('Resultado estimado (+ a pagar / − a devolver)', y.balanceEstimate, BOLD),
    line('Informativo: pérdidas aplazadas por la regla de recompra', y.deferred),
    line('Informativo: pérdidas aplazadas antes que se integran (ya incluidas)', y.released),
    ...y.carriedPending.map((c) => line(`${c.kind === 'rcm' ? 'Saldo negativo de RCM' : 'Pérdidas'} de ${c.year} pendientes de compensar`, c.amount)),
  ];
  const sales: Row[] = [
    head(['Valor', 'Ticker', 'Fecha venta', 'Acciones', 'Transmisión', 'Adquisición', 'Resultado', 'Aplazada', 'Computable', 'Fechas de compra']),
    ...y.sales.map((s) => [
      str(nm(s.ticker)),
      str(s.ticker),
      date(s.date),
      num(s.shares, sharesFormat(s.shares)),
      num(s.proceedsEur, EUR),
      num(s.taxCostEur, EUR),
      num(s.taxGainEur, EUR),
      num(s.deferredLossEur || null, EUR),
      num(s.computableEur, EUR),
      str([...new Set(s.matches.map((m) => m.buyDate))].join(', ')),
    ]),
    ...y.rights.map((r) => [
      str(nm(r.ticker)), str(r.ticker), date(r.date), str('Venta de derechos'), num(r.grossEur, EUR), num(r.feesEur, EUR),
      num(r.gainEur, EUR), str(''), num(r.gainEur, EUR), str(''),
    ]),
  ];
  const rcm: Row[] = [
    head(['Valor', 'Ticker', 'Fecha', 'Tipo', 'Bruto', 'Comisiones', 'Ret. España', 'Estimada', 'Ret. origen', 'Rendimiento']),
    ...y.rcmLines.map(({ item: i, grossEur, withholdingEs, estimated }) => [
      str(nm(i.ticker)),
      str(i.ticker),
      date(i.date),
      str(OPERATION_LABELS[i.type]),
      num(grossEur, EUR),
      num(i.feesEur || null, EUR),
      num(withholdingEs, EUR),
      str(estimated ? 'Sí' : ''),
      num(i.withholdingForeign, EUR),
      num(i.rcmEur, EUR),
    ]),
  ];
  await writeXlsxFile([
    sheet('Resumen', summary, [48, 14]),
    sheet('Ganancias y pérdidas', sales, [28, 10, 12, sharesWidth(y.sales.map((s) => s.shares)), 13, 13, 13, 12, 13, 30]),
    sheet('Dividendos', rcm, [28, 10, 12, 20, 12, 11, 12, 9, 12, 13]),
  ]).toFile(`renta-${y.year}.xlsx`);
}

export interface ReadSheet {
  name: string;
  data: InCell[][];
}

/** El .xlsx con sus celdas de error («#N/A») como texto: la librería las lee como vacías, y vacía es otra cosa. */
async function withErrorsAsText(file: File): Promise<File> {
  const { strFromU8, strToU8, unzipSync, zipSync } = await import('fflate');
  try {
    const parts = unzipSync(new Uint8Array(await file.arrayBuffer()));
    let found = false;
    for (const name of Object.keys(parts)) {
      if (!/worksheets\/[^/]+\.xml$/.test(name)) continue;
      const xml = strFromU8(parts[name]!, true);
      const marked = xml.replace(/(<(?:\w+:)?c\s(?:[^>]*\s)?t=)(["'])e\2/g, '$1$2str$2');
      if (marked === xml) continue;
      parts[name] = strToU8(marked, true);
      found = true;
    }
    return found ? new File([zipSync(parts, { level: 0 }) as Uint8Array<ArrayBuffer>], file.name) : file;
  } catch {
    return file; // No es un .xlsx: lo dice quien lo lee.
  }
}

/** Lee un .xlsx (todas las hojas) o un .csv/.txt (una hoja). Con `errors`, las celdas de error llegan con su texto. */
export async function readSpreadsheet(file: File, { errors = false } = {}): Promise<ReadSheet[]> {
  if (/\.(csv|txt|tsv)$/i.test(file.name)) {
    return [{ name: file.name.replace(/\.[^.]+$/, ''), data: parseCsv(decodeCsv(await file.arrayBuffer())) }];
  }
  const { default: readXlsxFile } = await import('read-excel-file/browser');
  const sheets = await readXlsxFile(errors ? await withErrorsAsText(file) : file).catch(async () => {
    // Un Excel con contraseña y uno de los antiguos (.xls) empiezan igual, y no como un .xlsx.
    const start = new DataView(await file.slice(0, 4).arrayBuffer());
    if (start.byteLength === 4 && start.getUint32(0) === 0xd0cf11e0)
      throw new Error('Tiene contraseña o es un .xls antiguo: guárdalo como .xlsx sin contraseña.');
    // La librería lo dice en inglés («invalid zip data»).
    throw new Error('Este archivo no es un Excel .xlsx válido.');
  });
  return sheets.map((s) => ({ name: s.sheet, data: s.data as InCell[][] }));
}
