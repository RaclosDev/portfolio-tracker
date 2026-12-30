import {
  amountBoxes, applyInstrumentChange, asksCurrency, asksNegativeAmount, computeLedger, dateOrder, detectImportColumns, detectImportHeader, discoverImportInstruments, freeCurrencyColumns, IMPORT_FIELDS, importChanges, joinInstruments,
  importMappingProblems, importOperationType, importOptionsSchema, instrumentInputSchema,
  normalizeImportText, OWN_EXPORT_FIELDS, tickerFromSymbol, OPERATION_LABELS, OPERATION_TYPES, orderRows, previewImport, rememberedOptions, renewedTickers, sameOperations, separateInstrument, signedTypes, typeColumns,
  type CarteraView, type ImportField, type ImportInstrument, type ImportOptions, type OperationData, type OperationType, withKinds, withTransferKinds,
} from '@/shared';
import { brokerRule, detectImportFormat, formatBroker, formatChanges, formatColumns, formatInstruments, previewFormat, readImportFormat, type ImportFormat } from '@/shared/cartera/importFormats.ts';
import { useQueries, type UseQueryResult } from '@tanstack/react-query';
import { Fragment, useEffect, useMemo, useRef, useState } from 'react';
import { api, isUnconfirmed } from '../../api/client.ts';
import { useOperationMutations } from '../../api/hooks.ts';
import { Icon } from '../../components/Icon.tsx';
import { MOBILE, useMedia } from '../../lib/useMedia.ts';
import { Dialog } from '../../components/Dialog.tsx';
import { InfoTip } from '../../components/HoverInfo.tsx';
import { formError } from '../../components/feedback.tsx';
import { readSpreadsheet, type ReadSheet } from '../../lib/excel.ts';
import { toIsoDate } from '../../lib/importTable.ts';
import { avgPrice, money, qty, shortDate } from '../../lib/format.ts';
import { HIDDEN, isPrivate, privateText } from '../../lib/privacy.ts';
import { brokerNames, knownBroker } from './knownBroker.ts';
import { interpret } from './importSetup.ts';
import { linkedChange, nextLinks, readImportLinks, saveImportLinks } from './importLinks.ts';
import { SymbolPicker } from '../items/SymbolPicker.tsx';

const fields = Object.keys(IMPORT_FIELDS) as ImportField[];
const PAGE_SIZE = 50;
/** Una celda del archivo como texto: las fechas de Excel, como en el resto de la app. */
const cellText = (v: ReadSheet['data'][number][number] | undefined) => v instanceof Date ? shortDate(toIsoDate(v)) : String(v ?? '—');
/** Columnas con cantidades o importes tuyos: el modo privado también las tapa en los datos sin procesar del archivo. */
const OWN_AMOUNTS: ImportField[] = ['shares', 'amount', 'fees', 'withholdingEs', 'withholdingForeign'];
/** Las que dicen si el importe lleva dentro las comisiones. */
const AMOUNT_COLUMNS: ImportField[] = ['shares', 'price', 'amount', 'fees'];
const amountColumn = (index: number, columns: ImportOptions['columns']) => {
  const field = fields.find((f) => columns[f] === index);
  return !field || OWN_AMOUNTS.includes(field);
};
/** La celda; en privado, sin la cifra si es una cantidad o un importe (o un número de una columna sin asignar). */
const fileCell = (v: ReadSheet['data'][number][number] | undefined, index: number, columns: ImportOptions['columns']) =>
  isPrivate() && !(v instanceof Date) && /\d/.test(String(v ?? '')) && amountColumn(index, columns) ? HIDDEN : cellText(v);
const rowKey = (r: { key?: number; line: number }) => r.key ?? r.line;
const rowError = (e: string) =>
  isPrivate() && OWN_AMOUNTS.some((f) => e.startsWith(`${IMPORT_FIELDS[f]}: `)) ? e.replace(/«[^»]*»/, `«${HIDDEN}»`) : e;
/** Errores que se arreglan eligiendo el orden de la fecha o el separador decimal. */
const FORMAT_ERROR = /ambigu|no es un número|Fecha no reconocida/;
/** Las que se pueden elegir cuando el archivo no dice la suya. */
const CURRENCIES = ['EUR', 'USD', 'GBP', 'CHF', 'JPY', 'CAD', 'AUD', 'SEK', 'NOK', 'DKK', 'PLN', 'HKD'];
const templateKey = (header: ReadSheet['data'][number]) => `portfolio-import-v1:${JSON.stringify(header.map(normalizeImportText))}`;
function initialOptions(header: ReadSheet['data'][number]): { options: ImportOptions; restored: boolean } {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(templateKey(header)) ?? 'null');
    const saved = importOptionsSchema.safeParse(raw);
    if (saved.success && Object.values(saved.data.columns).every((i) => i < header.length)) return { options: rememberedOptions(saved.data), restored: true };
  } catch { /* El navegador puede impedir el almacenamiento local. */ }
  const columns = detectImportColumns(header);
  return { options: importOptionsSchema.parse({ columns, amountCurrency: columns.amount != null && /eur|€/i.test(String(header[columns.amount])) ? 'EUR' : undefined }), restored: false };
}

/** Días de cambio que admite el servidor en una petición. */
const FX_DAYS = 400;
const joinFx = (all: UseQueryResult<Record<string, number>>[]) => ({
  data: all.map((q) => q.data),
  loading: all.some((q) => q.isFetching),
  failed: all.some((q) => q.isError && !q.isFetching),
  retry: () => { for (const q of all) if (q.isError) void q.refetch(); },
});

export function CarteraImportDialog({ view, onClose }: { view: CarteraView; onClose: () => void }) {
  const { importCartera } = useOperationMutations();
  const [fileName, setFileName] = useState('');
  const [sheets, setSheets] = useState<ReadSheet[]>([]);
  const [sheetIndex, setSheetIndex] = useState(0);
  const [headerIndex, setHeaderIndex] = useState(0);
  const [options, setOptions] = useState<ImportOptions>(() => importOptionsSchema.parse({ columns: {} }));
  const [restored, setRestored] = useState(false);
  /** El formato conocido del archivo. Con las columnas cambiadas a mano (`options.manual`) no se usa. */
  const [detectedFormat, setDetectedFormat] = useState<ImportFormat | null>(null);
  const format = options.manual ? null : detectedFormat;
  const brokerOf = (f: ImportFormat) => formatBroker(f, view.operations.map((o) => o.broker));
  const [remember, setRemember] = useState(true);
  const [step, setStep] = useState<'columns' | 'preview'>('columns');
  const [overrides, setOverrides] = useState<Record<string, Partial<ImportInstrument>>>({});
  const [excluded, setExcluded] = useState<Set<number>>(new Set());
  /** Filas en duda que se han marcado: sí son la compra o la venta que parecen. */
  const [accepted, setAccepted] = useState<ReadonlySet<number>>(new Set());
  const [allowDuplicates, setAllowDuplicates] = useState(false);
  /** Repetidas marcadas una a una, sin añadir las demás. */
  const [repeated, setRepeated] = useState<ReadonlySet<number>>(new Set());
  const [page, setPage] = useState(0);
  const [mappingOpen, setMappingOpen] = useState(false);
  /** Sin tocar, se abre solo si algo no se ha podido leer. */
  const [formatOpen, setFormatOpen] = useState<boolean | null>(null);
  /** Igual, si hay algo que revisar en un valor. */
  const [valuesOpen, setValuesOpen] = useState<boolean | null>(null);
  const mobile = useMedia(MOBILE);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [done, setDone] = useState<string | null>(null);
  const loadId = useRef(0);
  const stepLabel = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    stepLabel.current?.focus({ preventScroll: true });
    stepLabel.current?.closest('.dialog__body')?.scrollTo(0, 0);
  }, [step]);
  /** Al terminar o fallar desaparece o se desactiva el botón pulsado: el foco pasa al resultado. */
  const result = useRef<HTMLParagraphElement>(null);
  useEffect(() => {
    if (document.activeElement === document.body || done) result.current?.focus({ preventScroll: !!done });
  }, [done, error]);
  const rows = useMemo(() => { const data = sheets[sheetIndex]?.data ?? []; return format ? data : orderRows(data, headerIndex); }, [sheets, sheetIndex, headerIndex, format]);
  const header = useMemo(() => rows[headerIndex] ?? [], [rows, headerIndex]);
  const patch = (next: Partial<ImportOptions>) => {
    setOptions((o) => ({ ...o, ...next }));
    // Lo marcado valía para lo que decía entonces cada fila.
    if (Object.keys(next).some((k) => k !== 'defaultBroker')) { setAccepted(new Set()); setRepeated(new Set()); }
  };
  /** `at`: la fila de títulos elegida a mano. */
  const configure = (sheet: ReadSheet, at?: number) => {
    const found = detectImportFormat(sheet.data), known = found && (at == null || at === found.headerIndex) ? found.format : null;
    const index = at ?? found?.headerIndex ?? detectImportHeader(sheet.data);
    const detected = initialOptions(sheet.data[index] ?? []);
    // Con un formato conocido, lo recordado solo cuenta si las columnas se cambiaron a mano; si no, solo queda el bróker.
    if (known && !detected.options.manual) detected.options = importOptionsSchema.parse({ columns: formatColumns(known, sheet.data[index] ?? []), defaultBroker: detected.options.defaultBroker, numberFormat: detected.restored ? detected.options.numberFormat : 'auto' });
    else detected.options.manual &&= !!known;
    if (known) detected.options.defaultBroker ||= brokerOf(known);
    setDetectedFormat(known);
    const direct = !!known && !detected.options.manual;
    const body = orderRows(sheet.data, index).slice(index + 1);
    if (!direct) interpret(sheet, index, body, detected);
    setMappingOpen(false); setValuesOpen(null);
    setHeaderIndex(index); setOptions(detected.options); setRestored(detected.restored);
    setOverrides({}); setExcluded(new Set()); setAccepted(new Set()); setAllowDuplicates(false); setRepeated(new Set()); setPage(0);
    // Sin nada que preguntar, directo a la vista previa.
    setStep(direct && !known.asksType ? 'preview' : 'columns');
  };
  const load = async (file: File) => {
    const requestId = ++loadId.current;
    setLoading(true); setError(null); setDone(null); setSheets([]);
    try {
      if (!/\.(xlsx|csv|tsv)$/i.test(file.name)) throw new Error('Usa un archivo .xlsx, .csv o .tsv. Si tienes un .xls antiguo, guárdalo como .xlsx.');
      if (file.size > 10 * 1024 * 1024) throw new Error('El archivo supera 10 MB. Exporta un periodo más corto.');
      const loaded = (await readSpreadsheet(file)).filter((s) => s.data.some((r) => r.some((v) => v != null && String(v).trim())));
      if (requestId !== loadId.current) return;
      if (!loaded.length) throw new Error('El archivo está vacío.');
      if (loaded.some((s) => s.data.length > 20_050 || s.data.some((r) => r.length > 150))) throw new Error('Usa hojas de hasta 20.000 operaciones y 150 columnas.');
      // Del extracto de eToro, la hoja de movimientos: lleva también lo que sigue abierto.
      const score = (s: ReadSheet) => detectImportFormat(s.data) ? (/activity|actividad/i.test(s.name) ? 200 : 100) : Object.keys(detectImportColumns(s.data[detectImportHeader(s.data)] ?? [])).length;
      const best = loaded.reduce((a, s, i) => score(s) > score(loaded[a]!) ? i : a, 0);
      setSheets(loaded); setSheetIndex(best); setFileName(file.name); configure(loaded[best]!);
    } catch (err) { if (requestId === loadId.current) setError(formError(err, 'No se pudo leer el archivo.')); }
    finally { if (requestId === loadId.current) setLoading(false); }
  };
  const read = useMemo(() => format && readImportFormat(format, rows, headerIndex, options), [format, rows, headerIndex, options]);
  const plainInstruments = useMemo(() => read ? formatInstruments(read, view.instruments) : discoverImportInstruments(rows.slice(headerIndex + 1), options, view.instruments, header), [read, rows, header, headerIndex, options, view.instruments]);
  // Los formatos de un bróker llaman igual a cada valor.
  const linkSource = `${detectedFormat ? detectedFormat.name.split(',')[0]! : templateKey(header)}|${normalizeImportText(options.defaultBroker)}`;
  // `sheets`: con otro archivo se vuelve a leer.
  const links = useMemo(() => sheets.length ? readImportLinks(linkSource) : {}, [sheets, linkSource]);
  const changes = useMemo(() => read ? formatChanges(read) : importChanges(rows, headerIndex, options), [read, rows, headerIndex, options]);
  const instruments = useMemo(() => joinInstruments(plainInstruments.map((i) => applyInstrumentChange(i, overrides[i.key] ?? linkedChange(links, i.key, view.instruments, view.operations))), changes, view.instruments, view.operations, options.defaultBroker),
    [plainInstruments, overrides, links, changes, view.instruments, view.operations, options.defaultBroker]);
  const saved = (ticker: string) => view.instruments.some((k) => k.ticker === ticker);
  /** Los datos de un valor unido a otro son los del otro. */
  const changeData = (i: ImportInstrument, change: Partial<ImportInstrument>) => { changeInstrument(i.joined ?? i.key, change); };
  const changeInstrument = (key: string, change: Partial<ImportInstrument>) => {
    setOverrides((all) => ({ ...all, [key]: { ...(all[key] ?? linkedChange(links, key, view.instruments, view.operations)), ...change } }));
  };
  const unknownTypes = useMemo(() => {
    if (format || options.columns.type == null) return [];
    const values = new Map<string, string>();
    for (const row of rows.slice(headerIndex + 1)) {
      if (row.every((v) => v == null || String(v).trim() === '')) continue;
      const raw = row[options.columns.type];
      if (!importOperationType(raw, { ...options, typeMap: {} })) values.set(normalizeImportText(raw), String(raw ?? '').trim() || '(vacío)');
    }
    return [...values];
  }, [format, rows, headerIndex, options]);
  /** Sin columna de tipo y con signos mezclados, cada fila es compra o venta según el suyo. */
  const bySign = useMemo(() => !format && signedTypes(rows.slice(headerIndex + 1), options) != null, [format, rows, headerIndex, options]);
  const typeHeaders = useMemo(() => format || options.columns.type != null ? [] : typeColumns(rows.slice(headerIndex + 1), options.columns)
    .map((i) => String(rows[headerIndex]?.[i] ?? `columna ${i + 1}`)), [format, rows, headerIndex, options]);
  const currencyAsked = useMemo(() => !format && asksCurrency(header, rows.slice(headerIndex + 1), { ...options, currencyChosen: false }, view.instruments), [format, rows, header, headerIndex, options, view.instruments]);
  const negativeAsked = useMemo(() => !format && asksNegativeAmount(rows.slice(headerIndex + 1), options), [format, rows, headerIndex, options]);
  const askType = !!format?.asksType && options.defaultType !== 'buy' && options.defaultType !== 'sell';
  const mappingProblems = format ? (askType ? ['Indica si son compras o ventas.'] : []) : importMappingProblems(options, bySign, typeHeaders, currencyAsked && !options.currencyChosen, negativeAsked && !options.negativeAmount);
  const unresolvedTypes = unknownTypes.filter(([key]) => !options.typeMap[key]);
  const asRead = useMemo(() => read ? previewFormat(read, instruments, accepted, undefined, options.defaultBroker) : previewImport(rows, headerIndex, options, instruments, accepted), [read, rows, headerIndex, options, instruments, accepted]);
  // El cambio que no trae el archivo se pide para todos sus días a la vez, por divisa.
  const fxDays = useMemo(() => {
    const days = new Map<string, Set<string>>();
    for (const r of asRead) for (const m of r.missingFx ? [r.missingFx, ...r.moreFx ?? []] : []) days.set(m.currency, (days.get(m.currency) ?? new Set()).add(m.date));
    return [...days].flatMap(([currency, all]) => {
      const sorted = [...all].sort();
      return Array.from({ length: Math.ceil(sorted.length / FX_DAYS) }, (_, i) => ({ currency, dates: sorted.slice(i * FX_DAYS, (i + 1) * FX_DAYS) }));
    });
  }, [asRead]);
  const fx = useQueries({
    queries: fxDays.map(({ currency, dates }) => ({ queryKey: ['fx', 'days', currency, dates], queryFn: () => api.fxDays(currency, dates), enabled: step === 'preview', staleTime: 60 * 60_000, retry: false, networkMode: 'always' as const })),
    combine: joinFx,
  });
  const preview = useMemo(() => {
    if (!fx.data.some(Boolean)) return asRead;
    const rates = new Map(fxDays.flatMap(({ currency }, i) => Object.entries(fx.data[i] ?? {}).map(([date, rate]) => [`${currency} ${date}`, rate] as const)));
    const dayFx = (currency: string, date: string) => rates.get(`${currency} ${date}`);
    return read ? previewFormat(read, instruments, accepted, dayFx, options.defaultBroker) : previewImport(rows, headerIndex, options, instruments, accepted, dayFx);
  }, [asRead, read, fx.data, fxDays, rows, headerIndex, options, instruments, accepted]);
  /** El bróker que ha puesto la app y no la persona: no distingue una operación de otra ya apuntada sin él o con otro nombre. */
  const ownBroker = detectedFormat && options.defaultBroker === brokerOf(detectedFormat) ? options.defaultBroker : null;
  const reviewed = useMemo(() => {
    const same = sameOperations(preview, { registered: view.operations, existing: view.instruments, incoming: instruments, sameBroker: brokerRule(ownBroker) });
    const nameOf = brokerNames(view.operations.flatMap((o) => o.broker ?? []));
    // Después de buscar las repetidas, que comparan el bróker tal como viene.
    const named = (o: OperationData | undefined) => o?.broker ? { ...o, broker: nameOf(o.broker) } : o;
    return preview.map((r) => {
      const asked = same.asked.get(r);
      let row = r;
      if (asked) {
        const doubt = [r.doubt, asked].filter(Boolean).join(' ');
        row = accepted.has(rowKey(r)) ? { ...r, doubt } : { ...r, doubt, operation: undefined, errors: [doubt, ...r.errors.filter((e) => e !== r.doubt)] };
      }
      const duplicate = same.has(r);
      const selected = !row.skipped && !row.errors.length && !excluded.has(rowKey(row)) && (!duplicate || allowDuplicates || repeated.has(rowKey(row)));
      if (row.operation && selected) same.add(row.operation);
      return { ...row, proposed: named(row.proposed), operation: named(row.operation), duplicate, selected };
    });
  }, [preview, ownBroker, view.operations, view.instruments, instruments, excluded, accepted, allowDuplicates, repeated]);
  // Primero las que fallan, luego las que se añaden y al final las que ya están: lo nuevo podía quedar varias páginas más atrás. Una apartada no se mueve al marcarla.
  const shown = useMemo(() => {
    const first = (r: (typeof reviewed)[number]) => r.duplicate ? 0 : r.errors.length > 0 || r.doubt ? 2 : Number(!r.skipped);
    return [...reviewed].sort((a, b) => first(b) - first(a));
  }, [reviewed]);
  /** Los avisos que se repiten en varias filas: se pueden marcar todas a la vez. */
  const sameDoubts = useMemo(() => {
    const lines = new Map<string, number[]>();
    for (const r of reviewed) if (r.doubt && r.proposed && (!r.duplicate || allowDuplicates)) lines.set(r.doubt, [...(lines.get(r.doubt) ?? []), rowKey(r)]);
    return [...lines].filter(([, l]) => l.length > 1);
  }, [reviewed, allowDuplicates]);
  const accept = (lines: number[], checked: boolean) => setAccepted((prev) => {
    const next = new Set(prev);
    for (const line of lines) if (checked) next.add(line); else next.delete(line);
    return next;
  });
  const additions = useMemo(() => reviewed.flatMap((r) => r.selected && r.operation ? [r.operation] : []), [reviewed]);
  // Una repetida que además está en duda ya se apuntó: no es un error.
  const failed = (r: (typeof reviewed)[number]) => r.errors.length > 0 && !(r.duplicate && r.proposed);
  const invalid = reviewed.filter(failed).length;
  const duplicateCount = reviewed.filter((r) => r.duplicate).length;
  const ignored = reviewed.filter((r) => !r.selected && !failed(r)).length;
  const activeTickers = new Set(additions.map((o) => o.ticker));
  const usedInstruments = [...new Map(instruments.filter((i) => activeTickers.has(i.ticker)).map((i) => [i.ticker, i])).values()];
  const instrumentProblems = usedInstruments.flatMap((i) => {
    const known = view.instruments.find((k) => k.ticker === i.ticker);
    if (known && (known.currency !== i.currency || (known.isin && i.isin && known.isin !== i.isin && !i.renewed))) return [`${i.ticker}: la divisa o el ISIN no coincide con el valor guardado.`];
    if (instruments.some((other) => other.ticker === i.ticker && (other.currency !== i.currency || other.isin !== i.isin))) return [`${i.ticker}: has vinculado datos diferentes al mismo identificador.`];
    return [];
  });
  const combined = useMemo(() => {
    const firstId = view.operations.reduce((max, o) => Math.max(max, o.id), 0) + 1;
    return computeLedger([...view.operations, ...additions.map((o, i) => ({ ...o, id: firstId + i }))],
      withKinds([...view.instruments, ...instruments.filter((i) => !view.instruments.some((k) => k.ticker === i.ticker))], view.quotes));
  }, [view.operations, view.instruments, view.quotes, additions, instruments]);
  /** Como sale en la lista. */
  const named = (ticker: string) => { const name = instruments.find((i) => i.ticker === ticker)?.name; return name && name !== ticker ? `${name} · ${ticker}` : ticker; };
  const issues = [...instrumentProblems, ...combined.issues.map((i) => `${named(i.ticker)} · ${i.date}: ${privateText(i.message)}`)];
  const ready = additions.length > 0 && additions.length <= 20_000 && usedInstruments.length <= 500 && issues.length === 0 && mappingProblems.length === 0;
  const busy = loading || importCartera.isPending;
  const canSubmit = ready && !busy && !fx.loading;
  const pages = Math.max(1, Math.ceil(reviewed.length / PAGE_SIZE));
  const submit = async () => {
    if (!canSubmit) return;
    setError(null);
    // Antes de enviarlo: si se corta la respuesta, puede haberse guardado.
    if (remember) try { saveImportLinks(linkSource, nextLinks(links, plainInstruments, instruments, preview.flatMap((r) => r.proposed ?? []), view.operations)); } catch { /* Se dice abajo, con el formato. */ }
    try {
      const renewed = renewedTickers(instruments, view.instruments, view.operations);
      // El que estrena ISIN va aunque no traiga operaciones; si el del archivo es el viejo, se queda el guardado.
      const sent = [...usedInstruments, ...instruments.filter((i, n) => renewed.includes(i.ticker) && !activeTickers.has(i.ticker) && instruments.findIndex((o) => o.ticker === i.ticker) === n)]
        .map((i) => i.renewed && !renewed.includes(i.ticker) ? { ...i, isin: view.instruments.find((k) => k.ticker === i.ticker)?.isin ?? i.isin } : i);
      const res = await importCartera.mutateAsync({ operations: additions, instruments: withTransferKinds(sent, additions).map((i) => instrumentInputSchema.parse(i)), ...(renewed.length ? { renewed } : {}), allowDuplicates: allowDuplicates || reviewed.some((r) => r.selected && r.duplicate) });
      let storageNote = '';
      if (remember) {
        try { localStorage.setItem(templateKey(header), JSON.stringify(rememberedOptions(options))); }
        catch { storageNote = ' El navegador no ha permitido recordar el formato.'; }
      }
      const skipped = ignored + invalid + res.skipped;
      setDone(`${res.imported === 1 ? 'Añadida 1 operación' : `Añadidas ${res.imported} operaciones`}. ${skipped} ${skipped === 1 ? 'fila omitida' : 'filas omitidas'}.${res.savedTo ? ' Se ha guardado una copia de la cartera anterior en Ajustes → Copias.' : ''}${storageNote}`);
    } catch (err) {
      // Puede haberse guardado: con la casilla puesta, repetirlo lo añadía todo otra vez.
      if (isUnconfirmed(err)) { setAllowDuplicates(false); setRepeated(new Set()); }
      setError(formError(err, 'No se pudo importar.', true));
    }
  };

  const valuesToReview = instrumentProblems.length > 0 || instruments.some((i) => !i.ticker || !!i.problem || !instrumentInputSchema.safeParse(i).success);
  const status = (r: (typeof reviewed)[number]) => r.errors.length ? <>{r.errors.map((e) => <div key={e}>{rowError(e)}</div>)}{r.duplicate && <div>Posible duplicada</div>}</> : r.skipped ? r.why ?? 'Tipo excluido' : r.duplicate ? 'Posible duplicada' : r.selected ? 'Se añadirá' : 'Excluida';
  const pick = (r: (typeof reviewed)[number]) => (
    <input type="checkbox" aria-label={`Añadir fila ${r.line}`} checked={r.selected} disabled={busy || r.skipped || !r.proposed}
      onChange={(e) => {
        const { checked } = e.target;
        if (r.duplicate) setRepeated((prev) => { const next = new Set(prev); if (checked) next.add(rowKey(r)); else next.delete(rowKey(r)); return next; });
        if (r.doubt) accept([rowKey(r)], checked);
        else if (checked || !r.duplicate || allowDuplicates) setExcluded((prev) => { const next = new Set(prev); if (checked) next.delete(rowKey(r)); else next.add(rowKey(r)); return next; });
      }} />
  );
  const detail = (r: (typeof reviewed)[number]) => (
                <details><summary>Ver detalle</summary>
                  {r.proposed && <>
                    <strong>Operación interpretada</strong>
                    <div>Divisa: {usedInstruments.find((i) => i.ticker === r.proposed?.ticker)?.currency ?? instruments.find((i) => i.ticker === r.proposed?.ticker)?.currency}</div>
                    <div>Cambio por 1 €: {qty(r.proposed.fxRate)}{r.fxFrom === 'day' ? ' (el de ese día)' : r.fxFrom === 'amount' ? ' (según el importe)' : ''}</div>
                    <div>Comisiones (divisa del valor): {qty(r.proposed.fees)}</div>
                    <div>Retención España: {money(r.proposed.withholdingEs ?? 0, 'EUR', 2)}</div>
                    <div>Retención origen: {money(r.proposed.withholdingForeign ?? 0, 'EUR', 2)}</div>
                    {r.proposed.splitRatio != null && <div>Ratio del split: {qty(r.proposed.splitRatio)}</div>}
                  </>}
                  <strong>Datos del archivo</strong>{(rows[r.header ?? headerIndex] ?? header).map((h, index) => <div key={index}><strong>{String(h ?? index + 1)}:</strong> {fileCell(rows[r.line - 1]?.[index], index, (r.header ?? headerIndex) === headerIndex ? options.columns : {})}</div>)}
                </details>
  );

  const stepNumber = step === 'preview' ? 2 : sheets.length > 0 ? 1 : 0;

  return (
    <Dialog title="Importar operaciones" onClose={() => { if (!busy) onClose(); }} dirty={sheets.length > 0 && !done} busy={importCartera.isPending} wide className="dialog--xl portfolio-import"
      footer={<>
        {step === 'preview' && !done && <button className="btn" type="button" disabled={busy} onClick={() => { setStep('columns'); }}>Volver</button>}
        <span className="spacer" />{(step === 'columns' || done) && <button className="btn" type="button" onClick={onClose} disabled={busy}>{done ? 'Cerrar' : 'Cancelar'}</button>}
        {!done && sheets.length > 0 && (step === 'columns'
          ? <button className="btn btn--primary" type="button" disabled={busy || mappingProblems.length > 0 || unresolvedTypes.length > 0} onClick={() => { setStep('preview'); setPage(0); }}>Ver vista previa</button>
          : <button className="btn btn--primary" type="button" disabled={!canSubmit} onClick={() => void submit()}>{importCartera.isPending ? 'Añadiendo…' : additions.length === 0 ? 'Añadir' : additions.length === 1 ? 'Añadir 1 operación' : `Añadir ${additions.length} operaciones`}</button>)}
      </>}>
      {error && <p className="error-box" role="alert" ref={result} tabIndex={-1}>{error}</p>}
      {done ? <p className="import-done" role="status" ref={result} tabIndex={-1}><Icon name="check" size={20} />{done}</p> : <>
        <p className="small" ref={stepLabel} tabIndex={-1}>{['Archivo', 'Columnas', 'Vista previa'].map((label, i) => <Fragment key={label}>{i > 0 && ' → '}{i === stepNumber ? <strong aria-current="step">{i + 1}. {label}</strong> : `${i + 1}. ${label}`}</Fragment>)}</p>
        {step === 'columns' && <>
          <div className="field field--wide"><div className="info-head"><span className="label">Excel o CSV</span><InfoTip label="Qué archivo vale">El historial de operaciones de tu bróker, con una fila por operación ejecutada y hasta 20.000 por hoja. No valen las órdenes pendientes ni los extractos en PDF. Lo que ya tienes guardado se conserva.</InfoTip></div>
            <label className={`btn file-btn${sheets.length ? '' : ' btn--primary'}`}>{fileName && sheets.length > 0 ? <><span className="file-btn__name">{fileName}</span> · Cambiar</> : 'Elegir archivo'}
            <input id="cartera-file" className="sr-only" type="file" accept=".xlsx,.csv,.tsv" disabled={busy} onChange={(e) => { const file = e.target.files?.[0]; if (file) void load(file); e.target.value = ''; }} /></label>
          </div>
          {loading && <p role="status">Leyendo el archivo…</p>}
          {sheets.length > 0 && <>
            {format ? <p className="small">Formato: {format.name}</p> : restored && <p className="small">Formato de la última vez</p>}
            {!format && detectedFormat && <button type="button" className="btn btn--small" style={{ marginBottom: 12 }} onClick={() => patch({ manual: false, columns: formatColumns(detectedFormat, header) })}>Usar el formato de {detectedFormat.name}</button>}
            <div className="grid-3">
              {sheets.length > 1 && <div className="field"><label htmlFor="import-sheet">Hoja</label><select id="import-sheet" className="select" value={sheetIndex} onChange={(e) => { const i = Number(e.target.value); setSheetIndex(i); configure(sheets[i]!); }}>{sheets.map((s, i) => <option key={i} value={i}>{s.name}</option>)}</select></div>}
              <div className="field"><label htmlFor="import-broker">Bróker si no viene en el archivo</label><input id="import-broker" maxLength={40} value={options.defaultBroker} onChange={(e) => patch({ defaultBroker: e.target.value })}
                onBlur={() => patch({ defaultBroker: knownBroker(options.defaultBroker, view.operations.flatMap((o) => o.broker ?? [])) })} placeholder="Opcional" /></div>
              {(format ? format.asksType : options.columns.type == null) && <div className="field"><label htmlFor="import-type">Todas las filas son…</label><select id="import-type" className="select" value={bySign ? '' : options.defaultType ?? ''} onChange={(e) => patch({ defaultType: (e.target.value || undefined) as OperationType | undefined })}><option value="">{bySign ? 'Compra o venta, según el signo' : 'Elige el tipo de operación'}</option>{OPERATION_TYPES.filter((t) => format ? t === 'buy' || t === 'sell' : !bySign || (t !== 'buy' && t !== 'sell')).map((t) => <option key={t} value={t}>{OPERATION_LABELS[t]}</option>)}</select></div>}
              {!format && options.columns.amount != null && <div className="field"><label htmlFor="import-amount-currency">La columna de importe está en… *</label><select id="import-amount-currency" className="select" value={options.amountCurrency ?? ''} onChange={(e) => patch({ amountCurrency: (e.target.value || undefined) as ImportOptions['amountCurrency'] })}><option value="">Indica la divisa del importe</option><option value="EUR">Euros</option><option value="instrument">La divisa de cada valor</option></select></div>}
              {negativeAsked && <div className="field"><label htmlFor="import-negative">Un importe negativo es… *</label><select id="import-negative" className="select" value={options.negativeAmount ?? ''} onChange={(e) => patch({ negativeAmount: (e.target.value || undefined) as ImportOptions['negativeAmount'] })}><option value="">Indica qué es</option><option value="buy">Una compra</option><option value="sell">Una venta</option></select></div>}
              {currencyAsked && <div className="field"><label htmlFor="import-prices-currency">Los precios están en… *</label><select id="import-prices-currency" className="select" value={options.currencyChosen ? options.defaultCurrency : ''} onChange={(e) => {
                const { value } = e.target;
                patch(/^\d+$/.test(value) ? { columns: { ...options.columns, currency: Number(value) } } : value ? { defaultCurrency: value, currencyChosen: true } : { currencyChosen: false });
              }}><option value="">Indica la divisa</option>{freeCurrencyColumns(header, rows.slice(headerIndex + 1), options.columns).map((i) => <option key={i} value={i}>La de la columna {i + 1}{header[i] ? `, «${String(header[i])}»` : ''}</option>)}{[...new Set([...CURRENCIES, ...(options.currencyChosen ? [options.defaultCurrency] : [])])].map((c) => <option key={c}>{c}</option>)}</select></div>}
            </div>
            <details className="import-columns" open={mappingOpen || mappingProblems.length > 0} onToggle={(e) => setMappingOpen(e.currentTarget.open)}><summary>{Object.keys(options.columns).length ? `${Object.keys(options.columns).length} columnas reconocidas` : 'No reconocemos las columnas: asígnalas'}</summary>
            <div className="import-mapping">{fields.filter((field) => options.columns[field] != null || !OWN_EXPORT_FIELDS.includes(field)).map((field) => <div className="field" key={field}>
              <label htmlFor={`column-${field}`}>{IMPORT_FIELDS[field]}{field === 'date' ? ' *' : ''}</label>
              <select id={`column-${field}`} className="select" value={options.columns[field] ?? ''} onChange={(e) => {
                const columns = { ...options.columns }; if (e.target.value === '') delete columns[field]; else columns[field] = Number(e.target.value);
                // Como al reconocerlas solas: si las Notas son el tipo, dejan de ser notas.
                if (field === 'type' && columns.type != null && columns.notes === columns.type) delete columns.notes;
                // Desde un formato conocido se parte de sus columnas, y lo demás se vuelve a mirar.
                if (format) {
                  const next = { restored: false, options: importOptionsSchema.parse({ columns, manual: true, defaultBroker: options.defaultBroker, dateFormat: options.dateFormat, numberFormat: options.numberFormat }) };
                  const kept = orderRows(rows, headerIndex);
                  interpret({ name: '', data: kept }, headerIndex, kept.slice(headerIndex + 1), next);
                  if (e.target.value === '') delete next.options.columns[field]; else next.options.columns[field] = Number(e.target.value);
                  setMappingOpen(true); patch(next.options); return;
                }
                const dates = columns.date;
                patch({ columns, ...(field === 'date' && dates != null ? { dateFormat: dateOrder(rows.slice(headerIndex + 1).map((r) => r[dates]), header[dates]) } : {}), ...(field === 'type' ? { typeMap: {} } : {}), ...(AMOUNT_COLUMNS.includes(field) ? amountBoxes(header, rows.slice(headerIndex + 1), { ...options, columns }) : {}) });
              }}><option value="">Sin asignar</option>{header.map((h, i) => <option key={i} value={i}>{i + 1}. {String(h ?? '(sin título)')}</option>)}</select>
              {options.columns[field] != null && <span className="field__help">Ej.: {rows.slice(headerIndex + 1, headerIndex + 4).map((r) => fileCell(r[options.columns[field]!], options.columns[field]!, options.columns)).join(' · ')}</span>}
            </div>)}</div></details>
            <details className="import-columns" open={formatOpen ?? preview.some((r) => r.errors.some((e) => FORMAT_ERROR.test(e)))} onToggle={(e) => setFormatOpen(e.currentTarget.open)}><summary>Cómo interpretar los datos</summary><div className="info-head"><strong>Divisas e importes</strong><InfoTip label="Divisas e importes">Precio y comisiones van en la divisa del valor; retenciones, en euros. El cambio debe ser el histórico: unidades de esa divisa por 1 €. Si falta el importe de una compra o venta, se calcula con cantidad, precio y comisiones.</InfoTip></div><div className="grid-3">
              <div className="field"><label htmlFor="import-header">Fila de títulos</label><input id="import-header" type="number" min="1" max={rows.length} value={headerIndex + 1} onChange={(e) => { const i = Number(e.target.value) - 1; if (Number.isInteger(i) && i >= 0 && i < rows.length) configure(sheets[sheetIndex]!, i); }} /></div>
              <div className="field"><label htmlFor="import-dates">Orden de las fechas</label><select id="import-dates" className="select" value={options.dateFormat} onChange={(e) => patch({ dateFormat: e.target.value as ImportOptions['dateFormat'] })}><option value="auto">Detectar y avisar si hay dudas</option><option value="dmy">Día / mes / año</option><option value="mdy">Mes / día / año</option></select></div>
              <div className="field"><label htmlFor="import-numbers">Separador decimal</label><select id="import-numbers" className="select" value={options.numberFormat} onChange={(e) => patch({ numberFormat: e.target.value as ImportOptions['numberFormat'] })}><option value="auto">Detectar y avisar si hay dudas</option><option value="comma">Coma: 1.234,56</option><option value="dot">Punto: 1,234.56</option></select></div>
              <div className="field"><label htmlFor="import-currency">Divisa si no viene en el archivo</label><input id="import-currency" maxLength={3} value={options.defaultCurrency} onChange={(e) => patch({ defaultCurrency: e.target.value.toUpperCase(), currencyChosen: true })} /></div>
            </div><div className="import-checks"><label><input type="checkbox" checked={remember} onChange={(e) => setRemember(e.target.checked)} /> Recordar este formato en este navegador</label></div></details>
            {!format && options.columns.amount != null && <div className="import-checks">
              <label><input type="checkbox" checked={options.amountIncludesFees} onChange={(e) => patch({ amountIncludesFees: e.target.checked })} /> El importe de compras y ventas ya incluye las comisiones</label>
              <label><input type="checkbox" checked={options.incomeIsNet} onChange={(e) => patch({ incomeIsNet: e.target.checked })} /> Los dividendos y otros cobros son netos: sumar las retenciones y comisiones indicadas para obtener el bruto</label>
            </div>}
            {unknownTypes.length > 0 && <><h3>Tipos que necesitan aclaración</h3><div className="import-mapping">{unknownTypes.map(([key, label], i) => <div className="field" key={key}>
              <label htmlFor={`unknown-type-${i}`}>«{label}» significa…</label><select id={`unknown-type-${i}`} className="select" value={options.typeMap[key] ?? ''} onChange={(e) => {
                const typeMap = { ...options.typeMap }; if (e.target.value) typeMap[key] = e.target.value as OperationType | 'skip'; else delete typeMap[key]; patch({ typeMap });
              }}><option value="">Elige una interpretación</option>{OPERATION_TYPES.map((t) => <option key={t} value={t}>{OPERATION_LABELS[t]}</option>)}<option value="skip">No importar estas filas</option></select>
            </div>)}</div></>}
            {mappingProblems.length > 0 && <ul className="error-box">{mappingProblems.map((p) => <li key={p}>{p}</li>)}</ul>}
          </>}
        </>}
        {step === 'preview' && <>
          <h3>Operaciones</h3>
          <p role="status">{reviewed.length === 0 ? 'El archivo no trae operaciones.' : [<strong key="ok">{additions.length} {additions.length === 1 ? 'correcta' : 'correctas'}</strong>, invalid > 0 && `${invalid} con errores`, ignored > 0 && `${ignored} ${ignored === 1 ? 'omitida' : 'omitidas'}`, duplicateCount > 0 && `${duplicateCount} ${duplicateCount === 1 ? 'posible duplicada' : 'posibles duplicadas'}`].filter(Boolean).map((part, i) => <Fragment key={i}>{i > 0 && ' · '}{part}</Fragment>)}</p>
          {fx.loading && <p role="status">Buscando el cambio de cada día…</p>}
          {fx.failed && <div className="error-box" role="alert"><p>No se ha podido consultar el cambio de cada día.</p><button type="button" className="btn" onClick={fx.retry}>Reintentar</button></div>}
          {duplicateCount > 0 && <label className="import-check"><input type="checkbox" checked={allowDuplicates} onChange={(e) => { setAllowDuplicates(e.target.checked); setRepeated(new Set()); }} /> Añadir también las coincidencias: confirmo que son operaciones distintas</label>}
          {sameDoubts.map(([doubt, lines]) => <label key={doubt} className="import-check"><input type="checkbox" disabled={busy} checked={lines.every((l) => accepted.has(l))} onChange={(e) => accept(lines, e.target.checked)} /><span>Marcar las {lines.length} filas con el mismo aviso: {doubt}</span></label>)}
          {mobile ? (
            <ul className="import-list">
              {shown.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE).map((r) => (
                <li key={rowKey(r)} className={r.selected || failed(r) ? undefined : 'row--out'}>
                  {pick(r)}
                  <span className="import-list__name">{instruments.find((i) => r.proposed ? i.ticker === r.proposed.ticker : i.key === r.label)?.name ?? r.label ?? 'Sin valor'}</span>
                  <strong className="num">{r.proposed ? money(r.proposed.amountEur, 'EUR', 2) : ''}</strong>
                  <span className="sub">{r.proposed ? `${OPERATION_LABELS[r.proposed.type]} · ${shortDate(r.proposed.date)}${r.doubt && r.proposed.shares != null ? ` · ${qty(r.proposed.shares)}` : ''}` : `Fila ${r.line}`}</span>
                  <div className={`import-row-result small${failed(r) ? ' error-text' : ''}`}>{(r.errors.length > 0 || !r.selected) && status(r)}{detail(r)}</div>
                </li>
              ))}
            </ul>
          ) : reviewed.length > 0 && (
            <div className="import-preview" tabIndex={0} role="region" aria-label="Vista previa de operaciones"><table className="wl-table cartera-table"><thead><tr><th>Añadir</th><th>Fila</th><th>Valor</th><th>Resultado</th><th>Fecha</th><th>Tipo</th><th>Cantidad</th><th>Precio</th><th>Importe (€)</th><th>Bróker</th></tr></thead>
            <tbody>{shown.slice(page * PAGE_SIZE, (page + 1) * PAGE_SIZE).map((r) => <tr key={rowKey(r)} className={failed(r) ? 'row--missing' : r.selected ? undefined : 'row--out'}>
              <td>{pick(r)}</td><td>{r.line}</td><td>{r.proposed?.ticker || r.label || 'Sin valor'}</td>
              <td className="import-row-result">{status(r)}
                {detail(r)}
              </td>
              <td>{r.proposed ? shortDate(r.proposed.date) : '—'}</td>
              <td>{r.proposed ? OPERATION_LABELS[r.proposed.type] : '—'}</td><td>{r.proposed?.shares != null ? qty(r.proposed.shares) : '—'}</td><td>{r.proposed?.price != null ? avgPrice(r.proposed.price) : '—'}</td>
              <td className="num">{r.proposed ? money(r.proposed.amountEur, 'EUR', 2) : '—'}</td><td>{r.proposed?.broker || '—'}</td></tr>)}</tbody></table></div>
          )}
          {pages > 1 && <div className="row-actions import-pagination"><button type="button" className="btn" disabled={page === 0} onClick={() => setPage((p) => p - 1)}>Anterior</button><span>Página {page + 1} de {pages} · {reviewed.length} filas</span><button type="button" className="btn" disabled={page + 1 >= pages} onClick={() => setPage((p) => p + 1)}>Siguiente</button></div>}
          {issues.length > 0 && <div className="error-box" role="alert"><strong>La cartera resultante necesita revisión:</strong><ul>{issues.slice(0, 20).map((issue, i) => <li key={i}>{issue}</li>)}</ul>{issues.length > 20 && <p>Y {issues.length - 20} incidencias más.</p>}</div>}
          {instruments.length > 0 && <><div className="info-head"><h3>Valores del archivo</h3><InfoTip label="Qué revisar en cada valor">Revisa identificadores y divisas. Un ISIN puede servir de identificador. La cotización es opcional: si no se encuentra, déjala vacía y sus operaciones se guardarán igualmente.</InfoTip></div>
          <details className="import-instruments" open={valuesOpen ?? valuesToReview} onToggle={(e) => setValuesOpen(e.currentTarget.open)}><summary>Revisar {instruments.length === 1 ? 'el valor y su cotización' : `${instruments.length} valores y sus cotizaciones`}</summary>
            {instruments.map((i, index) => <fieldset key={i.key} className="import-instrument"><legend>{(i.joined ? plainInstruments.find((o) => o.key === i.key)?.name : i.name) || i.key}</legend><div className="grid-3">
              <div className="field"><label htmlFor={`existing-${index}`}>Vincular a un valor de mi cartera</label><select id={`existing-${index}`} className="select" value={i.newIsin && !i.renewed && i.problem ? '?' : saved(i.ticker) ? i.ticker : i.joined ? `file:${i.joined}` : i.newIsin && i.renewed ? '=' : ''} onChange={(e) => {
                const { value } = e.target;
                if (value === '=') { changeInstrument(i.key, { renewed: true }); return; }
                if (value.startsWith('file:')) { setOverrides((all) => ({ ...all, [i.key]: { joins: value.slice(5) } })); return; }
                const known = view.instruments.find((k) => k.ticker === e.target.value);
                const own = plainInstruments.find((p) => p.key === i.key);
                if (known) changeInstrument(i.key, known); else setOverrides((all) => ({ ...all, [i.key]: { ...(own ? separateInstrument(own, [...view.instruments, ...instruments].map((k) => k.ticker)) : {}), joins: null } }));
              }}>{i.newIsin && !i.renewed && i.problem && <option value="?" disabled>Elige una opción</option>}<option value="">Valor nuevo</option>
                {i.newIsin && !saved(i.ticker) && <option value="=">El mismo valor, con ISIN nuevo</option>}
                {plainInstruments.filter((o) => o.key !== i.key && !saved(o.ticker) && (o.key === i.joined || !instruments.some((x) => x.key === o.key && x.joined))).map((o) => <option key={o.key} value={`file:${o.key}`}>{o.name || o.key} · {o.ticker} (de este archivo)</option>)}
                {view.instruments.map((k) => <option key={k.ticker} value={k.ticker}>{k.name || k.ticker} · {k.ticker}</option>)}</select></div>
              <div className="field"><label htmlFor={`ticker-${index}`}>Identificador en la cartera</label><input id={`ticker-${index}`} value={i.ticker} maxLength={32} onChange={(e) => changeData(i, { ticker: e.target.value.trim().toUpperCase() })} /></div>
              <div className="field"><label htmlFor={`currency-${index}`}>Divisa del valor</label><input id={`currency-${index}`} value={i.currency} maxLength={3} onChange={(e) => changeData(i, { currency: e.target.value.toUpperCase() })} /></div>
            </div><div className="field field--wide"><label htmlFor={`quote-${index}`}>Cotización (opcional)</label><SymbolPicker inputId={`quote-${index}`} value={i.symbol ?? ''} onChange={(symbol) => changeData(i, { symbol: symbol || null })} onPick={(result) => {
              const known = view.instruments.find((k) => k.symbol === result.symbol);
              changeData(i, known ?? { symbol: result.symbol, ticker: i.ticker || tickerFromSymbol(result.symbol), name: (i.file && (i.problem || !view.instruments.some((k) => k.ticker === i.ticker)) ? i.file.name : i.name) || result.name });
            }} /></div>{i.problem && <p className="error-box">{i.problem}</p>}</fieldset>)}
          </details></>}
          {(additions.length > 20_000 || usedInstruments.length > 500) && <p className="error-box">Divide el archivo: se admiten hasta 20.000 operaciones y 500 valores por importación.</p>}
        </>}
      </>}
    </Dialog>
  );
}
