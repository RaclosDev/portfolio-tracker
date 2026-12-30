import type { ChartDrawing } from '@/shared';
import type { QueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useSyncExternalStore } from 'react';
import { api } from '../../api/client.ts';
import { onDiscard, trackSaving } from '../../lib/saving.ts';
import { applyChange, isNoop, slim, type DrawingsChange } from './drawingsChange.ts';
import { editStored, storedChanges, storedRecord, storedSymbols, type PendingChange } from './drawingsPending.ts';

/** Los dibujos de un valor en la caché de consultas (lo que se ve: lo del servidor con lo pendiente encima). */
export const drawingsKey = (symbol: string) => ['drawings', symbol] as const;

/** Se vuelven a pedir como lo demás, al volver a la app y al abrir el gráfico: puede haberlos cambiado otro dispositivo. */
export const drawingsQuery = (qc: QueryClient, symbol: string) => ({
  queryKey: drawingsKey(symbol),
  queryFn: () => drawingsQueue(qc, symbol).load(),
});

/** El servidor sustituye TODOS los dibujos del valor en cada guardado. */
export const NOT_LOADED = 'Los dibujos de este valor aún no se han cargado: no se guarda nada para no borrar los anteriores.';

/**
 * Cómo va el guardado: `pending` es que no se ha podido y se reintentará (`kept`: también si se cierra la app);
 * `rejected`, que el servidor no lo admite.
 */
export type SaveState = { state: 'saved' | 'saving' } | { state: 'pending'; kept: boolean } | { state: 'rejected'; message: string };

const SAVED: SaveState = { state: 'saved' };
const SAVING: SaveState = { state: 'saving' };
const PENDING: SaveState = { state: 'pending', kept: false };
const PENDING_KEPT: SaveState = { state: 'pending', kept: true };

/** Lo que se espera a un guardado: con mala cobertura la petición puede no terminar nunca, y nadie se enteraría. */
const SAVE_TIMEOUT_MS = 20_000;
const RETRY_MS = [5_000, 15_000, 30_000, 60_000];

const statusOf = (error: unknown) => (error as { status?: number } | null)?.status;
/** Repetirlo no arregla nada: datos no válidos, tope de la cuenta… Lo demás (sin red, 5xx, sesión) se reintenta. */
const isFinal = (error: unknown) => {
  const status = statusOf(error);
  return status !== undefined && status >= 400 && status < 500 && ![401, 408, 409, 429].includes(status);
};

const withTimeout = <T,>(work: Promise<T>) => {
  let timer: ReturnType<typeof setTimeout>;
  return Promise.race([
    work,
    new Promise<never>((_, reject) => { timer = setTimeout(() => reject(new Error('El guardado no contesta.')), SAVE_TIMEOUT_MS); }),
  ]).finally(() => clearTimeout(timer));
};

/** Una pestaña cada vez: al volver la red lo intentan todas. Lanza si la otra no acaba a tiempo. */
async function oneTab(symbol: string, work: () => Promise<void>): Promise<void> {
  const locks = globalThis.navigator?.locks;
  if (!locks) return work();
  const signal = AbortSignal.timeout(SAVE_TIMEOUT_MS);
  let entered = false;
  try {
    await locks.request(`cartera.dibujos.${symbol}`, { signal }, () => { entered = true; return work(); });
  } catch (error) {
    if (entered || signal.aborted) throw error;
    await work(); // el navegador no lo permite
  }
}

/**
 * Guardado de los dibujos de un valor. Lo dibujado se ve al momento y queda apuntado como cambio pendiente hasta que
 * el servidor lo confirma:
 * - Van de uno en uno, porque cada guardado necesita la versión que dejó el anterior (ver `api.saveDrawings`).
 * - Si otro dispositivo ha guardado antes (409), se lee su lista y los cambios pendientes se vuelven a aplicar encima:
 *   no se pierde lo de ninguno. Antes se reenviaba la lista de aquí y desaparecía lo del otro.
 * - Sin conexión el cambio no se pierde ni se da por guardado: se avisa y se reintenta al volver la red.
 * - Mientras tanto está también en el navegador (ver `drawingsPending.ts`): si se cierra la app, se envía al reabrirla,
 *   con la misma regla que ante un 409.
 *
 * Vive fuera de los componentes: cerrar el gráfico no cancela lo que falte por guardar.
 */
class DrawingsQueue {
  private pending: PendingChange[] = [];
  /** Los que están también en el navegador: si luego no están, los ha enviado (o descartado) otra pestaña. */
  private kept = new Set<string>();
  /** Apunte del navegador al que se refiere `kept`. */
  private record: string | undefined;
  /** Última lista que se sabe que tiene el servidor: la de la versión que se manda al guardar. */
  private server: ChartDrawing[] = [];
  /** `server` se ha leído: lo recuperado de otra visita llega antes. */
  private known = false;
  /** Sube al empezar y al acabar cada guardado: una lectura que se cruza con uno puede traer la lista de antes. */
  private epoch = 0;
  private running = false;
  /** Gráficos abiertos: si en alguno se está dibujando, arrastrando o escribiendo, lo leído espera. */
  readonly busy = new Set<() => boolean>();
  /** Cuenta que ha dibujado lo pendiente. */
  private owner: string | undefined;
  private failures = 0;
  private timer: ReturnType<typeof setTimeout> | undefined;
  private save: SaveState = SAVED;
  private readonly listeners = new Set<() => void>();
  private readonly qc: QueryClient;
  private readonly symbol: string;

  constructor(qc: QueryClient, symbol: string) {
    this.qc = qc;
    this.symbol = symbol;
  }

  readonly subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  };
  readonly getState = () => this.save;
  readonly hasPending = () => this.pending.length > 0;
  private setState(next: SaveState) {
    if (next === this.save) return;
    this.save = next;
    for (const listener of this.listeners) listener();
  }

  /** Lee la lista del servidor y le pone encima lo que falte por guardar. */
  async load(): Promise<ChartDrawing[]> {
    for (;;) {
      const at = this.epoch;
      const list = await api.drawings(this.symbol);
      if (at !== this.epoch) continue;
      this.server = list;
      this.known = true;
      while ([...this.busy].some((check) => check())) await new Promise((done) => setTimeout(done, 200));
      if (at === this.epoch) return this.screen();
    }
  }

  /**
   * Apunta un cambio y lo guarda. Solo si la lista ya se cargó bien: sobre una desconocida (cargando o fallida), la
   * nueva borraría en el servidor todos los dibujos anteriores.
   */
  async change(change: DrawingsChange): Promise<void> {
    if (this.shown() === undefined) throw new Error(NOT_LOADED);
    if (isNoop(change)) return;
    // Lo que otra pestaña ya ha enviado no se vuelve a apuntar: desharía lo que ella haya cambiado después.
    this.followOtherTabs();
    if (!this.pending.length) {
      // Si se ha leído otra más nueva y aún no se ve, vale esa: guardar sobre la de pantalla borraría lo del otro.
      if (!this.known) this.server = this.shown() ?? [];
      this.known = true;
      this.owner = this.session()?.user?.id;
    }
    this.pending.push({ ...slim(change), id: crypto.randomUUID() });
    this.keep();
    // Una lectura en vuelo (tras guardar otra cosa se vuelven a pedir) traería la lista de antes de este dibujo y, al
    // llegar, lo borraría de la pantalla.
    await this.qc.cancelQueries({ queryKey: drawingsKey(this.symbol) });
    this.paint();
    await this.flush();
  }

  /** Lo que quedó sin enviar en este navegador, si es de esta cuenta. */
  restore(account: string) {
    if (this.running || this.pending.length || !storedChanges(account, this.symbol)?.length) return;
    this.owner = account;
    this.server = this.shown() ?? [];
    this.known = this.shown() !== undefined;
    this.followOtherTabs();
    this.epoch++;
    this.paint();
    void this.flush();
  }

  /** Al restaurar una copia de seguridad: lo dibujado antes y aún sin enviar la pisaría. */
  discard() {
    clearTimeout(this.timer);
    this.pending = [];
    this.kept.clear();
    this.epoch++;
    if (this.known) this.paint();
    if (!this.running) this.setState(SAVED);
  }

  /** Apunta en el navegador lo pendiente de aquí; devuelve si está todo. */
  private keep(): boolean {
    const ok = editStored(this.owner, this.symbol, (list) => {
      const there = new Set(list.map((c) => c.id));
      return [...list, ...this.pending.filter((c) => !there.has(c.id))];
    });
    // Si se ha borrado al caducar la sesión, que falte no quiere decir que se haya enviado.
    this.kept = new Set(ok ? this.pending.map((c) => c.id) : []);
    this.record = storedRecord(this.owner);
    return ok;
  }
  private forget(sent: readonly PendingChange[]) {
    const ids = new Set(sent.map((c) => c.id));
    this.pending = this.pending.filter((c) => !ids.has(c.id));
    for (const id of ids) this.kept.delete(id);
    editStored(this.owner, this.symbol, (list) => list.filter((c) => !ids.has(c.id)));
  }
  /** Vale lo apuntado en el navegador: lo que falta ya lo ha enviado otra pestaña, y lo que sobra lo ha dibujado ella. */
  private followOtherTabs() {
    const stored = storedChanges(this.owner, this.symbol);
    if (!stored) return;
    const there = new Set(stored.map((c) => c.id));
    const record = storedRecord(this.owner);
    if (record !== this.record) this.kept.clear();
    this.record = record;
    if (this.pending.some((c) => this.kept.has(c.id) && !there.has(c.id))) this.known = false;
    this.pending = [...stored, ...this.pending.filter((c) => !this.kept.has(c.id) && !there.has(c.id))];
    this.kept = there;
  }

  /** Reintenta ya lo pendiente. */
  readonly retry = () => { void this.flush(); };

  private session() {
    return this.qc.getQueryData<{ authenticated?: boolean; user?: { id: string } | null }>(['session']);
  }
  private shown() {
    return this.qc.getQueryData<ChartDrawing[]>(drawingsKey(this.symbol));
  }
  private screen() {
    return this.pending.reduce(applyChange, this.server);
  }
  private paint() {
    // Si la consulta ya se ha descartado (gráfico cerrado hace rato), al abrirlo `load` la trae con lo pendiente.
    if (this.shown() !== undefined) this.qc.setQueryData(drawingsKey(this.symbol), this.screen());
  }

  private later() {
    this.setState(this.keep() ? PENDING_KEPT : PENDING);
    clearTimeout(this.timer);
    this.timer = setTimeout(this.retry, RETRY_MS[Math.min(this.failures++, RETRY_MS.length - 1)]);
  }

  private async flush(): Promise<void> {
    if (this.running || !this.pending.length) return;
    // Con la sesión caducada se espera a que vuelva; si ha entrado otra cuenta, lo pendiente no es suyo.
    const session = this.session();
    if (session?.authenticated === false) return this.later();
    if (session?.user && this.owner && session.user.id !== this.owner) {
      this.pending = [];
      this.kept.clear();
      return this.setState(SAVED);
    }
    // Recuperado de otra visita y aún sin saber quién ha entrado.
    if (this.owner && !session?.user) return this.later();
    this.running = true;
    try {
      await oneTab(this.symbol, () => this.send());
    } catch {
      this.running = false;
      this.later();
    }
  }

  private async send(): Promise<void> {
    let conflicts = 0;
    let batch = Infinity;
    let rejected: SaveState | null = null;
    try {
      this.followOtherTabs();
      if (!this.known) {
        this.server = await api.drawings(this.symbol);
        this.known = true;
        this.epoch++;
        this.paint();
      }
      while (this.pending.length) {
        if (this.save.state !== 'pending') this.setState(SAVING);
        const sent = this.pending.slice(0, batch);
        const next = sent.reduce(applyChange, this.server);
        this.epoch++;
        try {
          const saved = await withTimeout(api.saveDrawings(this.symbol, next));
          // Lo que ha quedado en el servidor manda.
          this.server = Array.isArray(saved) ? saved : next;
          this.forget(sent);
          this.failures = 0;
          conflicts = 0;
        } catch (error) {
          if (statusOf(error) === 409 && conflicts++ < 3) {
            // Puede ser una copia restaurada en otra pestaña, que descarta lo pendiente.
            this.followOtherTabs();
            this.server = await api.drawings(this.symbol);
            this.known = true;
          } else if (isFinal(error)) {
            // Si iban varios juntos, de uno en uno: solo se descarta el que el servidor no admite.
            if (sent.length > 1) { batch = 1; continue; }
            this.forget(sent);
            rejected = { state: 'rejected', message: (error as Error).message };
          } else throw error;
        } finally {
          this.epoch++;
        }
        this.paint();
      }
      this.setState(rejected ?? SAVED);
    } catch {
      if (this.pending.length) this.later();
      else this.setState(SAVED); // descartado mientras viajaba
    } finally {
      this.running = false;
    }
  }
}

const queues = new WeakMap<QueryClient, Map<string, DrawingsQueue>>();

export function drawingsQueue(qc: QueryClient, symbol: string): DrawingsQueue {
  let map = queues.get(qc);
  if (!map) {
    const made = new Map<string, DrawingsQueue>();
    queues.set(qc, (map = made));
    // Al volver la red o a la app se prueba ya, sin esperar al siguiente intento.
    const retryAll = () => { for (const q of made.values()) q.retry(); };
    trackSaving(() => [...made.values()].some((q) => q.hasPending()), retryAll);
    onDiscard(() => { for (const q of made.values()) q.discard(); });
    globalThis.addEventListener?.('online', retryAll);
    globalThis.document?.addEventListener('visibilitychange', retryAll);
  }
  let queue = map.get(symbol);
  if (!queue) {
    map.set(symbol, (queue = new DrawingsQueue(qc, symbol)));
    const account = qc.getQueryData<{ user?: { id: string } | null }>(['session'])?.user?.id;
    if (account) queue.restore(account);
  }
  return queue;
}

/** Al abrir la app: los dibujos que quedaron sin enviar en este navegador, si son de esta cuenta. */
export function restoreDrawings(qc: QueryClient, account: string) {
  for (const symbol of storedSymbols(account)) drawingsQueue(qc, symbol).restore(account);
}

/** Estado del guardado de un valor, para avisar en su gráfico. `busy`: si hay algo a medias en él. */
export function useDrawingsSave(qc: QueryClient, symbol: string, busy: () => boolean) {
  const queue = drawingsQueue(qc, symbol);
  const now = useRef(busy);
  useEffect(() => { now.current = busy; });
  useEffect(() => {
    const check = () => now.current();
    queue.busy.add(check);
    return () => { queue.busy.delete(check); };
  }, [queue]);
  return { queue, save: useSyncExternalStore(queue.subscribe, queue.getState) };
}
