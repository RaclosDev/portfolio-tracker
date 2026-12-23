import type { Candle } from '@/shared';
import { AUTH_CHANGED, DEMO } from '../../api/client.ts';

/**
 * Velas diarias de los últimos valores abiertos, en este navegador: el gráfico de un valor ya visto sale al momento con
 * las de la última vez mientras llegan las de ahora. Base aparte de la de los avisos (`lib/pushAccount.ts`), que comparte
 * versión con el service worker. Dicen qué valores se han mirado: van con la cuenta y se borran al salir.
 */
const DB_NAME = 'cartera-velas';
const STORE = 'velas';
const MAX_SYMBOLS = 20;
const MAX_AGE_MS = 7 * 24 * 3600_000;

export interface CandlesData { candles: Candle[]; stale: boolean }
interface Saved { account: string; symbol: string; savedAt: number; candles: Candle[] }

const account = () => {
  const id = localStorage.getItem(AUTH_CHANGED);
  return DEMO || !id || id === 'anonymous' ? null : id;
};

const done = <T>(request: IDBRequest<T>) => new Promise<T>((resolve, reject) => {
  request.onsuccess = () => resolve(request.result);
  request.onerror = () => reject(request.error);
});

async function withStore<T>(mode: IDBTransactionMode, run: (store: IDBObjectStore) => Promise<T>): Promise<T> {
  const open = indexedDB.open(DB_NAME, 1);
  open.onupgradeneeded = () => open.result.createObjectStore(STORE, { keyPath: 'symbol' });
  const db = await done(open);
  try {
    return await run(db.transaction(STORE, mode).objectStore(STORE));
  } finally {
    db.close();
  }
}

/** Las guardadas de ese valor, o nada (sin cuenta, de otra, viejas o sin almacenamiento). No lanza. */
export async function readCandles(symbol: string): Promise<CandlesData | null> {
  const id = account();
  if (!id) return null;
  try {
    const saved = await withStore('readonly', (store) => done(store.get(symbol) as IDBRequest<Saved | undefined>));
    if (!saved || saved.account !== id || Date.now() - saved.savedAt > MAX_AGE_MS) return null;
    return { candles: saved.candles, stale: false };
  } catch {
    return null;
  }
}

/** Guarda las que acaban de llegar y suelta las del valor abierto hace más tiempo si pasan de veinte. No lanza. */
export async function saveCandles(symbol: string, data: CandlesData): Promise<void> {
  const id = account();
  if (!id || data.stale || !data.candles.length) return;
  try {
    await withStore('readwrite', async (store) => {
      await done(store.put({ account: id, symbol, savedAt: Date.now(), candles: data.candles } satisfies Saved));
      const all = await done(store.getAll() as IDBRequest<Saved[]>);
      const old = all.filter((s) => s.account !== id);
      const mine = all.filter((s) => s.account === id).sort((a, b) => b.savedAt - a.savedAt);
      await Promise.all([...old, ...mine.slice(MAX_SYMBOLS)].map((s) => done(store.delete(s.symbol))));
    });
  } catch {
    // Sin hueco o sin IndexedDB: el gráfico espera a la red, como siempre.
  }
}
