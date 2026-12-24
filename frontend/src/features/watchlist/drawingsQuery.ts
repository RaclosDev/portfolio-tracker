import type { ChartDrawing } from '@/shared';
import type { QueryClient } from '@tanstack/react-query';
import { useSyncExternalStore } from 'react';
import { api } from '../../api/client.ts';
import { trackSaving } from '../../lib/saving.ts';
import { applyChange, isNoop, type DrawingsChange } from './drawingsChange.ts';

/** Los dibujos de un valor en la caché de consultas (lo que se ve: lo del servidor con lo pendiente encima). */
export const drawingsKey = (symbol: string) => ['drawings', symbol] as const;

export const drawingsQuery = (qc: QueryClient, symbol: string) => ({
  queryKey: drawingsKey(symbol),
  queryFn: () => drawingsQueue(qc, symbol).load(),
  staleTime: Infinity,
});

/** El servidor sustituye TODOS los dibujos del valor en cada guardado. */
export const NOT_LOADED = 'Los dibujos de este valor aún no se han cargado: no se guarda nada para no borrar los anteriores.';

/** Cómo va el guardado: `pending` es que no se ha podido y se reintentará; `rejected`, que el servidor no lo admite. */
export type SaveState = { state: 'saved' | 'saving' | 'pending' } | { state: 'rejected'; message: string };

const SAVED: SaveState = { state: 'saved' };
const SAVING: SaveState = { state: 'saving' };
const PENDING: SaveState = { state: 'pending' };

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

/**
 * Guardado de los dibujos de un valor. Lo dibujado se ve al momento y queda apuntado como cambio pendiente hasta que
 * el servidor lo confirma:
 * - Van de uno en uno, porque cada guardado necesita la versión que dejó el anterior (ver `api.saveDrawings`).
 * - Si otro dispositivo ha guardado antes (409), se lee su lista y los cambios pendientes se vuelven a aplicar encima:
 *   no se pierde lo de ninguno. Antes se reenviaba la lista de aquí y desaparecía lo del otro.
 * - Sin conexión el cambio no se pierde ni se da por guardado: se avisa y se reintenta al volver la red.
 *
 * Vive fuera de los componentes: cerrar el gráfico no cancela lo que falte por guardar.
 */
class DrawingsQueue {
  private pending: DrawingsChange[] = [];
  /** Última lista que se sabe que tiene el servidor (solo vale mientras hay algo pendiente). */
  private server: ChartDrawing[] = [];
  /** Sube al empezar y al acabar cada guardado: una lectura que se cruza con uno puede traer la lista de antes. */
  private epoch = 0;
  private running = false;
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
      return this.screen();
    }
  }

  /**
   * Apunta un cambio y lo guarda. Solo si la lista ya se cargó bien: sobre una desconocida (cargando o fallida), la
   * nueva borraría en el servidor todos los dibujos anteriores.
   */
  async change(change: DrawingsChange): Promise<void> {
    if (this.shown() === undefined) throw new Error(NOT_LOADED);
    if (isNoop(change)) return;
    if (!this.pending.length) {
      this.server = this.shown() ?? [];
      this.owner = this.session()?.user?.id;
    }
    this.pending.push(change);
    this.epoch++;
    // Una lectura en vuelo (tras guardar otra cosa se vuelven a pedir) traería la lista de antes de este dibujo y, al
    // llegar, lo borraría de la pantalla.
    await this.qc.cancelQueries({ queryKey: drawingsKey(this.symbol) });
    this.paint();
    await this.flush();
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
    this.setState(PENDING);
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
      return this.setState(SAVED);
    }
    this.running = true;
    let conflicts = 0;
    let batch = Infinity;
    let rejected: SaveState | null = null;
    try {
      while (this.pending.length) {
        if (this.save.state !== 'pending') this.setState(SAVING);
        const sent = this.pending.slice(0, batch);
        const next = sent.reduce(applyChange, this.server);
        this.epoch++;
        try {
          const saved = await withTimeout(api.saveDrawings(this.symbol, next));
          // Lo que ha quedado en el servidor manda.
          this.server = Array.isArray(saved) ? saved : next;
          this.pending = this.pending.slice(sent.length);
          this.failures = 0;
          conflicts = 0;
        } catch (error) {
          if (statusOf(error) === 409 && conflicts++ < 3) {
            this.server = await api.drawings(this.symbol);
          } else if (isFinal(error)) {
            // Si iban varios juntos, de uno en uno: solo se descarta el que el servidor no admite.
            if (sent.length > 1) { batch = 1; continue; }
            this.pending = this.pending.slice(1);
            rejected = { state: 'rejected', message: (error as Error).message };
          } else throw error;
        } finally {
          this.epoch++;
        }
        this.paint();
      }
      this.setState(rejected ?? SAVED);
    } catch {
      this.later();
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
    globalThis.addEventListener?.('online', retryAll);
    globalThis.document?.addEventListener('visibilitychange', retryAll);
  }
  let queue = map.get(symbol);
  if (!queue) map.set(symbol, (queue = new DrawingsQueue(qc, symbol)));
  return queue;
}

/** Estado del guardado de un valor, para avisar en su gráfico. */
export function useDrawingsSave(qc: QueryClient, symbol: string) {
  const queue = drawingsQueue(qc, symbol);
  return { queue, save: useSyncExternalStore(queue.subscribe, queue.getState) };
}
