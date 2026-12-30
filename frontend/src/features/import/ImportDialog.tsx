import { ApiError, DEMO, isUnconfirmed } from '../../api/client.ts';
import { invalidateUserData } from '@/api/bootstrap.ts';
import { isIsin, localToday, type ImportRow, type Item, type Quote, type WatchList } from '@/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useMemo, useState } from 'react';
import { api } from '../../api/client.ts';
import { keys } from '../../api/hooks.ts';
import { formError, retireToasts } from '../../components/feedback.tsx';
import { Dialog } from '../../components/Dialog.tsx';
import { InfoTip } from '../../components/HoverInfo.tsx';
import { listOfSheet, type ReadSheet } from '../../lib/excel.ts';
import { price, qty, shortDate } from '../../lib/format.ts';
import { fromGoogle } from '../../lib/googleTicker.ts';
import { listCreator } from './ensureList.ts';
import { isinCandidates, listingLoader, quoteLoader } from './quoteBatches.ts';
import { FIELD_LABEL, inFileTerms, normalize, overStored, parseTable, symbolCandidates, tickersWithMarket, type DateOrder, type DecimalSeparator, type Field, type ParsedTable } from '../../lib/importTable.ts';

/** Sufijos de Yahoo para tickers que vienen sin mercado (como en el Excel con datos de Microsoft). */
const SUFFIXES = [
  { id: '', label: 'Dejarlos tal cual (EE. UU.)' },
  { id: '.MC', label: 'Bolsa de Madrid (.MC)' },
  { id: '.PA', label: 'París (.PA)' },
  { id: '.DE', label: 'Fráncfort Xetra (.DE)' },
  { id: '.AS', label: 'Ámsterdam (.AS)' },
  { id: '.MI', label: 'Milán (.MI)' },
  { id: '.L', label: 'Londres (.L)' },
];

interface Props {
  fileName: string;
  sheets: ReadSheet[];
  lists: WatchList[];
  defaultListId: number | null;
  /** Importe por defecto de Ajustes: si una fila trae ese mismo importe, no se fija (sigue al de Ajustes). */
  defaultInvest: number;
  baseCurrency: string;
  onClose: () => void;
  onDone: (listId: number, message: string) => void;
}

const NEW_LIST = -1;
/** Filas que admite el servidor en una petición. */
const MAX_ROWS = 1000;

/** Sufijo propuesto para los tickers sin mercado: Madrid, salvo que el fichero diga que ya están como en Yahoo. */
const proposedSuffix = (s: ReadSheet & { table: ParsedTable | null }) =>
  s.table?.rows.some((r) => !/[.:\s]/.test(r.symbol) && !s.table!.abroad.has(r.symbol)) && !tickersWithMarket(s.data[s.table.headerRow]!) ? '.MC' : '';

/** Lo que trae la fila además de los precios: cuánto invertir y las órdenes. Bajo el valor, que en su columna quedaba fuera de la vista. */
const plan = (r: ImportRow, stored: Item | undefined, currency?: string | null) => {
  const order = (name: string, at?: number | null, until?: string | null) =>
    `Orden de ${name}${at ? ` a ${price(at, currency)}` : ''}${until ? ` hasta ${shortDate(until)}` : ''}`;
  return [
    r.investAmount != null && `Invertir ${qty(r.investAmount)}`,
    r.sharesOverride != null && `Acciones fijadas: ${qty(r.sharesOverride)}`,
    r.buyPrices?.length === 0 && 'Se quitan los precios de compra',
    r.sellPrices?.length === 0 && 'Se quitan los precios de venta',
    r.orderActive ? order('compra', r.orderPrice, r.orderUntil) : r.orderActive === false && stored?.orderActive && 'Se quita la orden de compra',
    r.sellOrderActive ? order('venta', r.sellOrderPrice, r.sellOrderUntil) : r.sellOrderActive === false && stored?.sellOrderActive && 'Se quita la orden de venta',
  ].filter((line): line is string => !!line);
};

/** Ticker editable: se comprueba en Yahoo al salir del campo o con Enter (no en cada tecla). */
function SymbolCell({ label, initial, onCommit }: { label: string; initial: string; onCommit: (v: string) => void }) {
  const [value, setValue] = useState(initial);
  const commit = () => value.trim() && value.trim().toUpperCase() !== initial && onCommit(value);
  return (
    <input
      className="import-symbol"
      aria-label={label}
      value={value}
      onChange={(e) => setValue(e.target.value)}
      onBlur={commit}
      onKeyDown={(e) => {
        if (e.key === 'Enter') {
          e.preventDefault();
          commit();
        }
      }}
    />
  );
}

/**
 * Vista previa de la importación: qué columnas se han reconocido, a qué valor de Yahoo corresponde
 * cada ticker (se puede corregir) y a qué lista va. Nada se guarda hasta pulsar «Importar».
 */
export function ImportDialog({ fileName, sheets, lists, defaultListId, defaultInvest, baseCurrency, onClose, onDone }: Props) {
  // Lo elegido para los números y las fechas que admiten dos lecturas; sin elegir, decide cada columna.
  const [decimal, setDecimal] = useState<DecimalSeparator | ''>('');
  const [dates, setDates] = useState<DateOrder | ''>('');
  const parsedSheets = useMemo(
    () => sheets.map((s) => ({ ...s, table: parseTable(s.data, { decimal: decimal || undefined, dates: dates || undefined, base: baseCurrency }) })),
    [sheets, decimal, dates, baseCurrency],
  );
  const firstValid = Math.max(0, parsedSheets.findIndex((s) => s.table?.rows.length));
  const [sheetIdx, setSheetIdx] = useState(firstValid);
  const sheet = parsedSheets[sheetIdx]!;
  const table = sheet.table;

  // Del Excel de la app, si no se sabe de qué lista es, una nueva: la abierta se quedaba con los precios de otra.
  const proposedList = (s: (typeof parsedSheets)[number]) => listOfSheet(lists, s.name)?.id
    ?? (s.table && tickersWithMarket(s.data[s.table.headerRow]!) ? NEW_LIST : defaultListId ?? lists[0]?.id ?? NEW_LIST);
  const [listId, setListId] = useState<number>(() => proposedList(sheet));
  const [newName, setNewName] = useState(sheet.name);
  const [suffix, setSuffix] = useState(proposedSuffix(sheet));
  const [edits, setEdits] = useState<Record<number, string>>({});
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const qc = useQueryClient();
  /** Lista nueva ya creada en un intento que falló: el reintento la reutiliza en vez de crear otra. */
  const ensureNewList = useMemo(() => listCreator(api.createList, api.deleteList), []);

  const parsed = table?.rows ?? [];
  // Lo que ya hay en esa lista: lo que se enseña es lo que quedará.
  const itemsQ = useQuery({ queryKey: keys.items, queryFn: api.items, enabled: listId !== NEW_LIST, staleTime: 0 });
  const storedItems = listId === NEW_LIST ? [] : (itemsQ.data ?? []).filter((i) => i.listId === listId);
  const storedOf = new Map(storedItems.map((i) => [i.symbol, i]));
  /** El que ya está en la lista tal como lo escribe el archivo manda sobre el de otra bolsa. */
  const storedAs = (symbol: string) => symbolCandidates(symbol, '').find((s) => storedOf.has(s));
  const bareCount = parsed.filter((r) => !/[.:\s]/.test(r.symbol) && !storedAs(r.symbol)).length;
  /** El ISIN de cada fila que solo trae eso; en el Excel de la app es el símbolo de un fondo y se deja como está. */
  const fromApp = !!table && table.columns.isin == null && tickersWithMarket(sheet.data[table.headerRow]!);
  const isinOf = parsed.map((r, i) => {
    const code = (edits[i]?.trim() || (fromApp ? '' : r.symbol)).toUpperCase().replace(/\s+/g, '');
    return isIsin(code) ? code : null;
  });
  const isins = [...new Set(isinOf.filter((c) => c != null))].sort();
  const loadListings = useMemo(() => listingLoader(api.listings), []);
  const isinsQ = useQuery({
    queryKey: ['import-listings', isins.join(',')],
    queryFn: () => loadListings(isins),
    enabled: isins.length > 0,
    staleTime: 5 * 60_000,
  });
  // Para cada fila, los símbolos a probar en orden: el editado, o el del fichero con el sufijo y sin él.
  const candidates = parsed.map((r, i) => {
    const isin = isinOf[i];
    if (isin) {
      const own = storedOf.get(isin) ?? storedItems.find((item) => item.isin === isin);
      return own ? [own.symbol] : isinCandidates(isin, isinsQ.data?.get(isin) ?? [], suffix);
    }
    const edited = edits[i]?.trim().toUpperCase();
    if (edited) return [fromGoogle(edited).replace(/\s+/g, '')];
    const own = storedAs(r.symbol);
    return own ? [own] : symbolCandidates(r.symbol, suffix === '.MC' && table!.abroad.has(r.symbol) ? '' : suffix);
  });
  const allSymbols = [...new Set(candidates.flat())].sort();
  const loadQuotes = useMemo(() => quoteLoader(api.quotes), []);
  const quotesQ = useQuery({
    queryKey: ['import-quotes', allSymbols.join(',')],
    queryFn: () => loadQuotes(allSymbols),
    enabled: allSymbols.length > 0 && (!isins.length || !!isinsQ.data),
    staleTime: 5 * 60_000,
  });
  const quotes = !isins.length || isinsQ.data ? quotesQ.data : undefined;
  const checking = isinsQ.isFetching || quotesQ.isFetching;
  const failed = [isinsQ, quotesQ].find((q) => q.isError && !q.data);
  const found = new Map<string, Quote>((quotes ?? []).map((q) => [q.symbol, q]));
  const resolved = candidates.map((c) => c.find((s) => found.has(s)) ?? null);
  /** Otra fila de antes ya es ese valor (por su ISIN, por ejemplo): como con el ticker repetido, cuenta la primera. */
  const seen = new Set<string>();
  const isRepeated = resolved.map((s) => !!s && (seen.has(s) || !seen.add(s)));
  const storedAt = (i: number) => storedOf.get(resolved[i] ?? '');
  const today = localToday();
  const rows = parsed.map((r, i) => overStored(r, storedAt(i), { today, defaultInvest, unsure: table?.unsureInvest.get(r.symbol), sides: table?.sides.get(r.symbol) }));
  const known = listId === NEW_LIST || (!!itemsQ.data && !itemsQ.isFetching);
  const missing = quotes ? resolved.filter((s) => !s).length : 0;
  // Lo que no se encuentra, primero. Lo corregido se queda arriba: que la fila no salte al arreglarla.
  const order = rows.map((_, i) => i);
  if (quotes) {
    const attention = (i: number) => Number(!resolved[i] || edits[i] != null);
    order.sort((a, b) => attention(b) - attention(a));
  }
  const doubts = table?.doubts;
  const doubtful = !!(doubts?.decimal || doubts?.dates);
  const ready = rows.length > 0 && !doubtful && known && !checking && !!quotes;
  const repeated = isRepeated.filter(Boolean).length;
  const skipped = (table?.skipped ?? 0) + repeated;
  const toImport: ImportRow[] = rows.flatMap((r, i) => {
    if (!resolved[i] || isRepeated[i]) return [];
    const { investAmount, ...rest } = r;
    return [{ ...rest, symbol: resolved[i]!, ...(investAmount != null && (table?.columns.investFixed != null || investAmount !== defaultInvest) ? { investAmount } : {}) }];
  });

  const titles = table ? sheet.data[table.headerRow]! : [];
  const calculatedShares = tickersWithMarket(titles) && titles.some((h) => normalize(h) === 'acciones');
  const recognized = table ? (Object.keys(table.columns) as Field[]).map((f) => FIELD_LABEL[f]) : [];

  const submit = async () => {
    setError(null);
    setBusy(true);
    let sent = 0;
    try {
      let target = listId;
      if (target === NEW_LIST) {
        const name = newName.trim();
        if (!name) throw new Error('Pon un nombre a la lista nueva.');
        target = await ensureNewList(name);
      }
      const res = { created: 0, updated: 0 };
      for (; sent < toImport.length; sent += MAX_ROWS) {
        const part = await api.importRows(target, toImport.slice(sent, sent + MAX_ROWS));
        res.created += part.created;
        res.updated += part.updated;
      }
      retireToasts('failed:');
      await invalidateUserData(qc);
      onDone(
        target,
        `${res.created + res.updated === 1 ? 'Importado 1 valor' : `Importados ${res.created + res.updated} valores`}: ${res.created} ${res.created === 1 ? 'nuevo' : 'nuevos'} y ${res.updated} ${res.updated === 1 ? 'actualizado' : 'actualizados'}.` +
          (missing ? ` ${missing} ${missing === 1 ? 'no se importó' : 'no se importaron'} porque ${DEMO ? `no ${missing === 1 ? 'está' : 'están'} en la demo: con tu cuenta puedes importar cualquiera` : 'no se encuentra su cotización'}.` : ''),
      );
    } catch (err) {
      if (listId === NEW_LIST && err instanceof ApiError && !isUnconfirmed(err)) await ensureNewList.undo().catch(() => undefined);
      if (isUnconfirmed(err)) await invalidateUserData(qc);
      const lines = parsed.flatMap((_, i) => (resolved[i] && !isRepeated[i] ? [table!.lines[i]!] : []));
      setError(inFileTerms(formError(err, 'No se pudo importar.', true), lines.slice(sent)));
    } finally {
      setBusy(false);
    }
  };

  return (
    <Dialog
      title="Importar desde Excel o CSV"
      onClose={onClose}
      dirty
      busy={busy}
      wide
      className="import-dialog"
      footer={
        <>
          <span className="muted small">
            {ready && `${toImport.length} de ${rows.length - repeated} valores listos`}
            {checking && 'Comprobando las cotizaciones…'}
          </span>
          <span className="spacer" />
          <button type="button" className="btn" onClick={onClose}>
            Cancelar
          </button>
          <button type="button" className="btn btn--primary" onClick={submit} disabled={!ready || !toImport.length || busy}>
            {busy ? 'Importando…' : `Importar ${toImport.length || ''}`.trim()}
          </button>
        </>
      }
    >
      <div className="info-head muted small">
        {fileName}
        <InfoTip label="Qué pasa con lo que ya tienes">
          Si un valor ya está en la lista, solo se cambian los datos que trae el fichero; lo demás (notas, avisos…) se mantiene.
        </InfoTip>
      </div>

      <div className="grid-3">
        {parsedSheets.length > 1 && (
          <div className="field">
            <label htmlFor="imp-sheet">Hoja</label>
            <select
              id="imp-sheet"
              className="select"
              value={sheetIdx}
              onChange={(e) => {
                const next = parsedSheets[Number(e.target.value)]!;
                setSheetIdx(Number(e.target.value));
                setError(null);
                // La lista y el nombre que se propusieron eran los de la otra hoja; lo elegido a mano se queda.
                if (listId === proposedList(sheet)) setListId(proposedList(next));
                if (newName === sheet.name) setNewName(next.name);
                setSuffix(proposedSuffix(next));
                setEdits({});
                setDecimal('');
                setDates('');
              }}
            >
              {parsedSheets.map((s, i) => (
                <option key={s.name} value={i}>
                  {s.name} {s.table ? `(${s.table.rows.length})` : '(sin ticker ni ISIN)'}
                </option>
              ))}
            </select>
          </div>
        )}
        <div className="field">
          <label htmlFor="imp-list">Añadir a la lista</label>
          <select id="imp-list" className="select" value={listId} onChange={(e) => setListId(Number(e.target.value))}>
            {lists.map((l) => (
              <option key={l.id} value={l.id}>
                {l.name}
              </option>
            ))}
            <option value={NEW_LIST}>Lista nueva…</option>
          </select>
        </div>
        {listId === NEW_LIST && (
          <div className="field">
            <label htmlFor="imp-newlist">Nombre de la lista nueva</label>
            <input id="imp-newlist" value={newName} onChange={(e) => setNewName(e.target.value)} />
          </div>
        )}
        {bareCount > 0 && (
          <div className="field">
            <label htmlFor="imp-suffix">Tickers sin mercado ({bareCount})</label>
            <select id="imp-suffix" className="select" value={suffix} onChange={(e) => setSuffix(e.target.value)}>
              {SUFFIXES.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.label}
                </option>
              ))}
            </select>
            <span className="field__help">Si no existe en ese mercado, se usa tal cual.</span>
          </div>
        )}
        {(doubts?.decimal || decimal) && (
          <div className="field">
            <label htmlFor="imp-decimal">Separador decimal</label>
            <select id="imp-decimal" className="select" value={decimal} onChange={(e) => setDecimal(e.target.value as DecimalSeparator | '')}>
              <option value="">Elige cómo leerlos…</option>
              <option value="comma">Coma: 1.234,56</option>
              <option value="dot">Punto: 1,234.56</option>
            </select>
          </div>
        )}
        {(doubts?.dates || dates) && (
          <div className="field">
            <label htmlFor="imp-dates">Orden de las fechas</label>
            <select id="imp-dates" className="select" value={dates} onChange={(e) => setDates(e.target.value as DateOrder | '')}>
              <option value="">Elige cómo leerlas…</option>
              <option value="dmy">Día / mes / año</option>
              <option value="mdy">Mes / día / año</option>
            </select>
          </div>
        )}
      </div>

      {!table ? (
        <p className="error-box">
          No encuentro una columna «Ticker», «Símbolo» o «ISIN» en esta hoja. Con una basta: el resto se
          reconoce por su título (Compra 1, Venta 1, P.O. R4, Invertir, Hasta, Orden venta, Notas…).
        </p>
      ) : (
        <>
          {doubtful && (
            <p className="notice" role="status">
              {doubts?.decimal && `«${doubts.decimal}» puede ser un número con decimales o con miles: elige arriba el separador decimal. `}
              {doubts?.dates && `«${doubts.dates}» puede ser día/mes o mes/día: elige arriba el orden de las fechas.`}
            </p>
          )}
          {table.warnings.length > 0 && (
            <div className="notice" role="status">
              {table.warnings.slice(0, 5).map((w) => <div key={w}>{w}</div>)}
              {table.warnings.length > 5 && <div>Y {table.warnings.length - 5} avisos más.</div>}
            </div>
          )}
          {failed && !checking && (
            <div className="error-box" role="alert">
              No se pudieron comprobar las cotizaciones.{' '}
              <button type="button" className="btn btn--small" onClick={() => void failed.refetch()}>Reintentar</button>
            </div>
          )}
          {listId !== NEW_LIST && itemsQ.isError && !itemsQ.isFetching && (
            <div className="error-box" role="alert">
              No se pudo leer lo que hay en la lista.{' '}
              <button type="button" className="btn btn--small" onClick={() => void itemsQ.refetch()}>Reintentar</button>
            </div>
          )}
          {missing > 0 && (
            <p className="notice" role="status">
              {DEMO ? `${missing === 1 ? '1 valor no está' : `${missing} valores no están`} en la demo. Con tu cuenta puedes importar cualquiera.`
                : missing === 1 ? '1 ticker no se encuentra: corrígelo o se quedará fuera.' : `${missing} tickers no se encuentran: corrígelos o se quedarán fuera.`}
            </p>
          )}
          <div className="table-wrap import-preview">
            <table className="wl-table">
              <thead>
                <tr>
                  <th>Ticker</th>
                  <th>Cotización</th>
                  <th className="al-right">Compras</th>
                  <th className="al-right">Ventas</th>
                  <th className="al-right">Objetivo</th>
                </tr>
              </thead>
              <tbody>
                {order.map((i) => {
                  const r = rows[i]!;
                  const sym = resolved[i];
                  const q = sym ? found.get(sym) : undefined;
                  const stored = storedAt(i);
                  /** Los que quedan: los del archivo o, si no los trae, los que ya había. */
                  const prices = (left: number[] | undefined) => left?.map((p) => price(p, q?.currency)).join(' · ') || '–';
                  const target = r.brokerTarget ?? stored?.brokerTarget;
                  return (
                    <tr key={i} className={`row${quotes && !sym ? ' row--missing' : ''}`}>
                      <td>
                        <SymbolCell
                          key={sym ?? r.symbol}
                          label={`Ticker de la fila ${i + 1}`}
                          initial={edits[i] ?? sym ?? r.symbol}
                          onCommit={(v) => setEdits((x) => ({ ...x, [i]: v }))}
                        />
                      </td>
                      <td>
                        {q ? (
                          <span className="stack">
                            <span>{q.name ?? q.symbol}</span>
                            <span className="sub">
                              {q.exchange} · {price(q.price)} {q.currency}
                            </span>
                          </span>
                        ) : checking ? (
                          '…'
                        ) : !quotes ? (
                          '–'
                        ) : (
                          DEMO ? <span className="muted">No está en la demo</span> : <span className="error-text">No encontrado</span>
                        )}
                        {isRepeated[i] ? <span className="sub import-plan">Repetido: no se importa</span> : plan(r, stored, q?.currency).map((line) => <span key={line} className="sub import-plan">{line}</span>)}
                      </td>
                      <td className="al-right num">{prices(r.buyPrices ?? stored?.buyPrices)}</td>
                      <td className="al-right num">{prices(r.sellPrices ?? stored?.sellPrices)}</td>
                      <td className="al-right num">{target ? price(target, q?.currency) : '–'}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <p className="small">
            <strong>Columnas reconocidas:</strong> {recognized.join(', ')}.
            {calculatedShares && <span className="muted"> «Acciones» se calcula y no se importa: usa «Acciones fijadas».</span>}
            {skipped > 0 && <span className="muted"> {skipped === 1 ? '1 fila sin ticker o repetida se ignora' : `${skipped} filas sin ticker o repetidas se ignoran`}.</span>}
          </p>
        </>
      )}
      {error && (
        <p className="error-box" role="alert">
          {error}
        </p>
      )}
    </Dialog>
  );
}
