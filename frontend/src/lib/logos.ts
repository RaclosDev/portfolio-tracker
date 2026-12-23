import { DEMO } from '../api/client.ts';
import { done, withStore } from './idb.ts';

/**
 * Logos de los valores en pantalla, en una sola petición y guardados una semana en este navegador. Con una petición por
 * fila, abrir una lista eran decenas a la vez y el servidor (0,1 CPU) tardaba segundos en contestar las últimas.
 *
 * Van como `data:`: dentro de un `<img>` un SVG no ejecuta nada y, a diferencia de `blob:`, tampoco es un documento de
 * nuestro dominio si alguien lo abre aparte. Lo que no venga en la respuesta (o si falla) se pide por su dirección.
 */
const DB_NAME = 'cartera-logos';
const MAX_AGE_MS = 7 * 24 * 3600_000;
const MAX_SAVED = 600;
const AT_ONCE = 60;
const TOGETHER = 3;
/** Pasado este tiempo, cada uno por su lado. */
const TIMEOUT_MS = 10_000;
/** Lo que se espera a que se monten las demás filas antes de pedir. */
const GATHER_MS = 20;
/** Un almacenamiento colgado no puede retrasar los logos. */
const DB_WAIT_MS = 400;

/** `data:` del logo, `null` si se sabe que no tiene, o `'ask'`: pedirlo por su dirección. */
export type LogoSource = string | null;
interface Saved { isin: string; svg: string | null; savedAt: number }

const known = new Map<string, LogoSource>();
const waiting = new Map<string, Set<() => void>>();
let queue: string[] = [];
let timer: ReturnType<typeof setTimeout> | undefined;
let sending = false;

const toUrl = (svg: string) => `data:image/svg+xml,${encodeURIComponent(svg)}`;

/** `undefined`: aún no se sabe. */
export const knownLogo = (isin: string) => known.get(isin);

/** Avisa cuando se sepa. Devuelve cómo dejar de esperar. */
export function waitLogo(isin: string, ready: () => void): () => void {
  let set = waiting.get(isin);
  if (!set) {
    waiting.set(isin, (set = new Set()));
    queue.push(isin);
    timer ??= setTimeout(() => void send(), GATHER_MS);
  }
  set.add(ready);
  return () => void set.delete(ready);
}

function settle(isin: string, source: LogoSource) {
  known.set(isin, source);
  const set = waiting.get(isin);
  waiting.delete(isin);
  set?.forEach((ready) => ready());
}

async function send() {
  timer = undefined;
  if (sending) return; // al acabar sigue con lo que haya en la cola
  sending = true;
  await saved;
  while (queue.length) {
    // Los guardados de otras visitas salen ya; los demás, o los de hace más de una semana, de la red.
    const pending = queue.filter((isin) => !known.has(isin));
    for (const isin of queue) if (known.has(isin)) settle(isin, known.get(isin)!);
    const batches: string[][] = [];
    for (let i = 0; i < pending.length && batches.length < TOGETHER; i += AT_ONCE) batches.push(pending.slice(i, i + AT_ONCE));
    queue = pending.slice(AT_ONCE * TOGETHER);
    await Promise.all(batches.map(ask));
  }
  sending = false;
}

async function ask(isins: string[]) {
  let found: Record<string, unknown> = {};
  try {
    const res = await fetch(`/api/public/logos?isin=${isins.join(',')}`, { signal: AbortSignal.timeout(TIMEOUT_MS) });
    if (res.ok) found = (await res.json() as Record<string, unknown> | null) ?? {};
  } catch {
    // Sin respuesta: cada uno por su dirección, que reintenta por su cuenta.
  }
  const rows: Saved[] = [];
  for (const isin of isins) {
    const svg = found[isin];
    if (typeof svg !== 'string' && svg !== null) {
      settle(isin, 'ask');
      continue;
    }
    settle(isin, svg === null ? null : toUrl(svg));
    // «No tiene» no se guarda: la fuente puede añadirlo mañana.
    if (svg !== null) rows.push({ isin, svg, savedAt: Date.now() });
  }
  if (rows.length && !DEMO) void save(rows);
}

/** Sin almacenamiento, se piden a la red cada vez. */
const inStore = (mode: IDBTransactionMode, run: (store: IDBObjectStore) => Promise<void>) =>
  (typeof indexedDB === 'undefined' ? Promise.resolve() : withStore(DB_NAME, 'isin', mode, run).catch(() => undefined));

const save = (rows: Saved[]) => inStore('readwrite', async (store) => {
  await Promise.all(rows.map((r) => done(store.put(r))));
  if (await done(store.count()) <= MAX_SAVED) return;
  const all = (await done(store.getAll() as IDBRequest<Saved[]>)).sort((a, b) => b.savedAt - a.savedAt);
  await Promise.all(all.slice(MAX_SAVED).map((r) => done(store.delete(r.isin))));
});

/** Los guardados se leen de una vez al cargar la app: cuando se pinta la lista ya suelen estar. */
const saved = Promise.race([
  inStore('readonly', async (store) => {
    for (const r of await done(store.getAll() as IDBRequest<Saved[]>)) {
      if (r.svg && Date.now() - r.savedAt < MAX_AGE_MS && !known.has(r.isin)) known.set(r.isin, toUrl(r.svg));
    }
  }),
  new Promise((next) => setTimeout(next, DB_WAIT_MS)),
]);
