import type { QueryClient } from '@tanstack/react-query';
import { touchedKey } from '../components/TouchedOrders.tsx';
import { api, LS_SNAPSHOT, type Bootstrap } from './client.ts';
import { keys } from './hooks.ts';
import { uploadLocalPrefs } from '../lib/accountPrefs.ts';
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
    if (saved != null && snap.data.listId !== saved) return false;
    apply(qc, snap.data);
    return true;
  } catch {
    return false;
  }
}

/**
 * Pide la primera pantalla de una vez y la deja en la caché, para que la lista y la cartera aparezcan juntas
 * (antes eran nueve peticiones que el servidor atendía en fila y la tabla se movía al llegar la cartera).
 * Si falla, la app arranca igual y cada parte se pide por su cuenta.
 */
export async function seedFirstScreen(qc: QueryClient, account?: string): Promise<true> {
  const page = localStorage.getItem(LS_PAGE) === 'cartera' ? 'cartera' : 'lista';
  const saved = Number(localStorage.getItem(LS_LIST)) || null;
  try {
    const b = await api.bootstrap(saved, page);
    apply(qc, b);
    if (b.prefs && account && account !== 'anonymous') uploadLocalPrefs(qc, b.prefs);
    if (b.listId != null) localStorage.setItem(LS_LIST, String(b.listId));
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
 * Claves que un cambio del usuario (guardar un valor, una operación, restaurar una copia…) no puede dejar viejas:
 * la sesión, el arranque conjunto (sus datos ya se piden cada uno por su clave) y lo que viene del mercado, que
 * tiene su propio ritmo de refresco.
 */
const NOT_USER_DATA = new Set([
  'session', 'bootstrap', 'health', 'push-key', 'push-devices', 'passkeys',
  'candles', 'dividends', 'fx', 'history', 'live', 'quote', 'quotes', 'import-quotes',
  'search', 'market-search', 'instruments', 'listings', 'targets', 'composition', 'sparks',
]);

/**
 * Vuelve a pedir lo que depende de los datos guardados del usuario, y nada más. Antes cada guardado invalidaba la
 * caché entera: una nota cambiada repetía la primera pantalla, la sesión, la versión, las velas… (17 peticiones).
 */
export async function invalidateUserData(qc: QueryClient): Promise<void> {
  await qc.invalidateQueries({ predicate: (query) => !NOT_USER_DATA.has(String(query.queryKey[0])) });
  refreshSnapshot(qc);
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
