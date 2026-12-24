import { VISITED_LIST_ID } from '@/shared';
import type { QueryClient } from '@tanstack/react-query';
import { touchedKey } from '../components/TouchedOrders.tsx';
import { api, AUTH_CHANGED, LS_SNAPSHOT, type Bootstrap } from './client.ts';
import { keys, prefetchForOffline } from './hooks.ts';
import { prefetchHistory } from './savedHistory.ts';
import { claimLocalPrefs, dropLocalPrefs, uploadLocalPrefs } from '../lib/accountPrefs.ts';
import { isAffected, noteSave } from './userData.ts';
import { LS_LIST, LS_PAGE } from '../routes.ts';

export { LS_LIST, LS_PAGE };

/** Pasado este tiempo la copia guardada se descarta: mejor esqueletos que datos de hace días. */
const SNAPSHOT_MAX_AGE_MS = 3 * 24 * 3600_000;

interface Snapshot { account: string; savedAt: number; data: Bootstrap }

function apply(qc: QueryClient, b: Bootstrap) {
  qc.setQueryData(keys.settings, b.settings);
  if (b.prefs) qc.setQueryData(keys.prefs, b.prefs);
  qc.setQueryData(keys.lists, b.lists);
  qc.setQueryData(keys.visited, b.visited);
  qc.setQueryData(touchedKey, b.touchedOrders);
  qc.setQueryData(keys.portfolio, b.portfolio);
  if (b.listId != null && b.watchlist) qc.setQueryData(keys.watchlist(b.listId), b.watchlist);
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
    apply(qc, snap.data);
    return true;
  } catch {
    return false;
  }
}

const visiblePage = () => (localStorage.getItem(LS_PAGE) === 'cartera' ? 'cartera' : 'lista');
const savedList = () => Number(localStorage.getItem(LS_LIST)) || null;

/**
 * La primera pantalla otra vez, para la app que ya estaba abierta. Devuelve cómo ponerla en la caché: no hace nada si
 * alguno de sus datos ha cambiado aquí desde `since` (una preferencia tocada mientras viajaba la respuesta).
 */
export async function fetchFirstScreen(): Promise<(qc: QueryClient, since: number) => void> {
  const b = await api.bootstrap(savedList(), visiblePage());
  return (qc, since) => {
    const shown = [keys.settings, keys.prefs, keys.lists, keys.visited, touchedKey, keys.portfolio, ...(b.listId != null ? [keys.watchlist(b.listId)] : [])];
    if (shown.some((key) => (qc.getQueryState(key)?.dataUpdatedAt ?? 0) > since)) return;
    apply(qc, b);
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
  if (account && account !== 'anonymous') claimLocalPrefs(account);
  try {
    const b = await api.bootstrap(saved, page);
    apply(qc, b);
    // En Vigilar, después de lo que pide ella: que entrar en Cartera no empiece de cero.
    if (page === 'cartera') prefetchHistory(qc, b.portfolio);
    setTimeout(() => {
      const now = qc.getQueryData<Bootstrap['portfolio']>(keys.portfolio);
      if (!now || document.hidden || localStorage.getItem(AUTH_CHANGED) !== account) return;
      if (page !== 'cartera') prefetchHistory(qc, now);
      if (now.operations.length) prefetchForOffline(qc);
    }, 4000);
    if (b.prefs && account && account !== 'anonymous') uploadLocalPrefs(qc, b.prefs);
    // Con la copia a la vista se puede haber abierto otra lista mientras llegaba: se recuerda esa, si aún existe.
    const open = savedList();
    if (b.listId != null && open !== VISITED_LIST_ID && !b.lists.some((l) => l.id === open)) localStorage.setItem(LS_LIST, String(b.listId));
    if (account && account !== 'anonymous') {
      try {
        localStorage.setItem(LS_SNAPSHOT, JSON.stringify({ account, savedAt: Date.now(), data: b } satisfies Snapshot));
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
  noteSave(only);
  const fresh = qc.invalidateQueries({ predicate: (query) => isAffected(query.queryKey[0], only) }).then(() => refreshSnapshot(qc));
  await (settled ? fresh : Promise.race([fresh, new Promise((done) => setTimeout(done, 1000))]));
}

/** Tras restaurar una copia de seguridad (o si puede haberse restaurado): todo se vuelve a pedir y nada de aquí la pisa. */
export async function reloadRestored(qc: QueryClient): Promise<void> {
  dropLocalPrefs();
  await invalidateUserData(qc);
}

/** Al cambiar de lista, la copia pasa a llevar esa: con la anterior, sin conexión, esa lista no se veía al volver. */
export function keepListInSnapshot(qc: QueryClient, listId: number) {
  try {
    const snap = JSON.parse(localStorage.getItem(LS_SNAPSHOT) ?? 'null') as Snapshot | null;
    const watchlist = qc.getQueryData<Bootstrap['watchlist']>(keys.watchlist(listId));
    if (!snap || !watchlist || snap.data.listId === listId) return;
    localStorage.setItem(LS_SNAPSHOT, JSON.stringify({ ...snap, data: { ...snap.data, listId, watchlist } } satisfies Snapshot));
  } catch {
    // Sin copia o sin hueco: la siguiente carga la rehace.
  }
}

/** La copia de la primera pantalla se rehace con lo que acaba de llegar, sin pedir el arranque conjunto otra vez. */
function refreshSnapshot(qc: QueryClient) {
  try {
    const raw = localStorage.getItem(LS_SNAPSHOT);
    if (!raw) return;
    const snap = JSON.parse(raw) as Snapshot;
    const d = snap.data;
    const data: Bootstrap = {
      ...d,
      settings: qc.getQueryData(keys.settings) ?? d.settings,
      prefs: qc.getQueryData(keys.prefs) ?? d.prefs,
      lists: qc.getQueryData(keys.lists) ?? d.lists,
      visited: qc.getQueryData(keys.visited) ?? d.visited,
      touchedOrders: qc.getQueryData(touchedKey) ?? d.touchedOrders,
      portfolio: qc.getQueryData(keys.portfolio) ?? d.portfolio,
      watchlist: d.listId != null ? qc.getQueryData(keys.watchlist(d.listId)) ?? d.watchlist : d.watchlist,
    };
    localStorage.setItem(LS_SNAPSHOT, JSON.stringify({ account: snap.account, savedAt: Date.now(), data } satisfies Snapshot));
  } catch {
    // Sin copia (o sin hueco para guardarla): la siguiente carga la rehace.
  }
}
