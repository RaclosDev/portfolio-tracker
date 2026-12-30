import { DEFAULT_SETTINGS, VISITED_LIST_ID, VISITED_LIST_NAME, localToday, type CarteraView, type Item, type ItemPatch, type OperationInput, type TouchedOrder, type SymbolSearchResult, type WatchlistRow, type WatchlistView } from '@/shared';
import { useQueryClient } from '@tanstack/react-query';
import { Suspense, useCallback, useEffect, useMemo, useRef, useState, type ComponentType, type CSSProperties } from 'react';
import { flushSync } from 'react-dom';
import { Navigate, useLocation, useNavigate } from 'react-router';
import { api, DEMO, sessionHinted } from './api/client.ts';
import { EMBED } from './demo/embed.ts';
import { invalidateUserData, keepListInSnapshot, LS_LIST, LS_PAGE } from './api/bootstrap.ts';
import { forceRefresh, USER_DATA, withItsPrefs } from './api/userData.ts';
import { APP_NAME, lastCarteraPath, lastPath, listPath, parseRoute, routeTitle, type AppRoute } from './routes.ts';
import { keys, patchItem, putItem, useForceRefresh, useListMutations, useLists, usePortfolio, useSession, useSettings, useWatchlist } from './api/hooks.ts';
import type { OperationDraft } from './features/cartera/OperationDialog.tsx';
import { buildModel, heldCount, useCarteraModel } from './features/cartera/model.ts';
import { dismissToast, toast, toastError } from './components/feedback.tsx';
import { confirmLeave } from './components/unsaved.ts';
import { offlineHint } from './lib/errorMessage.ts';
import { count, num, timeAgo } from './lib/format.ts';
import { applyAppearance, applyColors } from './lib/theme.ts';
import { usePrompt } from './components/usePrompt.tsx';
import { openOnArrival } from './features/watchlist/Highlights.tsx';
import { justPlaced, switchSection } from './lib/sectionScroll.ts';
import { isHere, useGo } from './lib/useGo.ts';
import { holdingFinder } from './features/watchlist/HoldingInfo.tsx';
import { WatchlistPage } from './features/watchlist/WatchlistPage.tsx';
import { APP_ICON } from './components/appIcon.ts';
import { Icon } from './components/Icon.tsx';
import { HoverInfo } from './components/HoverInfo.tsx';
import { useOnline } from './lib/useOnline.ts';
import { useSettled } from './lib/useSettled.ts';
import { PricesOffline } from './lib/pricesOffline.ts';
import { trackSaving, whileSaving } from './lib/saving.ts';
import { MOBILE, useMedia } from './lib/useMedia.ts';
import { backSettled, closeAll, keepingDepth } from './components/backClose.ts';
import { unlocked } from './lib/openPath.ts';
import { keptSearch, valueParam } from './lib/valueParam.ts';
import { setPrivate, usePrivate } from './lib/privacy.ts';
import { usePullToRefresh } from './lib/usePullToRefresh.ts';
import { ListMenu } from './components/ListMenu.tsx';
import { PortfolioSkeleton } from './components/Skeleton.tsx';
import { SyncStatus } from './components/SyncStatus.tsx';
import { TouchedOrdersButton, touchedDraft } from './components/TouchedOrders.tsx';
import { UpdateBanner } from './components/UpdateBanner.tsx';
import { SymbolPicker } from './features/items/SymbolPicker.tsx';
import { boughtDraft, incomeDraft, soldDraft } from './features/items/boughtDraft.ts';
import { afterTrade } from './features/watchlist/afterTrade.ts';
import { undoPatches, type OperationTrace } from './features/watchlist/tradeUndo.ts';
import type { PreviewPick } from './features/search/SymbolPreview.tsx';
import { useRecentSymbols, useRememberSymbol } from './lib/recentSymbols.ts';
import { preloadCandleChart } from './features/watchlist/LazyCandleChart.tsx';
import { preloadValue } from './features/watchlist/WatchlistTable.tsx';
import { slowConnection } from './lib/connection.ts';
import { preloadQuietly } from './lib/missingChunk.ts';
import { retryableLazy, SectionBoundary } from './lib/sectionBoundary.tsx';

// Lo que no hace falta para pintar la lista va en trozos aparte, que se descargan al usarlos. Si una descarga falla
// (sin conexión), el siguiente intento la vuelve a pedir (ver `lib/sectionBoundary.tsx`).
const loadCartera = () => import('./features/cartera/CarteraPage.tsx').then((m) => ({ default: m.CarteraPage }));
const CarteraPage = retryableLazy(loadCartera);
// Quien abre directamente la Cartera (por la dirección o por ser lo último que vio) necesita su trozo seguro: se pide ya,
// mientras contesta la sesión, y no cuando llegan los datos. Sin sesión se verá la portada, que no lo usa; en la demo no
// hay sesión que esperar y competiría con sus datos (medido: 150 ms más lenta).
if (!DEMO && sessionHinted() && (parseRoute(window.location.pathname)?.page ?? localStorage.getItem(LS_PAGE)) === 'cartera') {
  void loadCartera().catch(() => undefined);
}
const loadOperation = () => import('./features/cartera/NewOperation.tsx');
const NewOperation = retryableLazy(() => loadOperation().then((m) => ({ default: m.NewOperation })));
const ItemDialog = retryableLazy(() => import('./features/items/ItemDialog.tsx').then((m) => ({ default: m.ItemDialog })));
const SettingsDialog = retryableLazy(() => import('./features/settings/SettingsDialog.tsx').then((m) => ({ default: m.SettingsDialog })));
const AlertsDialog = retryableLazy(() => import('./features/alerts/AlertsDialog.tsx').then((m) => ({ default: m.AlertsDialog })));
const SymbolPreview = retryableLazy(() => import('./features/search/SymbolPreview.tsx').then((m) => ({ default: m.SymbolPreview })));
const AppTour = retryableLazy(() => import('./features/tour/AppTour.tsx'));
// Lo que va detrás de una operación viene con su formulario: tras publicar otra versión, pedirlo entonces recargaba la app y se perdía.
const LevelsAfterBuy = retryableLazy(() => loadOperation().then((m) => ({ default: m.LevelsAfterBuy })));
const DIALOGS = [LevelsAfterBuy, ItemDialog, SettingsDialog, AlertsDialog, SymbolPreview, AppTour];

const LS_TOUR = 'watchlist.tourSeen';
const LS_CARTERA_TOUR = 'watchlist.cartera.tourSeen';

function useNow(ms: number) {
  const [now, setNow] = useState(Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), ms);
    return () => clearInterval(t);
  }, [ms]);
  return now;
}

/** La pantalla la decide la URL; una ruta desconocida (o /) lleva a la última que se vio. */
/** Pulsar la pestaña de la página abierta sube al principio, como en las demás apps. */
function scrollToTop() {
  const reduce = window.matchMedia?.('(prefers-reduced-motion: reduce)').matches ?? false;
  window.scrollTo({ top: 0, behavior: reduce ? 'auto' : 'smooth' });
}

/** Sin conexión lo dice ya la cabecera. */
const refreshError = (e: unknown) => { if (navigator.onLine !== false) toastError('No se pudieron actualizar las cotizaciones.')(e); };

export function App() {
  const { pathname, search } = useLocation();
  const route = parseRoute(pathname);
  if (!route) return <Navigate to={lastPath() + keptSearch(search)} replace />;
  return <AppScreen route={route} />;
}

function AppScreen({ route }: { route: AppRoute }) {
  const navigate = useNavigate();
  const go = useGo();
  const { pathname, search } = useLocation();
  const settingsQ = useSettings();
  const listsQ = useLists();
  const settings = settingsQ.data ?? DEFAULT_SETTINGS;
  const lists = useMemo(() => listsQ.data ?? [], [listsQ.data]);

  // Lista abierta: la de la URL; en la cartera, la última que se vio (para volver a ella y para añadir valores).
  const [lastListId, setLastListId] = useState<number | null>(() => Number(localStorage.getItem(LS_LIST)) || null);
  const routeListId = route.page === 'lista' ? route.listId : null;
  const listId = route.page === 'lista' ? (routeListId ?? lastListId) : lastListId;
  useEffect(() => {
    if (routeListId != null) setLastListId(routeListId);
  }, [routeListId]);
  const isVisited = listId === VISITED_LIST_ID;
  const recent = useRecentSymbols();
  const rememberSymbol = useRememberSymbol();
  const visitedList = useMemo(() => ({ id: VISITED_LIST_ID, name: VISITED_LIST_NAME, itemCount: recent.length }), [recent.length]);
  /** Las listas del selector: las propias y, aparte, «Visitados». */
  const menuLists = useMemo(() => [...lists, visitedList], [lists, visitedList]);
  useEffect(() => {
    if (!lists.length || listId === VISITED_LIST_ID || lists.some((l) => l.id === listId)) return;
    // Lista que ya no existe (o ninguna elegida): se abre la primera, sin dejar la ruta mala en el historial.
    if (route.page === 'lista') keepingDepth(() => navigate(listPath(lists[0]!.id), { replace: true }));
    else setLastListId(lists[0]!.id);
  }, [lists, listId, route.page, navigate]);
  // /lista sin número, con una lista ya recordada: la URL pasa a nombrarla.
  useEffect(() => {
    if (route.page === 'lista' && routeListId == null && listId != null && (listId === VISITED_LIST_ID || lists.some((l) => l.id === listId))) keepingDepth(() => navigate(listPath(listId), { replace: true }));
  }, [route.page, routeListId, listId, lists, navigate]);
  useEffect(() => {
    if (listId) localStorage.setItem(LS_LIST, String(listId));
  }, [listId]);

  // El código del gráfico de velas se baja en un rato libre tras arrancar: el primer gráfico que se abra no espera.
  // La ficha (sin el gráfico) pesa poco y se baja siempre.
  // En una conexión lenta el gráfico no se adelanta: competiría con los datos de la pantalla que se está abriendo.
  useEffect(() => {
    const slow = slowConnection();
    const idle = window.requestIdleCallback ?? ((f: () => void) => window.setTimeout(f, 2000));
    const cancel = window.cancelIdleCallback ?? window.clearTimeout;
    const id = idle(() => { preloadValue(); if (!slow) preloadCandleChart(); }, { timeout: 5000 });
    return () => cancel(id);
  }, []);

  useEffect(() => applyColors(settings.colors), [settings.colors]);
  useEffect(() => applyAppearance(settings), [settings.theme, settings.density, settings.fontSize]); // eslint-disable-line react-hooks/exhaustive-deps

  // Página visible: una lista de vigilancia o la cartera real.
  const page = route.page;
  useEffect(() => localStorage.setItem(LS_PAGE, page), [page]);
  const onPortfolio = page === 'cartera';
  /** Ir a la cartera: se queda en la pestaña abierta si ya se está en ella; si no, en la última que se usó. */
  const goCartera = useCallback(() => {
    if (route.page !== 'cartera') switchSection(pathname, lastCarteraPath(), go);
  }, [route.page, pathname, go]);
  // La cartera es el destino más probable: su trozo se descarga solo, poco después de arrancar.
  useEffect(() => {
    if (slowConnection()) return;
    const id = window.setTimeout(() => void preloadQuietly(loadCartera), 2000);
    return () => window.clearTimeout(id);
  }, []);

  // Precios casi en directo solo de la pantalla abierta: la lista en «Vigilar», la cartera en «Cartera».
  const wl = useWatchlist(listId, settings.refreshSeconds, !onPortfolio);
  // La cartera se refresca al ritmo normal solo cuando se está viendo; si no, cada 5 min (para el contador).
  const pf = usePortfolio(onPortfolio ? settings.refreshSeconds : 300, true, onPortfolio);
  const carteraModel = useCarteraModel(pf.data);
  const refresh = useForceRefresh();
  const qc = useQueryClient();
  const [pfRefreshing, setPfRefreshing] = useState(false);
  const refreshPortfolio = async () => {
    setPfRefreshing(true);
    try {
      await forceRefresh(qc, keys.portfolio, async () => withItsPrefs(qc, qc.getQueryData<CarteraView>(keys.portfolio), await api.portfolio(true), api.prefs));
    } catch (e) {
      refreshError(e);
    } finally {
      setPfRefreshing(false);
    }
  };
  const [buyDraft, setBuyDraft] = useState<OperationDraft | null>(null);
  const clearDraft = useCallback(() => setBuyDraft(null), []);
  const phone = useMedia(MOBILE);
  /** Lo que cada operación recién apuntada ha cambiado en Vigilar, por si se deshace desde su propio aviso. */
  const traces = useRef(new WeakMap<OperationInput, OperationTrace>());
  const startTrace = (op: OperationInput) => {
    const trace: OperationTrace = { undone: false, pending: [], changes: [] };
    traces.current.set(op, trace);
    return trace;
  };
  /**
   * Un paso que va detrás de una operación ya guardada: si falla, el aviso dice que lo primero sí se guardó (el mensaje
   * del error, «No se pudo guardar», hacía apuntarla dos veces) y «Reintentar» repite solo este paso.
   */
  const followUp = (trace: OperationTrace, failed: string, step: () => Promise<void>): Promise<void> => {
    const run = whileSaving(step()).catch(() => {
      if (!trace.undone) trace.notice = toast(offlineHint(failed), { kind: 'error', action: { label: 'Reintentar', onClick: () => followUp(trace, failed, step) } });
    });
    trace.pending.push(run);
    return run;
  };
  /** Cambia un valor de Vigilar dejando apuntado cómo estaba (también si la respuesta no llega: pudo guardarse). */
  const changeItem = (trace: OperationTrace, item: Item, patch: ItemPatch): Promise<unknown> => {
    if (trace.undone) return Promise.resolve();
    const sent = patchItem(item, patch, { sent: (data, now) => trace.changes.push({ item: now, patch: data }) });
    trace.pending.push(sent);
    return sent;
  };
  /** Compra o venta deshecha: la orden y los precios que cambió vuelven a estar como estaban. */
  const restoreTrade = async (trace: OperationTrace) => {
    if (!trace.changes.length) return;
    const now = await api.items();
    const back = undoPatches(trace.changes, now);
    const orders = !DEMO && back.some((b) => b.patch.orderActive || b.patch.sellOrderActive);
    // El servidor olvida la orden tocada al pedírselas con ella quitada; si no, la recordaría como ya revisada.
    if (orders) await api.touchedOrders();
    for (const b of back) await putItem(now.find((i) => i.id === b.id)!, b.patch);
    // Y vuelve a contar como tocada si el precio sigue ahí.
    if (orders) await api.checkTouchedOrders().catch(() => undefined);
    await invalidateUserData(qc, USER_DATA.items);
  };
  /** Tras apuntar la compra de una orden tocada: proponer cómo quedan los precios de compra. */
  const [levelsAfter, setLevelsAfter] = useState<{ groups: Item[][]; named: boolean; bought: number; currency: string; side: 'buy' | 'sell'; trace: OperationTrace } | null>(null);
  const proposeLevels = (trace: OperationTrace, symbol: string | null, op: Pick<OperationInput, 'type' | 'date' | 'price'>, currency: string) => {
    if (op.type !== 'buy' && op.type !== 'sell') return;
    const side = op.type;
    void qc.fetchQuery({ queryKey: keys.items, queryFn: api.items }).finally(trackSaving(() => true)).then((items) => {
      const groups = afterTrade(items, symbol, op);
      if (groups.length && !trace.undone) setLevelsAfter({ groups, named: groups.flat().length > 1, bought: op.price!, currency, side, trace });
    }, () => undefined); // la operación ya está guardada: sin esta ayuda no pasa nada
  };
  /** La cartera para apuntar en ella; sin ella todavía (cargando o con error), antes se pide, y luego quizá ya no se quiera. */
  const loadedModel = async (wanted = () => true) => {
    if (carteraModel) return carteraModel;
    const { data, error } = await pf.refetch({ cancelRefetch: false });
    if (!wanted()) return;
    if (!data) toastError('No se pudo cargar la cartera.')(error);
    return data && buildModel(data);
  };
  const reviewTouched = async (o: TouchedOrder) => {
    const model = await loadedModel();
    if (!model) return;
    const find = holdingFinder(model.valuation.open);
    let held = find(o.symbol, o.isin);
    // Sin ISIN guardado, el de la cotización, como en la tabla: puede que lo tengas en otra bolsa.
    if (!held && !o.isin) {
      const quotes = await qc.fetchQuery({ queryKey: ['portfolio-symbol', o.symbol], queryFn: () => api.quotes([o.symbol]), staleTime: 60_000 }).catch(() => []);
      held = find(o.symbol, quotes[0]?.isin);
    }
    setBuyDraft({
      ...touchedDraft(o, held),
      onSaved: (op) => {
        // La orden ya está en la cartera: se quita de la ficha y de la lista de tocadas.
        const sell = o.side === 'sell';
        const trace = startTrace(op);
        trace.restore = () => restoreTrade(trace);
        void followUp(trace, `La ${sell ? 'venta' : 'compra'} se ha guardado, pero no se pudo cerrar la orden de la ficha.`, async () => {
          const item = (await api.items()).find((i) => i.id === o.itemId);
          if (item) await changeItem(trace, item, sell
            ? { sellOrderActive: false, sellOrderPrice: null, sellOrderUntil: null }
            : { orderActive: false, orderPrice: null, orderUntil: null });
          if (trace.undone) return;
          await api.dismissTouchedOrder(o.itemId, sell ? 'sell' : 'buy').catch(() => undefined);
          await invalidateUserData(qc, USER_DATA.items);
          // Los precios que ha cumplido, en esa lista y en las demás donde esté el valor.
          proposeLevels(trace, o.symbol, { type: sell ? 'sell' : 'buy', date: localToday(), price: o.orderPrice }, o.currency);
        });
      },
    });
  };
  /** Tras apuntar un split: los precios de Vigilar y los avisos que siguen en la escala de antes pasan a la de ahora. */
  const adjustToSplit = (trace: OperationTrace, symbol: string | null, ratio: number | null | undefined, date: string) => {
    if (!symbol || !ratio) return;
    type Change = { run: () => Promise<unknown>; back: () => Promise<unknown> };
    const refresh = () => Promise.all([invalidateUserData(qc, USER_DATA.items), qc.invalidateQueries({ queryKey: keys.settings })]);
    let vigilar = false;
    // Se calculan una vez: al reintentar solo faltan los que no se guardaron.
    let left: Change[] | undefined;
    const sent = new Set<Change>();
    let restored = false;
    const restore = async () => {
      if (restored || !sent.size) return;
      for (const c of sent) await c.back();
      restored = true;
      await refresh();
    };
    trace.restore = restore;
    void followUp(trace, 'El split se ha guardado, pero no se pudieron ajustar tus precios de Vigilar.', async () => {
      if (!left) {
        const sym = symbol.toUpperCase();
        const items = (await qc.fetchQuery({ queryKey: keys.items, queryFn: api.items })).filter((i) => i.symbol === sym);
        const alerts = (await api.settings()).priceAlerts.filter((a) => a.symbol === sym);
        if (!items.length && !alerts.length) return;
        const { afterSplit, alertsAfterSplit, sendAlert } = await loadOperation();
        const now = (await api.quotes([symbol])).find((q) => q.symbol === sym)?.price;
        if (!now) return;
        const prices = items.flatMap((i): Change[] => {
          const c = afterSplit(i, ratio, now, date);
          return c ? [{ run: () => patchItem(i, c.patch), back: () => patchItem({ ...i, ...c.patch } as Item, c.before, { undo: true }) }] : [];
        });
        vigilar = prices.length > 0;
        const moved = alertsAfterSplit(alerts, sym, ratio, now, date);
        prices.push(...moved.map(({ before, after }): Change => ({
          run: () => sendAlert('PUT', after.id, after),
          // El que se haya borrado o cambiado después se queda como esté.
          back: async () => {
            const is = (await api.settings()).priceAlerts.find((a) => a.id === after.id);
            if (is?.price === after.price) await sendAlert('PUT', before.id, before);
          },
        })));
        left = prices;
      }
      while (left.length && !trace.undone) {
        const c = left[0]!;
        sent.add(c);
        await c.run();
        left.shift();
      }
      if (!sent.size || trace.undone) return;
      await refresh();
      trace.notice = toast(`Tus precios${vigilar ? ' de Vigilar' : ''}, ajustados al split.`, { action: { label: 'Deshacer', onClick: restore } });
    });
  };
  const operationUndone = (op: OperationInput) => {
    setLevelsAfter(null);
    const trace = traces.current.get(op);
    if (!trace) return;
    trace.undone = true;
    if (trace.notice != null) dismissToast(trace.notice);
    const failed = op.type === 'split'
      ? 'El split se ha deshecho, pero no se pudieron devolver tus precios de Vigilar.'
      : `La ${op.type === 'sell' ? 'venta' : 'compra'} se ha deshecho, pero no se pudo dejar Vigilar como estaba.`;
    const run = async (): Promise<void> => {
      try {
        await Promise.allSettled(trace.pending);
        await trace.restore?.();
      } catch {
        toast(offlineHint(failed), { kind: 'error', action: { label: 'Reintentar', onClick: run } });
      }
    };
    void whileSaving(run());
  };
  /** Tras apuntar una compra o una venta: si ha cumplido un precio o la orden de ese valor en Vigilar, se ofrece ponerlos al día. */
  const operationSaved = (op: OperationInput, symbol: string | null, currency: string, quoteCurrency: string | null) => {
    const trace = startTrace(op);
    if (op.type === 'split') return adjustToSplit(trace, symbol, op.splitRatio, op.date);
    trace.restore = () => restoreTrade(trace);
    // Apuntada en otra divisa que la de la cotización, su precio no se puede comparar con los tuyos.
    if (quoteCurrency == null || quoteCurrency === currency) proposeLevels(trace, symbol, op, currency);
  };
  /** Valor de Vigilar al que ir al abrir su lista («Ver en Vigilar» desde la cartera). */
  const [locate, setLocate] = useState<number | null>(null);
  const { create: createList, rename: renameList } = useListMutations();
  const selectedList = isVisited ? visitedList : lists.find((list) => list.id === listId);
  // El título nombra la pantalla: se distingue en las pestañas, en el historial y lo anuncia el lector de pantalla.
  const title = routeTitle(route, selectedList?.name);
  useEffect(() => {
    document.title = title;
  }, [title]);
  const now = useNow(10_000);

  const [editing, setEditing] = useState<WatchlistRow | 'new' | null>(null);
  /** Buscador de la cabecera: texto escrito y valor abierto en la ficha (esté o no en la lista). */
  const [peekQ, setPeekQ] = useState('');
  const [peek, setPeek] = useState<PreviewPick | null>(null);
  const peekNow = useRef(peek);
  useEffect(() => { peekNow.current = peek; });
  /** Apuntar una operación de un valor abierto. Sin la cartera todavía (cargando o con error), antes se pide. */
  const openOperation = async (draft: OperationDraft) => {
    const from = peekNow.current;
    // La ficha se ha cerrado o ha pasado a otro valor mientras tanto.
    if (await loadedModel(() => peekNow.current === from)) setBuyDraft(draft);
  };
  /** Valor ya elegido al añadirlo desde esa ficha. */
  const [prefill, setPrefill] = useState<PreviewPick | undefined>();
  /** Lista a la que se añade desde la ficha (puede no ser la abierta). */
  const [addTo, setAddTo] = useState<number | null>(null);
  /** Ajustes abiertos; con un apartado, abiertos en él (la lista vacía lleva a «Copias y Excel» para importar). */
  const [showSettings, setShowSettings] = useState<boolean | 'copias'>(false);
  const [showAlerts, setShowAlerts] = useState(false);
  const [tourOpen, setTourOpen] = useState(false);
  const [ask, promptEl] = usePrompt();

  const view = wl.data;
  const listShown = !DEMO && !wl.isPlaceholderData && view != null;
  useEffect(() => {
    if (!listShown || listId == null) return;
    const timer = window.setTimeout(() => keepListInSnapshot(qc, listId), 500);
    return () => window.clearTimeout(timer);
  }, [qc, listShown, listId]);
  // La lista abierta se ha borrado en otro sitio: al llegar las listas de ahora se pasa a la primera.
  const gone = (wl.error as { status?: number } | null)?.status === 404;
  useEffect(() => { if (gone) void qc.invalidateQueries({ queryKey: keys.lists }); }, [gone, qc]);
  // Sin datos, cada reintento volvía a «cargando»: la pantalla parpadeaba entre el error y el esqueleto.
  const wlFailed = !wl.data && wl.errorUpdateCount > 0;
  const pfFailed = !pf.data && pf.errorUpdateCount > 0;
  const [lastError, setLastError] = useState<Error | null>(null);
  const failure = onPortfolio ? pf.error : wl.error;
  useEffect(() => { if (failure) setLastError(failure); }, [failure]);
  // La cartera va siempre en euros, sea cual sea la divisa de Vigilar.
  const base = onPortfolio ? 'EUR' : view?.settings.baseCurrency ?? settings.baseCurrency;

  // Móvil: el buscador de la cabecera se despliega sobre ella al pulsar la lupa.
  const [searching, setSearching] = useState(false);
  const [shortcut] = useState(() => new URLSearchParams(window.location.search).get('atajo'));
  const openSearch = () => {
    flushSync(() => setSearching(true)); // el foco va en el mismo toque: así el iPhone abre el teclado
    document.getElementById('buscar-cualquier-valor')?.focus();
  };
  // «/» lleva al buscador, como en casi cualquier web.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== '/' || e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey) return;
      if ((e.target as HTMLElement).closest('input, textarea, select, [contenteditable]') || document.querySelector('dialog[open]')) return;
      e.preventDefault();
      openSearch();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);
  // El gráfico pide el buscador (su caja del símbolo, o empezar a escribir sobre él, como en TradingView).
  useEffect(() => {
    const onSearch = (e: Event) => {
      const q = (e as CustomEvent<{ q?: string }>).detail?.q ?? '';
      setPeekQ(q);
      flushSync(() => setSearching(true));
      document.getElementById('buscar-cualquier-valor')?.focus();
    };
    // La búsqueda de símbolos del propio gráfico abre el valor elegido.
    const onOpen = (e: Event) => {
      const r = (e as CustomEvent<SymbolSearchResult>).detail;
      const show = () => {
        rememberSymbol(r);
        setPeek({ symbol: r.symbol, name: r.name, isin: r.isin ?? null });
      };
      // Sobre la ficha de otro valor, la sustituye: lo que se esté escribiendo en ella se guarda o se pregunta.
      if (peekNow.current) void confirmLeave('preview').then((ok) => { if (ok) show(); });
      else show();
    };
    window.addEventListener('chart:search', onSearch);
    window.addEventListener('chart:open', onOpen);
    return () => {
      window.removeEventListener('chart:search', onSearch);
      window.removeEventListener('chart:open', onOpen);
    };
  }, [rememberSymbol]);
  const closeSearch = () => {
    setSearching(false);
    setPeekQ('');
  };

  // El tour se abre solo la primera vez, cuando ya hay datos que enseñar. En la demo no: se pide desde Ajustes.
  const hasTourData = onPortfolio ? (pf.data?.operations.length ?? 0) > 0 : (view?.rows.length ?? 0) > 0;
  const tourKey = onPortfolio ? LS_CARTERA_TOUR : LS_TOUR;
  useEffect(() => {
    if (DEMO || !hasTourData || localStorage.getItem(tourKey)) return;
    // Con la pantalla ya pintada: si aún carga, la guía se quedaba con el único paso que encontraba.
    const wait = setInterval(() => {
      // Y sin otra ventana delante (los precios que quedan tras la primera compra).
      if (!document.querySelector('[data-add-primary]') || document.querySelector('dialog[open]')) return;
      clearInterval(wait);
      setTourOpen(true);
    }, 200);
    return () => clearInterval(wait);
  }, [hasTourData, tourKey]);
  const closeTour = () => {
    localStorage.setItem(tourKey, '1');
    setTourOpen(false);
  };

  // Solo divisas principales: GBp (peniques) comparte tipo con GBP y no se repite.
  const fxChips = Object.entries((onPortfolio ? pf.data?.fx : view?.fx) ?? {}).filter(([c]) => c !== base && /^[A-Z]{3}$/.test(c));
  const fxStale = new Set((onPortfolio ? pf.data?.fxStale : view?.fxStale) ?? []);
  // Tirar hacia abajo para actualizar (en la app instalada): lo mismo que el botón ↻ de la cabecera.
  usePullToRefresh(() => (onPortfolio ? refreshPortfolio() : listId ? refresh.mutateAsync(listId).catch(refreshError) : undefined));
  const fetching = onPortfolio ? pf.isFetching || pfRefreshing : wl.isFetching || refresh.isPending;
  const generatedAt = onPortfolio ? pf.data?.generatedAt : view?.generatedAt;
  // Al abrir con la copia guardada y el servidor caído, lo primero que falla es la sesión: se dice ya, sin esperar a los precios.
  const session = useSession();
  const noSession = session.data === undefined && session.errorUpdateCount > 0;
  // Los precios ya llegan: la sesión se pide ya, sin esperar a su siguiente reintento (hasta 30 s con el aviso puesto).
  const pricesAt = onPortfolio ? pf.dataUpdatedAt : wl.dataUpdatedAt;
  const sessionAskedAt = useRef(0);
  useEffect(() => {
    if (!noSession || Date.now() - sessionAskedAt.current < 10_000) return;
    sessionAskedAt.current = Date.now();
    void qc.refetchQueries({ queryKey: ['session'] });
  }, [pricesAt, noSession, qc]);
  const refetchFailed = noSession || (onPortfolio ? pf.isRefetchError : wl.isRefetchError);
  const shownQuotes = onPortfolio ? Object.values(pf.data?.quotes ?? {}) : (view?.rows.map((r) => r.quote) ?? []);
  // Con conexión, uno o varios precios caducados no son un corte: se dice cuántos y sin rojo.
  const staleCount = shownQuotes.filter((q) => q?.stale).length;
  const outdated = staleCount ? `${count(staleCount, 'precio', 'precios')} sin actualizar` : fxStale.size ? 'Cambio de divisa sin actualizar' : '';
  // Solo la actualización pedida a mano: el refresco automático (cada 2 s) no cambia la cabecera.
  const manualRefreshing = onPortfolio ? pfRefreshing : refresh.isPending;
  const missingQuotes = onPortfolio
    ? (pf.data?.instruments ?? []).filter((i) => i.symbol && pf.data!.quotes[i.symbol]?.stale).map((i) => i.name ?? i.symbol!)
    : (view?.rows ?? []).filter((r) => !r.quote || r.quote.stale).map((r) => r.item.name ?? r.quote?.name ?? r.item.symbol);
  const online = useOnline();
  // Si no se pudo bajar (sin conexión), se vuelve a pedir al volver la red.
  const [Banners, setBanners] = useState<ComponentType | null>(null);
  useEffect(() => {
    if (!EMBED && online && !Banners) void preloadQuietly(() => import('./components/DeviceBanners.tsx').then((m) => setBanners(() => m.default)));
  }, [online, Banners]);
  const updateLabel = manualRefreshing ? 'Actualizando…'
    : !online ? `Sin conexión · precios de ${timeAgo(generatedAt, now)}`
    : refetchFailed ? `Sin conexión con el servidor · precios de ${timeAgo(generatedAt, now)}`
    : outdated ? outdated
    : `Actualizado ${timeAgo(generatedAt, now)}`;
  /** Con la cabecera estrecha: lo demás lo dice el botón de actualizar. */
  const shortLabel = manualRefreshing ? updateLabel : !online || refetchFailed ? 'Sin conexión' : 'Sin actualizar';
  // Lo que se anuncia al perder la conexión, sin el «hace 20 s»: dentro de la región viva, el tiempo relativo (que
  // cambia cada 10 s) hacía que el lector de pantalla repitiera el aviso entero una y otra vez.
  const offlineAnnouncement = manualRefreshing ? '' : !online ? 'Sin conexión: precios guardados' : refetchFailed ? 'Sin conexión con el servidor: precios guardados'
    : outdated;
  // Un cambio caducado lo explica una ayuda que también se abre con el teclado o con un toque: con solo `title`, quien
  // no usa ratón no sabía por qué salía el aviso.
  const fxBadges = fxChips.map(([currency, rate]) => fxStale.has(currency) ? (
    <HoverInfo key={currency} className="chip chip--stale" label={`${base}/${currency} ${num(rate, 4)}: cambio guardado`}
      trigger={<>{base}/{currency} <strong>{num(rate, 4)}</strong> ⚠</>}>
      1 {base} = {rate} {currency}. Cambio guardado: la fuente no responde y la valoración en esta divisa no está al día.
    </HoverInfo>
  ) : (
    <span key={currency} className="chip" title={`1 ${base} = ${rate} ${currency}`}>
      {base}/{currency} <strong>{num(rate, 4)}</strong>
    </span>
  ));

  // Con la app en segundo plano (pantalla apagada, ventana minimizada) el navegador para los
  // temporizadores. Si al volver los precios llevan más de dos ciclos sin renovarse, se piden ya.
  const ageMs = generatedAt ? now - Date.parse(generatedAt) : 0;
  const tooOld = ageMs > Math.max(2 * settings.refreshSeconds * 1000, 90_000);
  useEffect(() => {
    if (!tooOld || fetching || document.visibilityState !== 'visible') return;
    if (onPortfolio) void pf.refetch();
    else if (listId) void wl.refetch();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [tooOld, now]);
  // Precios viejos a la vista y los de ahora sin llegar (la copia de ayer con el servidor lento): se dice, tras un momento.
  const waitingLong = useSettled(tooOld, 3_000);
  const throttledUntil = onPortfolio ? pf.data?.throttledUntil : view?.throttledUntil;
  // Las pausas cortas (1–2 min, suelen pasar tras publicar una versión) no merecen aviso.
  const throttleLeftMs = throttledUntil ? Date.parse(throttledUntil) - now : 0;
  const throttleMin = throttleLeftMs > 3 * 60_000 ? Math.ceil(throttleLeftMs / 60_000) : null;

  const newList = async (): Promise<number | undefined> => {
    let id: number | undefined;
    const name = await ask('Nueva lista', 'Nombre de la lista', '', 'Crear lista', async (n) => { ({ id } = await createList.mutateAsync(n)); });
    if (!name || id == null) return;
    await backSettled();
    go(listPath(id));
    return id;
  };

  /** Lista propia donde se añade por defecto (en «Visitados», la primera). */
  const ownListId = isVisited ? (lists[0]?.id ?? null) : (listId ?? null);
  /** En «Visitados» no hay nada que editar: se abre la ficha, con «Añadir a…». */
  const peekRow = (row: WatchlistRow, among?: string[]) => setPeek({ symbol: row.item.symbol, name: row.item.name, isin: row.item.isin, among });

  const addFromPreview = (to: number) => {
    setPrefill(peek ?? undefined);
    setAddTo(to);
    setPeek(null);
    setEditing('new');
  };

  /** Lo que ya está en memoria de tus listas y tu cartera, para que el buscador lo ofrezca al instante. */
  const myValues = (): SymbolSearchResult[] => [
    ...qc.getQueriesData<{ rows: WatchlistRow[] }>({ queryKey: ['watchlist'] }).flatMap(([, v]) => v?.rows ?? []).map((r) => (
      { symbol: r.item.symbol, name: r.item.name ?? r.quote?.name ?? r.item.symbol, exchange: r.quote?.exchange ?? null, type: r.quote?.quoteType ?? null, isin: r.item.isin ?? r.quote?.isin })),
    ...(carteraModel?.valuation.open ?? []).filter((r) => r.instrument?.symbol).map((r) => (
      { symbol: r.instrument!.symbol!, name: r.name, exchange: r.quote?.exchange ?? null, type: r.quote?.quoteType ?? null, isin: r.instrument!.isin ?? r.quote?.isin })),
    ...recent,
  ];

  const openList = (id: number) => (onPortfolio ? switchSection(pathname, listPath(id), go) : go(listPath(id)));

  const renameCurrentList = async () => {
    if (!selectedList || isVisited) return;
    const { id, name } = selectedList;
    await ask('Renombrar lista', 'Nuevo nombre', name, 'Renombrar', async (n) => { if (n !== name) await renameList.mutateAsync({ id, name: n }); });
  };

  // En el móvil la cabecera se esconde al bajar y vuelve al subir (deja más pantalla para la lista y el gráfico).
  useEffect(() => {
    // También en tabletas y plegables (cualquier pantalla táctil): la cabecera de dos líneas quitaba mucho sitio.
    const mq = matchMedia(`${MOBILE}, (pointer: coarse)`);
    let last = window.scrollY;
    let hidden = false;
    const set = (h: boolean) => {
      if (h === hidden) return;
      hidden = h;
      document.documentElement.classList.toggle('topbar-hidden', h);
    };
    const onScroll = () => {
      const y = window.scrollY;
      if (!mq.matches || y < 60 || justPlaced(y)) set(false);
      else if (Math.abs(y - last) > 8) set(y > last);
      last = y;
    };
    window.addEventListener('scroll', onScroll, { passive: true });
    // Alto real de la cabecera (cambia con la letra y al partirse en dos líneas): los títulos de las columnas y el
    // selector Datos · Gráfico se quedan fijos justo debajo.
    const bar = document.querySelector<HTMLElement>('.topbar');
    let height = 0;
    const ro = bar ? new ResizeObserver(() => {
      if (height !== bar.offsetHeight) document.documentElement.style.setProperty('--topbar-h', `${height = bar.offsetHeight}px`);
    }) : null;
    if (bar) ro!.observe(bar);
    return () => {
      window.removeEventListener('scroll', onScroll);
      ro?.disconnect();
      document.documentElement.classList.remove('topbar-hidden');
    };
  }, []);

  /** Tras un diálogo que no se pudo abrir: se cierran todos y el siguiente intento vuelve a pedir su trozo. */
  const closeDialogs = () => {
    DIALOGS.forEach((d) => d.retry());
    setEditing(null);
    setPrefill(undefined);
    setAddTo(null);
    setPeek(null);
    setShowSettings(false);
    setShowAlerts(false);
    setTourOpen(false);
    setLevelsAfter(null);
    setBuyDraft(null);
  };

  // Al cambiar el modo privado se vuelve a pintar todo: los importes se formatean con él.
  const privateMode = usePrivate();

  // «Añadir» de la barra de abajo: el botón principal de la pantalla (valor en la lista, operación en la cartera).
  const addFromBar = (tries = 50) => {
    const btn = document.querySelector<HTMLButtonElement>('[data-add-primary]');
    if (btn && !btn.disabled) btn.click();
    // La pantalla aún carga: se abre en cuanto esté el botón, sin tener que volver a tocar.
    else if (tries > 0 && document.querySelector('#contenido .skel')) setTimeout(addFromBar, 100, tries - 1);
    else toast('Abre una lista tuya para añadir valores.');
  };

  // Atajos del icono (`manifest.webmanifest`): se quita de la dirección para que recargar o «Atrás» no lo repita, y con la
  // app bloqueada se espera a la huella. Solo abre lo de siempre: no guarda ni rellena nada.
  useEffect(() => {
    if (!shortcut) return;
    window.history.replaceState(window.history.state, '', window.location.pathname);
    const run = () => {
      if (document.documentElement.hasAttribute('data-locked')) return void setTimeout(run, 200);
      if (shortcut === 'operacion') addFromBar();
      else if (shortcut === 'buscar') openSearch();
    };
    setTimeout(run, 0);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps

  /** Va a la fila de un valor en su lista y, con `open`, abre su ficha. */
  const goToValue = (item: { id: number; listId: number }, open = false) => {
    const first = () => {
      if (open) openOnArrival();
      setLocate(item.id);
    };
    if (isHere(listPath(item.listId))) first();
    else go(listPath(item.listId), { first });
  };

  /** Abre la ficha de un valor desde un aviso (la campana o la notificación): en su lista o, si no está en ninguna, la previa. */
  const lastOpen = useRef(0);
  const openValue = async (symbol: string, fromNotification = false) => {
    const mine = ++lastOpen.current;
    // La lista que ya está cargada contesta sin pedir nada; y si la petición falla, puede haber llegado mientras.
    const here = () => (listId == null || listId === VISITED_LIST_ID ? undefined
      : qc.getQueryData<WatchlistView>(keys.watchlist(listId))?.rows.find((r) => r.item.symbol === symbol)?.item);
    const item = here()
      ?? await qc.fetchQuery({ queryKey: keys.items, queryFn: api.items }).then((all) => all.find((i) => i.symbol === symbol && i.listId === listId) ?? all.find((i) => i.symbol === symbol), () => here());
    // Otro aviso tocado mientras: vale el último, y lo que hubiera abierto el anterior se cierra.
    if (mine !== lastOpen.current || (fromNotification && !(await closeAll())) || mine !== lastOpen.current) return;
    // También lo que aún no ha llegado a salir (se descarga al abrirse).
    setPeek(null);
    setLocate(null);
    if (!item) return setPeek({ symbol });
    await backSettled();
    if (mine !== lastOpen.current) return;
    goToValue(item, true);
  };
  // Notificación tocada, con la app cerrada o abierta: `/lista/4?valor=IBE.MC`.
  useEffect(() => {
    const symbol = valueParam(search);
    if (!symbol) return;
    // Fuera de la dirección: ni recargar ni «Atrás» la vuelven a abrir.
    // Con el mismo estado del historial, que lleva las ventanas abiertas (`backClose.ts`); el enrutador se entera por el aviso.
    window.history.replaceState(window.history.state, '', window.location.pathname);
    window.dispatchEvent(new PopStateEvent('popstate'));
    void unlocked().then(() => openValue(symbol, true));
  }, [search]); // eslint-disable-line react-hooks/exhaustive-deps

  return (
    <PricesOffline value={!online ? 'Sin conexión: precio guardado' : refetchFailed ? 'Sin conexión con el servidor: precio guardado' : ''}>
    <div className="app">
      <a className="skip-link" href="#contenido">Saltar al contenido</a>
      {DEMO && !EMBED && (
        <p className="demo-banner" role="status">
          <strong>Modo demo.</strong> <span className="demo-banner__detail">Datos ficticios: los cambios se pierden al recargar.</span>
          <a href="/">Salir y crear una cuenta</a>
        </p>
      )}
      <header className={`topbar${searching ? ' topbar--searching' : ''}`} onKeyDown={(e) => e.key === 'Escape' && searching && closeSearch()}>
        <div className="brand">
          <img src={APP_ICON} alt="" width={24} height={24} />
          <span className="brand__name">{APP_NAME}</span>
        </div>

        <nav className={`tabs${onPortfolio ? ' tabs--portfolio' : ''}`} aria-label="Listas">
          {/* Móvil: en la cartera, el nombre de una lista de vigilancia ahí arriba despistaba. */}
          {onPortfolio && <span className="topbar__section">Cartera</span>}
          {/* Sin listas todavía (cargando) no hay selector: solo la pestaña de la cartera. */}
          {lists.length > 0 && (
            <ListMenu
              variant={phone ? 'title' : 'tab'}
              onRename={() => void renameCurrentList()}
              lists={menuLists}
              currentId={listId ?? null}
              active={!onPortfolio}
              creating={createList.isPending}
              onSelect={openList}
              onNew={newList}
            />
          )}
          <span className="tabs__sep" aria-hidden />
          <button
            type="button"
            className={`tab${onPortfolio ? ' tab--active' : ''}`}
            aria-current={onPortfolio ? 'page' : undefined}
            data-tour="portfolio"
            onClick={goCartera}
            title="Lo que ya tienes comprado"
          >
            Cartera
            {carteraModel && <span className="tab__count">{heldCount(carteraModel.valuation)}</span>}
          </button>
        </nav>

        <div className="topbar__search" role="search">
          <SymbolPicker
            inputId="buscar-cualquier-valor"
            className="combo--topbar"
            placeholder="Buscar cualquier valor…"
            value={peekQ}
            onChange={setPeekQ}
            recent={recent}
            mine={myValues}
            onPick={(r) => {
              rememberSymbol(r);
              setPeek({ symbol: r.symbol, name: r.name, isin: r.isin ?? null });
              setPeekQ('');
              setSearching(false);
            }}
          />
          <button type="button" className="icon-btn topbar__search-close" aria-label="Cerrar el buscador" onClick={closeSearch}>✕</button>
        </div>

        <div className="topbar__right">
          <button type="button" className="btn btn--ghost btn--icon topbar__search-toggle" aria-label="Buscar cualquier valor" title="Buscar cualquier valor" onClick={openSearch}>
            <span className="btn__icon">
              <Icon name="search" size={20} />
            </span>
          </button>
          {fxBadges.length > 0 && <div className="topbar__fx">{fxBadges}</div>}
          {/* Un corte de segundos lo dice el botón de actualizar; el texto, cuando los precios ya son viejos. */}
          {(outdated || waitingLong || !online || (refetchFailed && now - Date.parse(generatedAt ?? '') > 60_000)) && <span className={`updated updated--${online && !refetchFailed ? 'partial' : 'stale'}`} data-short={shortLabel}><span>{updateLabel}</span></span>}
          <span className="sr-only" role="status">{offlineAnnouncement}</span>
          <SyncStatus
            label={updateLabel}
            tone={refetchFailed || !online ? 'stale' : outdated || waitingLong ? 'partial' : 'ok'}
            quotes={shownQuotes}
            missing={missingQuotes}
            spinning={manualRefreshing}
            disabled={onPortfolio ? pfRefreshing : !listId || refresh.isPending}
            onRefresh={() => (onPortfolio ? void refreshPortfolio() : listId && refresh.mutate(listId, { onError: refreshError }))}
          />
          {!DEMO && <TouchedOrdersButton onReview={(o) => void reviewTouched(o)} />}
          <button
            type="button"
            className={`btn btn--ghost btn--icon topbar__private${privateMode ? ' is-on' : ''}`}
            aria-pressed={privateMode}
            aria-label="Modo privado: ocultar mis importes"
            title={privateMode ? 'Modo privado puesto: pulsa para ver los importes' : 'Modo privado: ocultar mis importes'}
            onClick={() => setPrivate(!privateMode)}
          >
            <span className="btn__icon">
              <Icon name={privateMode ? 'eyeOff' : 'eye'} size={20} />
            </span>
          </button>
          <button type="button" className="btn btn--ghost btn--icon" data-tour="alerts" aria-label="Avisos" title="Avisos" onClick={() => setShowAlerts(true)}>
            <span className="btn__icon">
              <Icon name="bell" size={20} />
            </span>
          </button>
          <button type="button" className="btn btn--ghost btn--icon" data-tour="settings" aria-label="Ajustes" title="Ajustes" onClick={() => setShowSettings(true)}>
            <span className="btn__icon">
              <Icon name="gear" size={20} />
            </span>
          </button>
        </div>
      </header>

      {/* En el móvil, lo de cada día abajo, al alcance del pulgar. La cabecera de arriba se queda con la lista.
          Igual que en Loopdeck, Ascension y porrApp: cápsula flotante solo con iconos y un resalte que se
          desliza a la página abierta (Lista o Cartera; los otros botones abren su panel). */}
      <nav className="bottombar" aria-label="Navegación" style={{ '--nav-count': 5, '--nav-active': onPortfolio ? 1 : 0 } as CSSProperties}>
        <span className="bottombar__pill" aria-hidden />
        <button type="button" className={!onPortfolio ? 'on' : undefined} aria-current={!onPortfolio ? 'page' : undefined} title="Lista"
          onClick={() => { if (!onPortfolio) scrollToTop(); else { const id = listId ?? lists[0]?.id; if (id != null) openList(id); } }}>
          <Icon name="list" size={24} /><span className="sr-only">Lista</span>
        </button>
        <button type="button" className={onPortfolio ? 'on' : undefined} aria-current={onPortfolio ? 'page' : undefined} title="Cartera"
          onClick={() => (onPortfolio ? scrollToTop() : goCartera())}>
          <Icon name="briefcase" size={24} /><span className="sr-only">Cartera</span>
        </button>
        <button type="button" title="Añadir" onClick={() => addFromBar()}>
          <Icon name="plus" size={24} /><span className="sr-only">Añadir</span>
        </button>
        <button type="button" title="Buscar" onClick={openSearch}>
          <Icon name="search" size={24} /><span className="sr-only">Buscar</span>
        </button>
        <button type="button" title="Avisos" onClick={() => setShowAlerts(true)}>
          <Icon name="bell" size={24} /><span className="sr-only">Avisos</span>
        </button>
      </nav>

      <main className="content" id="contenido" tabIndex={-1} data-path={pathname}>
        <h1 className="sr-only">{title}</h1>
        <UpdateBanner />
        {Banners && <Banners />}
        {throttleMin != null && (
          <p className="notice" role="status">
            La fuente de precios ha pedido ir más despacio. Mientras tanto ves los últimos precios guardados; se vuelve a consultar en{' '}
            {throttleMin} min.
          </p>
        )}
        {onPortfolio ? (
          <SectionBoundary label="la cartera" onReset={CarteraPage.retry}>
          <Suspense fallback={<PortfolioSkeleton />}>
            <CarteraPage
              model={carteraModel}
              isPending={pf.isPending && !pfFailed}
              error={pfFailed ? pf.error ?? lastError : pf.error}
              onRetry={() => void pf.refetch()}
              draft={peek ? null : buyDraft}
              onDraftUsed={clearDraft}
              onOperationSaved={operationSaved}
              onOperationUndone={operationUndone}
              onWatch={(value, item) => {
                if (!item) return setPeek(value);
                goToValue(item);
              }}
            />
          </Suspense>
          </SectionBoundary>
        ) : (
          <WatchlistPage
            view={view}
            listId={listId}
            isVisited={isVisited}
            settings={settings}
            baseCurrency={base}
            loading={wl.isPending && listId != null && !wlFailed}
            failed={wlFailed}
            error={wl.error ?? lastError}
            onRetry={() => void wl.refetch()}
            quoteInfo={fxBadges}
            holdings={carteraModel?.valuation.open}
            touring={tourOpen}
            onEdit={setEditing}
            onPeek={peekRow}
            onBought={(row) => openOperation(boughtDraft(row))}
            onSold={(row, holding) => openOperation(soldDraft(row, holding))}
            onIncome={(row, holding) => openOperation(incomeDraft(row, holding))}
            locate={locate}
            onLocated={() => setLocate(null)}
            onImport={() => setShowSettings('copias')}
          />
        )}
      </main>

      {promptEl}
      {/* Si un diálogo no se puede abrir (su trozo no baja), se avisa y se cierra; el resto de la app sigue. */}
      <SectionBoundary label="esta ventana" asToast onReset={closeDialogs}>
      <Suspense fallback={null}>
        {editing && (addTo ?? ownListId) && (
          <ItemDialog
            listId={editing === 'new' ? (addTo ?? ownListId)! : editing.item.listId}
            row={editing === 'new' ? null : editing}
            settings={view?.settings ?? settings}
            fx={view?.fx ?? {}}
            prefill={editing === 'new' ? prefill : undefined}
            onClose={() => {
              setEditing(null);
              setPrefill(undefined);
              setAddTo(null);
            }}
            onAdded={(id) => {
              // A la fila nueva: en una lista ordenada por cercanía quedaba fuera de la pantalla y parecía no haberse añadido.
              // Tras cerrarse del todo el diálogo: su vuelta atrás en el historial repone el desplazamiento.
              const to = addTo ?? ownListId;
              void backSettled().then(() => {
                if (to != null) goToValue({ id, listId: to });
                else setLocate(id);
              });
            }}
          />
        )}
        {/* Las ventanas que se abren encima de la ficha van detrás de ella: los avisos salen en el último diálogo de la página. */}
        {peek && (
          <SymbolPreview
            pick={peek}
            existing={isVisited ? undefined : view?.rows.find((r) => r.item.symbol === peek.symbol.toUpperCase())}
            saved={isVisited ? view?.rows.find((r) => r.item.symbol === peek.symbol.toUpperCase()) : undefined}
            settings={view?.settings ?? settings}
            lists={lists}
            listId={isVisited ? null : ownListId}
            holdings={carteraModel?.valuation.open}
            onBought={(row) => openOperation(boughtDraft(row))}
            onSold={(row, holding) => openOperation(soldDraft(row, holding))}
            onIncome={(row, holding) => openOperation(incomeDraft(row, holding))}
            onAdd={addFromPreview}
            onNewList={() => void newList().then((id) => id && addFromPreview(id))}
            onPick={setPeek}
            onEdit={(row) => {
              setPeek(null);
              setEditing(row);
            }}
            onClose={() => setPeek(null)}
          />
        )}
        {/* Cada una con su espera: mientras baja su trozo, la ficha de debajo no se esconde. */}
        <Suspense fallback={null}>
        {buyDraft && (!onPortfolio || peek) && carteraModel && (
          <NewOperation model={carteraModel} draft={buyDraft} onClose={clearDraft} onCreated={operationSaved} onUndone={operationUndone} />
        )}
        </Suspense>
        <Suspense fallback={null}>
        {levelsAfter && (
          <LevelsAfterBuy
            key={levelsAfter.groups[0]![0]!.id}
            items={levelsAfter.groups[0]!}
            // En varias listas con precios distintos se pregunta por cada una, diciendo cuál es.
            lists={levelsAfter.named
              ? levelsAfter.groups[0]!.map((i) => `«${lists.find((l) => l.id === i.listId)?.name ?? 'otra lista'}»`).join(' y ')
              : undefined}
            bought={levelsAfter.bought}
            currency={levelsAfter.currency}
            side={levelsAfter.side}
            update={(item, patch) => changeItem(levelsAfter.trace, item, patch)}
            onClose={() => setLevelsAfter((l) => (l && l.groups.length > 1 ? { ...l, groups: l.groups.slice(1) } : null))}
          />
        )}
        </Suspense>
        {tourOpen && !levelsAfter && <AppTour key={page} portfolio={onPortfolio} onClose={closeTour} />}
        {showSettings && (
          <SettingsDialog
            settings={settings}
            lists={lists}
            initialSection={showSettings === 'copias' ? 'copias' : undefined}
            onClose={() => setShowSettings(false)}
            onStartTour={() => {
              setShowSettings(false);
              setTourOpen(true);
            }}
          />
        )}
        {showAlerts && (
          <AlertsDialog
            mine={myValues}
            onClose={() => setShowAlerts(false)}
            onOpen={(symbol) => void openValue(symbol)}
          />
        )}
      </Suspense>
      </SectionBoundary>
    </div>
    </PricesOffline>
  );
}
