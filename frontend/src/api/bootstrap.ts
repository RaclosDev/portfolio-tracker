import { DEFAULT_SETTINGS, VISITED_LIST_ID } from '@/shared';
import type { QueryClient, QueryKey } from '@tanstack/react-query';
import { touchedKey } from '../components/TouchedOrders.tsx';
import { api, AUTH_CHANGED, DEMO, LS_PENDING_DRAWINGS, LS_SNAPSHOT, type Bootstrap, type Prefs } from './client.ts';
import { keys, prefetchForOffline } from './hooks.ts';
import { prefetchHistory } from './savedHistory.ts';
import { claimLocalPrefs, discardPending, dropLocalPrefs, restorePending, settlePending, uploadLocalPrefs } from '../lib/accountPrefs.ts';
import { preloadQuietly } from '../lib/missingChunk.ts';
import { discardAll } from '../lib/saving.ts';
import { shapes } from './responseBody.ts';
import { beforeAsking, isAffected } from './userData.ts';
import { LS_LIST, LS_PAGE } from '../routes.ts';

export { LS_LIST, LS_PAGE };

/** Pasado este tiempo la copia guardada se descarta: mejor esqueletos que datos de hace días. */
const SNAPSHOT_MAX_AGE_MS = 3 * 24 * 3600_000;

interface Snapshot { account: string; savedAt: number; data: Bootstrap }

/** Los dibujos que quedaron sin enviar en este navegador. Su código va con el gráfico: solo se baja si hay alguno. */
function restoreDrawings(qc: QueryClient, account: string) {
  if (!localStorage.getItem(LS_PENDING_DRAWINGS)?.includes('[{')) return;
  void preloadQuietly(() => import('../features/watchlist/drawingsQuery.ts').then((m) => m.restoreDrawings(qc, account), () => {
    window.addEventListener('online', () => restoreDrawings(qc, account), { once: true });
  }));
}

/** Se deja vacío en vez de quitarlo: así las demás pestañas tampoco lo envían. En la demo, lo apuntado es de la cuenta. */
function discardDrawings() {
  const stored = DEMO ? null : localStorage.getItem(LS_PENDING_DRAWINGS);
  if (stored) {
    try {
      localStorage.setItem(LS_PENDING_DRAWINGS, JSON.stringify({ ...(JSON.parse(stored) as object), symbols: {} }));
    } catch {
      localStorage.removeItem(LS_PENDING_DRAWINGS);
    }
  }
  discardAll();
}

/** Lo mínimo que la pantalla lee sin comprobar. */
const usable = (d: Bootstrap) => shapes.bootstrap(d) && shapes.portfolio(d.portfolio) && (d.watchlist == null || shapes.watchlist(d.watchlist));

/** Lo que trae el arranque conjunto, por su clave. */
const parts = (b: Bootstrap): [QueryKey, unknown][] => [
  [keys.settings, b.settings],
  ...(b.prefs ? [[keys.prefs, b.prefs] as [QueryKey, unknown]] : []),
  [keys.lists, b.lists],
  [keys.visited, b.visited],
  [touchedKey, b.touchedOrders],
  [keys.portfolio, b.portfolio],
  ...(b.listId != null && b.watchlist ? [[keys.watchlist(b.listId), b.watchlist] as [QueryKey, unknown]] : []),
];

/** Pone el arranque conjunto en la caché sin pisar lo guardado mientras llegaba (ver `beforeAsking`). */
function putLate(qc: QueryClient, put: ReturnType<typeof beforeAsking>, b: Bootstrap) {
  const again = parts(b).map(([key, data]) => put(key, data)).filter((r) => !r.put).map((r) => r.settled);
  if (again.length) void Promise.all(again).then(() => refreshSnapshot(qc), () => undefined);
}

/**
 * Pinta al instante la última primera pantalla que vio esta cuenta en este navegador; la petición de
 * `seedFirstScreen` la sustituye en cuanto llega. Devuelve si había copia válida.
 */
export function seedFromSnapshot(qc: QueryClient, account: string | null): boolean {
  if (!account || account === 'anonymous') return false;
  try {
    const raw = localStorage.getItem(LS_SNAPSHOT);
    if (!raw) return false;
    const snap = JSON.parse(raw) as Snapshot;
    // De otra versión, o a medias: sin red, pintarla rompía la app en cada apertura.
    if (!usable(snap.data)) return false;
    const saved = Number(localStorage.getItem(LS_LIST)) || null;
    if (snap.account !== account || Date.now() - snap.savedAt > SNAPSHOT_MAX_AGE_MS) return false;
    // Se quedó en otra lista: lo demás de la copia vale igual, y la suya va con su número, así que no sale en lugar de
    // esa. Si ni la conoce, con red se espera a lo de ahora: la app la daría por borrada y abriría la primera.
    const known = saved == null || saved === snap.data.listId || saved === VISITED_LIST_ID || snap.data.lists.some((l) => l.id === saved);
    if (!known && navigator.onLine !== false) return false;
    claimLocalPrefs(account);
    // Lo que se estaba renovando entonces no se pide aparte: la primera pantalla de ahora ya está en camino.
    delete snap.data.portfolio?.renew;
    delete snap.data.watchlist?.renew;
    // Un ajuste nuevo no está en la copia de una versión anterior.
    snap.data.settings = { ...DEFAULT_SETTINGS, ...snap.data.settings };
    if (snap.data.watchlist) snap.data.watchlist.settings = { ...DEFAULT_SETTINGS, ...snap.data.watchlist.settings };
    for (const [key, data] of parts(snap.data)) qc.setQueryData(key, data);
    keepSnapshotFresh(qc, account);
    restorePending(qc, account);
    restoreDrawings(qc, account);
    return true;
  } catch {
    return false;
  }
}

const visiblePage = () => (localStorage.getItem(LS_PAGE) === 'cartera' ? 'cartera' : 'lista');
const savedList = () => Number(localStorage.getItem(LS_LIST)) || null;

/** La primera pantalla otra vez, para la app que ya estaba abierta. Devuelve cómo ponerla en la caché. */
export async function fetchFirstScreen(qc: QueryClient): Promise<() => void> {
  const put = beforeAsking(qc, { newest: true });
  const b = await api.bootstrap(savedList(), visiblePage());
  return () => {
    putLate(qc, put, b);
    refreshSnapshot(qc);
  };
}

/**
 * Pide la primera pantalla de una vez y la deja en la caché, para que la lista y la cartera aparezcan juntas
 * (antes eran nueve peticiones que el servidor atendía en fila y la tabla se movía al llegar la cartera).
 * Si falla, la app arranca igual y cada parte se pide por su cuenta.
 */
export async function seedFirstScreen(qc: QueryClient, account?: string): Promise<true> {
  const page = visiblePage();
  const saved = savedList();
  // Antes de pintar nada con esta cuenta: las preferencias que dejó otra cuenta (o la demo) no son suyas.
  if (account && account !== 'anonymous') {
    claimLocalPrefs(account);
    keepSnapshotFresh(qc, account);
    restorePending(qc, account);
    restoreDrawings(qc, account);
  }
  // Con la copia ya a la vista se puede haber borrado una operación o cambiado un orden antes de que llegue.
  const put = beforeAsking(qc, { newest: true });
  try {
    const b = await api.bootstrap(saved, page);
    putLate(qc, put, b);
    // En Vigilar, después de lo que pide ella: que entrar en Cartera no empiece de cero.
    if (page === 'cartera') prefetchHistory(qc, qc.getQueryData<Bootstrap['portfolio']>(keys.portfolio) ?? b.portfolio);
    setTimeout(() => {
      const now = qc.getQueryData<Bootstrap['portfolio']>(keys.portfolio);
      if (!now || document.hidden || localStorage.getItem(AUTH_CHANGED) !== account) return;
      if (page !== 'cartera') prefetchHistory(qc, now);
      if (now.operations.length) prefetchForOffline(qc);
    }, 4000);
    if (b.prefs && account && account !== 'anonymous') {
      settlePending(qc, b.prefs);
      uploadLocalPrefs(qc, qc.getQueryData<Prefs>(keys.prefs) ?? b.prefs);
    }
    // Con la copia a la vista se puede haber abierto otra lista mientras llegaba: se recuerda esa, si aún existe.
    const open = savedList();
    if (b.listId != null && open !== VISITED_LIST_ID && !(qc.getQueryData<Bootstrap['lists']>(keys.lists) ?? b.lists).some((l) => l.id === open)) localStorage.setItem(LS_LIST, String(b.listId));
    // Si mientras llegaba se ha salido (aquí o en otra pestaña), lo guardado ya se ha borrado: no se vuelve a dejar.
    if (account && account !== 'anonymous' && (localStorage.getItem(AUTH_CHANGED) ?? account) === account) {
      try {
        localStorage.setItem(LS_SNAPSHOT, JSON.stringify({ account, savedAt: Date.now(), data: current(qc, b) } satisfies Snapshot));
        if (open) keepListInSnapshot(qc, open);
      } catch {
        localStorage.removeItem(LS_SNAPSHOT); // sin hueco: se prescinde de la copia
      }
    }
  } catch {
    // Sin arranque conjunto: cada consulta se pedirá al montar.
  }
  return true;
}

/**
 * Vuelve a pedir lo que depende de los datos guardados del usuario, y nada más (ver `api/userData.ts`). Con `only`,
 * solo esas claves: guardar un valor no tiene por qué esperar a la cartera. Antes cada guardado invalidaba la caché
 * entera: una nota cambiada repetía la primera pantalla, la sesión, la versión, las velas… (17 peticiones).
 *
 * Se espera a que lleguen los datos nuevos a propósito: así el diálogo se cierra con la pantalla ya al día y no se
 * ven un momento los datos de antes del guardado. Con la red lenta no se espera más de un segundo: ya está guardado
 * (con `settled` sí: quien pinta el cambio por su cuenta no lo suelta hasta tener los datos nuevos).
 */
export async function invalidateUserData(qc: QueryClient, only?: readonly string[], settled = false): Promise<void> {
  const fresh = qc.invalidateQueries({ predicate: (query) => isAffected(query.queryKey[0], only) }).then(() => refreshSnapshot(qc));
  await (settled ? fresh : Promise.race([fresh, new Promise((done) => setTimeout(done, 1000))]));
}

/** Tras restaurar una copia de seguridad (o si puede haberse restaurado): todo se vuelve a pedir y nada de aquí la pisa. */
export async function reloadRestored(qc: QueryClient): Promise<void> {
  discardPending();
  discardDrawings();
  dropLocalPrefs();
  await invalidateUserData(qc);
}

/** Al cambiar de lista, la copia pasa a llevar esa: con la anterior, sin conexión, esa lista no se veía al volver. */
export function keepListInSnapshot(qc: QueryClient, listId: number) {
  try {
    const snap = JSON.parse(localStorage.getItem(LS_SNAPSHOT) ?? 'null') as Snapshot | null;
    const watchlist = qc.getQueryData<Bootstrap['watchlist']>(keys.watchlist(listId));
    if (!snap || !ownSnapshot(snap) || !watchlist || snap.data.listId === listId) return;
    localStorage.setItem(LS_SNAPSHOT, JSON.stringify({ ...snap, data: { ...snap.data, listId, watchlist } } satisfies Snapshot));
  } catch {
    // Sin copia o sin hueco: la siguiente carga la rehace.
  }
}

/** Lo que hay ahora en la caché; lo que falte, de `d`. */
const current = (qc: QueryClient, d: Bootstrap): Bootstrap => ({
  ...d,
  settings: qc.getQueryData(keys.settings) ?? d.settings,
  prefs: qc.getQueryData(keys.prefs) ?? d.prefs,
  lists: qc.getQueryData(keys.lists) ?? d.lists,
  visited: qc.getQueryData(keys.visited) ?? d.visited,
  touchedOrders: qc.getQueryData(touchedKey) ?? d.touchedOrders,
  portfolio: qc.getQueryData(keys.portfolio) ?? d.portfolio,
  watchlist: d.listId != null ? qc.getQueryData(keys.watchlist(d.listId)) ?? d.watchlist : d.watchlist,
});

/** Cuenta de lo que hay en la caché de esta página: en la copia que otra cuenta haya dejado en otra pestaña no se escribe. */
let cacheAccount: string | null = null;
const ownSnapshot = (snap: Snapshot) => cacheAccount === null || snap.account === cacheAccount;

/** La copia de la primera pantalla se rehace con lo que acaba de llegar, sin pedir el arranque conjunto otra vez. */
function refreshSnapshot(qc: QueryClient, date = true) {
  try {
    const raw = localStorage.getItem(LS_SNAPSHOT);
    if (!raw) return;
    const snap = JSON.parse(raw) as Snapshot;
    if (!ownSnapshot(snap)) return;
    localStorage.setItem(LS_SNAPSHOT, JSON.stringify({ account: snap.account, savedAt: date ? Date.now() : snap.savedAt, data: current(qc, snap.data) } satisfies Snapshot));
  } catch {
    // Sin copia (o sin hueco para guardarla): la siguiente carga la rehace.
  }
}

/** Lo que cambia sin pasar por `invalidateUserData` (un orden elegido, el efectivo, una orden descartada, un valor visitado). */
const SMALL = new Set<unknown>(['settings', 'prefs', 'lists', 'visited', 'touchedOrders']);
const watched = new WeakSet<QueryClient>();

/** Desde aquí cada cambio de esos entra en la copia, con un respiro para juntar los seguidos; al cerrar, ya. */
function keepSnapshotFresh(qc: QueryClient, account: string) {
  cacheAccount = account;
  if (watched.has(qc)) return;
  watched.add(qc);
  let timer: ReturnType<typeof setTimeout> | undefined;
  const last = new Map<unknown, unknown>();
  const write = () => {
    if (timer === undefined) return;
    clearTimeout(timer);
    timer = undefined;
    refreshSnapshot(qc, false); // los precios siguen siendo los de entonces
  };
  qc.getQueryCache().subscribe(({ type, query }) => {
    const [key] = query.queryKey;
    if (type !== 'updated' || !SMALL.has(key) || query.state.data === undefined || last.get(key) === query.state.data) return;
    last.set(key, query.state.data);
    timer ??= setTimeout(write, 300);
  });
  globalThis.window?.addEventListener('pagehide', write);
  globalThis.document?.addEventListener('visibilitychange', write);
}
