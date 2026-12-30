import { displayTicker, type HoldingRow, type Item, type Settings, type WatchlistRow, type WatchlistView } from '@/shared';
import { createLevelSaver, withLevelEdits, type LevelChange, type LevelEdits } from './levelEdits.ts';
import { useQueryClient } from '@tanstack/react-query';
import { useDeferredValue, useEffect, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import { api, ApiError, DEMO } from '../../api/client.ts';
import { useSaveItem } from '../../api/hooks.ts';
import { useSparklines } from '../../api/sparklines.ts';
import { beforeAsking } from '../../api/userData.ts';
import { Icon } from '../../components/Icon.tsx';
import { MOBILE, useMedia } from '../../lib/useMedia.ts';
import { Dialog } from '../../components/Dialog.tsx';
import { nextLevels } from './sell.ts';
import { errorText, retireToasts, toast } from '../../components/feedback.tsx';
import { confirmLeave, letGo, mustAsk, useMustAsk } from '../../components/unsaved.ts';
import { HighlightsSkeleton, TableSkeleton } from '../../components/Skeleton.tsx';
import { touchedKey, useTouchedOrders } from '../../components/TouchedOrders.tsx';
import { Highlights, goToRow, opensOnArrival, stayPut } from './Highlights.tsx';
import { SideFilter, StatusFilter, filterRow, type Filter } from './StatusFilter.tsx';
import { dayLabel } from '../../components/QuoteAge.tsx';
import { TagFilters, filterMarket, rowType, type MarketFilter, type TypeFilter } from './TagFilters.tsx';
import { WatchlistTable, type Tag } from './WatchlistTable.tsx';
import { filterSide, type Side } from './side.ts';
import { activeFilterCount } from './filterState.ts';
import { fold } from '../../lib/fold.ts';
import { useAccountPref } from '../../lib/accountPrefs.ts';
import { afterSignIn } from '../../lib/afterSignIn.ts';
import { whileSaving } from '../../lib/saving.ts';

interface Props {
  view: WatchlistView | undefined;
  listId: number | null;
  /** «Visitados»: no se edita ni se añade, cada fila abre su ficha. */
  isVisited: boolean;
  settings: Settings;
  baseCurrency: string;
  /** Cargando la primera vez (aún sin filas que enseñar). */
  loading: boolean;
  /** No hay nada que enseñar porque la carga falla (se sigue reintentando). */
  failed: boolean;
  error: Error | null;
  onRetry: () => void;
  /** Hora de los precios, fuentes y cambios de divisa, para la tarjeta de destacados. */
  quoteInfo: ReactNode;
  holdings: HoldingRow[] | undefined;
  /** Con el tour abierto se quitan filtros y búsqueda, para que se vea todo lo que explica. */
  touring: boolean;
  onEdit: (row: WatchlistRow | 'new') => void;
  onPeek: (row: WatchlistRow, among?: string[]) => void;
  onBought: (row: WatchlistRow) => void | Promise<void>;
  onSold: (row: WatchlistRow, holding: HoldingRow) => void | Promise<void>;
  onIncome: (row: WatchlistRow, holding: HoldingRow) => void | Promise<void>;
  /** Valor al que ir en cuanto se vea su lista («Ver en Vigilar» desde la cartera). */
  locate: number | null;
  onLocated: () => void;
  /** Abre Ajustes → Copias y Excel, donde se importa una lista desde Excel o CSV. */
  onImport: () => void;
}

interface SavedFilters { status?: Filter; type?: TypeFilter; currency?: string; market?: MarketFilter; side?: Side }
const NO_FILTERS: SavedFilters = {};
const isSavedFilters = (v: unknown) => typeof v === 'object' && v != null && !Array.isArray(v);

/** Una lista de vigilancia: destacados, filtros (recordados por lista), búsqueda y la tabla. */
const rowText = (r: WatchlistRow) => fold(`${r.item.symbol} ${displayTicker(r.item)} ${r.item.isin ?? r.quote?.isin ?? ''} ${r.item.name ?? ''} ${r.item.notes ?? ''}`);

export function WatchlistPage({ view: served, listId, isVisited, settings, baseCurrency: base, loading, failed, error, onRetry, quoteInfo, holdings, touring, onEdit, onPeek, onBought, onSold, onIncome, locate, onLocated, onImport }: Props) {
  const qc = useQueryClient();
  // Los filtros se recuerdan por lista, en la cuenta (se restauran al volver a ella, en cualquier dispositivo).
  const [saved, saveFilters] = useAccountPref<SavedFilters>(`watchlist.filtros.${listId ?? 0}`, NO_FILTERS, isSavedFilters);
  const filter: Filter = saved.status ?? 'all';
  const typeFilter: TypeFilter = saved.type ?? 'all';
  const currencyFilter = saved.currency ?? 'all';
  const marketFilter: MarketFilter = saved.market ?? 'all';
  // En «Visitados» no hay precios puestos: ahí no hay lados que separar.
  const side: Side = isVisited ? 'all' : saved.side ?? 'all';
  const patchFilters = (patch: (f: SavedFilters) => SavedFilters) => saveFilters((f) => ({ ...f, ...patch(f) }));
  const setFilter = (status: Filter) => patchFilters(() => ({ status }));
  // «Cerca de venta» es un estado de «Todos»: al elegir un lado se quita para no dejar la lista vacía.
  const setSide = (v: Side) => patchFilters((f) => ({ side: v, status: v !== 'all' && f.status === 'sell' ? 'all' : f.status }));
  const setTypeFilter = (v: TypeFilter | ((t: TypeFilter) => TypeFilter)) =>
    patchFilters((f) => ({ type: typeof v === 'function' ? v(f.type ?? 'all') : v }));
  const setCurrencyFilter = (v: string | ((c: string) => string)) =>
    patchFilters((f) => ({ currency: typeof v === 'function' ? v(f.currency ?? 'all') : v }));
  const setMarketFilter = (market: MarketFilter) => patchFilters(() => ({ market }));
  const [search, setSearch] = useState('');
  const [showFilters, setShowFilters] = useState(false);
  const mobile = useMedia(MOBILE);
  const [searching, setSearching] = useState(false);
  const searchBtn = useRef<HTMLButtonElement>(null);
  const closeSearch = () => {
    setSearch('');
    setSearching(false);
    requestAnimationFrame(() => searchBtn.current?.focus());
  };
  const [locateId, setLocateId] = useState<number | null>(null);
  /** El valor con la ficha abierta: sigue en la tabla aunque deje de cumplir los filtros, que se la llevaban con lo escrito. */
  const [openId, setOpenId] = useState<number | null>(null);

  const clearFilters = () => {
    setFilter('all');
    setTypeFilter('all');
    setCurrencyFilter('all');
    setMarketFilter('all');
  };
  /** Para llegar a cualquier fila: sin filtros, sin búsqueda y con compras y ventas. */
  const showAll = () => {
    clearFilters();
    setSide('all');
    setSearch('');
    setSearching(false);
  };


  useEffect(() => {
    if (!touring) return;
    showAll();
    // Solo al empezar el tour: `showAll` cambia en cada pintado y, con él en la lista, se borrarían los
    // filtros en cada uno (y cada borrado vuelve a pintar).
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [touring]);

  // Los precios escritos en la tabla se ven al momento y el siguiente cambio parte de ellos (ver `levelEdits.ts`).
  const [edits, setEdits] = useState<LevelEdits>({});
  const view = useMemo(() => served && { ...served, rows: withLevelEdits(served.rows, edits, served.settings) }, [served, edits]);
  const { mutateAsync: saveItem } = useSaveItem(true);
  const save = useRef(saveItem);
  useLayoutEffect(() => { save.current = saveItem; });
  const [saveLevel] = useState(() => createLevelSaver((id, field, { from, to, undo, known = from }) =>
    whileSaving(save.current({ seen: { id, [field]: known } as unknown as Item, data: { [field]: to }, undo })), setEdits));
  /** El valor como está ahora en pantalla (si sigue): para deshacer o reintentar, el de entonces ya no vale. */
  const shown = useRef((item: Item) => item);
  useLayoutEffect(() => { shown.current = (item) => served?.rows.find((r) => r.item.id === item.id)?.item ?? item; });
  /** `retry`: el cambio que no se pudo guardar. */
  const onSaveLevel = (row: WatchlistRow, index: number, value: number | null, side: 'buy' | 'sell' = 'buy', retry?: LevelChange) => {
    const was = row.item[side === 'sell' ? 'sellPrices' : 'buyPrices']?.[index];
    const failed = `failed:${row.item.id}:${side}:${index}`;
    retireToasts(failed);
    let done!: LevelChange;
    saveLevel(retry ? shown.current(row.item) : row.item, side, (from) => (done = retry ?? { from, to: nextLevels(from, index, value) })).then(() => {
      if (was == null) return;
      toast(`${side === 'sell' ? 'Venta' : 'Compra'} ${index + 1} de ${row.item.name ?? row.item.symbol}: ${value == null ? 'quitada' : 'cambiada'}.`, {
        action: { label: 'Deshacer', about: `level:${row.item.id}:${side}:${index}`, onClick: () =>
          saveLevel(shown.current(row.item), side, () => ({ from: done.to, to: done.from, undo: true })) as Promise<void> },
      });
    }, (e) => {
      if (done.over) return; // ya va otro precio detrás
      const again = () => onSaveLevel(row, index, value, side, done);
      // Con la sesión caducada se guarda solo al volver a entrar: «Reintentar» se iba antes de escribir la contraseña.
      if (e instanceof ApiError && e.status === 401) return afterSignIn(again);
      const text = errorText(e, `No se pudo guardar el precio de ${side === 'sell' ? 'venta' : 'compra'}.`);
      toast(text, { kind: 'error', action: e instanceof ApiError && e.status === 404 ? undefined
        : { label: 'Reintentar', onClick: again, about: failed, group: { key: 'failed', text: () => text, forward: true } } });
    });
  };

  // Si en pantalla se ve que el precio ha llegado a una orden activa, se avisa al servidor sin esperar a su vuelta.
  const touched = useTouchedOrders(!DEMO);
  const touchKey = (view?.rows ?? [])
    .flatMap(({ item, quote, metrics }) => {
      const p = quote && !quote.stale ? quote.price : null;
      if (p == null) return [];
      const out: string[] = [];
      const known = (side: 'buy' | 'sell') => touched.data?.some((o) => o.itemId === item.id && (o.side ?? 'buy') === side);
      if (item.orderActive && !metrics.orderExpired && item.orderPrice != null && p <= item.orderPrice && !known('buy')) out.push(`${item.id}@${item.orderPrice}`);
      if (item.sellOrderActive && !metrics.sellOrderExpired && item.sellOrderPrice != null && p >= item.sellOrderPrice && !known('sell')) {
        out.push(`${item.id}@v${item.sellOrderPrice}`);
      }
      return out;
    })
    .join(',');
  useEffect(() => {
    if (!touchKey || DEMO || !touched.data) return;
    const put = beforeAsking(qc);
    api.checkTouchedOrders().then((list) => put(touchedKey, list), () => undefined);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [touchKey]);

  const symbols = useMemo(() => (view?.rows ?? []).map((r) => r.item.symbol).sort(), [view]);
  const sparks = useSparklines(symbols, '3m');

  // Filtros por etiqueta: se aplican antes de las tarjetas, que cuentan sobre lo filtrado.
  const tagged = useMemo(
    () =>
      (view?.rows ?? []).filter(
        (r) =>
          (typeFilter === 'all' || rowType(r) === typeFilter) &&
          (currencyFilter === 'all' || (r.quote?.currency ?? '') === currencyFilter) &&
          filterMarket(marketFilter)(r),
      ),
    [view, typeFilter, currencyFilter, marketFilter],
  );
  // Con listas largas, escribir va por delante de pintar las filas.
  const typed = useDeferredValue(search);
  const sided = useMemo(() => tagged.filter(filterSide(side)), [tagged, side]);
  /** La ficha abierta: si otro dispositivo quita el valor con algo escrito en ella, sigue hasta cerrarla (al guardar se dice). */
  const [lastOpen, setLastOpen] = useState<WatchlistRow | null>(null);
  const openRow = openId == null ? null : view?.rows.find((r) => r.item.id === openId) ?? lastOpen;
  if (openRow !== lastOpen) setLastOpen(openRow);
  const asking = useMustAsk();
  const rows = useMemo(() => {
    const q = fold(typed.trim());
    const match = sided
      .filter(filterRow(filter, side))
      .filter((r) => !q || rowText(r).includes(q));
    const opened = openId == null || match.some((r) => r.item.id === openId) ? undefined
      : view?.rows.find((r) => r.item.id === openId) ?? (lastOpen?.item.id === openId && lastOpen.item.listId === listId && asking ? lastOpen : undefined);
    return opened ? [...match, opened] : match;
  }, [sided, side, filter, typed, view, openId, lastOpen, listId, asking]);
  /** La búsqueda no encuentra nada y solo queda la ficha abierta. */
  const unfound = !!typed.trim() && rows.length === 1 && rows[0]!.item.id === openId && !rowText(rows[0]!).includes(fold(typed.trim()));
  // «Compra 9 · Venta 6» cuentan lo que se vería con el estado y la búsqueda puestos.
  const counted = useMemo(() => {
    const q = fold(typed.trim());
    return tagged.filter(filterRow(filter, side)).filter((r) => !q || rowText(r).includes(q));
  }, [tagged, filter, side, typed]);
  const currencies = useMemo(
    () => [...new Set((view?.rows ?? []).map((r) => r.quote?.currency).filter((c): c is string => !!c))].sort(),
    [view],
  );
  const onTag = (tag: Tag) =>
    tag.kind === 'currency'
      ? setCurrencyFilter((c) => (c === tag.value ? 'all' : tag.value))
      : setTypeFilter((t) => (t === tag.value ? 'all' : tag.value));

  const activeFilters = activeFilterCount({ status: filter, type: typeFilter, currency: currencyFilter, market: marketFilter });
  const locateRow = (id: number) => {
    if (rows.some((row) => row.item.id === id)) {
      goToRow(id);
    } else {
      const go = () => {
        showAll();
        setLocateId(id);
      };
      // Abrir otra ficha cierra la de ahora: se pregunta antes de quitar los filtros, no después.
      if (!opensOnArrival() || !mustAsk()) return go();
      void confirmLeave().then((ok) => {
        if (!ok) return stayPut();
        letGo();
        go();
      });
    }
  };
  useEffect(() => {
    if (locateId === null || !rows.some((row) => row.item.id === locateId)) return;
    goToRow(locateId);
    setLocateId(null);
  }, [locateId, rows]);

  useEffect(() => {
    if (locate === null || !view?.rows.some((row) => row.item.id === locate)) return;
    onLocated();
    locateRow(locate);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [locate, view]);

  const sides = !isVisited && !!view && view.rows.length > 0;
  const empty = !!view && view.rows.length === 0 && rows.length === 0;
  // Con algo escrito no se esconde: parecería que faltan valores.
  const searchOpen = mobile && (searching || !!search);

  const filterControls = (
    <>
      {view && <StatusFilter rows={sided} side={side} bands={settings.bands} names={settings.statusNames} value={filter} onChange={setFilter} />}
      <TagFilters type={typeFilter} onType={setTypeFilter} currency={currencyFilter} currencies={currencies} onCurrency={setCurrencyFilter} market={marketFilter} onMarket={setMarketFilter} names={settings.tagNames} />
    </>
  );

  const day = dayLabel((view?.rows ?? []).map(({ quote }) => ({ quote, dayChangeEur: quote?.changePct ?? null })));
  const nothing = (
    <div className="empty">
      <p>{search.trim() ? `Sin resultados para «${search.trim()}»` : 'Ningún valor con estos filtros'}</p>
      <button
        type="button"
        className="btn"
        onClick={showAll}
      >
        {search.trim() && !activeFilters && side === 'all' ? 'Borrar la búsqueda' : 'Ver todos'}
      </button>
    </div>
  );

  return (
    <>
      {view ? <Highlights rows={view.rows} base={base} near={settings.statusNames.veryNear} onLocate={locateRow} quoteInfo={quoteInfo} />
        : loading ? <HighlightsSkeleton /> : null}

      {/* Sin valores no hay nada que buscar ni filtrar: el botón de añadir está en el propio hueco. */}
      {!empty && !failed && <div className="toolbar watchlist-toolbar">
        {sides && !searchOpen && <SideFilter rows={counted} value={side} onChange={setSide} />}
        <span className="spacer" />
        {(!mobile || searchOpen) && (
          <input
            type="search"
            className="search"
            placeholder="Buscar en la lista"
            aria-label="Buscar en la lista"
            autoFocus={searching}
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            onKeyDown={(e) => { if (mobile && e.key === 'Escape') closeSearch(); }}
          />
        )}
        {mobile && (searchOpen ? (
          <button type="button" className="btn btn--icon" onClick={closeSearch} aria-label="Cerrar la búsqueda" title="Cerrar la búsqueda">
            <Icon name="close" size={20} />
          </button>
        ) : (
          <button ref={searchBtn} type="button" className="btn btn--icon watchlist-search-btn" onClick={() => setSearching(true)} aria-label="Buscar en la lista" title="Buscar en la lista">
            <Icon name="search" size={20} />
          </button>
        ))}
        <button type="button" className="btn btn--icon watchlist-filter-trigger" onClick={() => setShowFilters(true)}
          aria-label={activeFilters > 0 ? `Filtros (${activeFilters})` : 'Filtros'} title="Filtros">
          <Icon name="sliders" size={20} />
          {activeFilters > 0 && <span className="count" aria-hidden>{activeFilters}</span>}
        </button>
        {!isVisited && <button
          type="button"
          className="btn btn--primary watchlist-add"
          data-tour="add"
          aria-label="Añadir valor"
          data-add-primary
          onClick={() => onEdit('new')}
          disabled={!listId}
        >
          Añadir valor
        </button>}
      </div>}
      {showFilters && (
        <Dialog title="Filtros" className="watchlist-filter-dialog" onClose={() => setShowFilters(false)} footer={(
          <>
            <button type="button" className="btn" onClick={clearFilters} disabled={!activeFilters}>Limpiar</button>
            <button type="button" className="btn btn--primary" onClick={() => setShowFilters(false)}>Listo</button>
          </>
        )}>
          {filterControls}
        </Dialog>
      )}

      {failed && (
        <div className="error-box" role="alert">
          {/* «Failed to fetch» o «Error 502» no le dicen nada a nadie: el texto del servidor si lo hay, si no uno claro. */}
          No se pudo cargar la lista. {errorText(error, 'Vuelve a intentarlo en un momento.')}{' '}
          <button type="button" className="btn" onClick={onRetry}>Reintentar</button>
        </div>
      )}
      {loading && <TableSkeleton rows={8} cols={6} label="Cargando cotizaciones…" />}
      {view && view.rows.length === 0 && isVisited && (
        <div className="empty">
          <p>Aquí irán los valores que abras desde «Buscar cualquier valor…».</p>
        </div>
      )}
      {view && view.rows.length === 0 && !isVisited && (
        // La primera vez que se entra la cuenta está vacía: se cuenta para qué sirve la lista y se ofrece traer la de
        // siempre desde un Excel o ver la demo con datos antes de empezar.
        <div className="empty empty--start">
          <p className="empty__title">Apunta a qué precio quieres comprar o vender</p>
          <div className="empty__actions">
            <button type="button" className="btn btn--primary" data-add-primary onClick={() => onEdit('new')}>
              Añadir el primer valor
            </button>
            <button type="button" className="btn" onClick={onImport}>Importar desde Excel o CSV</button>
            {!DEMO && <a className="btn btn--ghost" href="/demo" target="_blank" rel="noopener">Ver la demo con datos</a>}
          </div>
        </div>
      )}
      {view && (view.rows.length > 0 || rows.length > 0) && (
        <>
          {/* Con una ficha abierta, encima de la tabla: debajo de ella no se veía. */}
          {unfound && nothing}
          <WatchlistTable
            rows={rows}
            listId={listId!}
            baseCurrency={base}
            blink={settings.blinkReached}
            hiddenColumns={settings.hiddenColumns}
            extraColumns={settings.extraColumns ?? []}
            sparks={sparks.data}
            onEdit={isVisited ? onPeek : onEdit}
            onBought={isVisited ? undefined : onBought}
            onSold={isVisited ? undefined : onSold}
            onIncome={isVisited ? undefined : onIncome}
            onTag={onTag}
            onOpen={isVisited ? onPeek : undefined}
            onOpened={setOpenId}
            onSaveLevel={onSaveLevel}
            holdings={isVisited ? undefined : holdings}
            allRows={locate !== null}
            side={side}
            day={day}
          />
          {rows.length === 0 && nothing}
        </>
      )}
    </>
  );
}
