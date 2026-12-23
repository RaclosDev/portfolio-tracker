import { localToday, type CarteraView, type PortfolioHistory } from '@/shared';
import type { QueryClient } from '@tanstack/react-query';
import { periodStart } from '../features/cartera/historyRange.ts';
import { api, AUTH_CHANGED, DEMO, LS_HISTORY, LS_HISTORY_FILTERED } from './client.ts';

/** Como la copia de la primera pantalla (`bootstrap.ts`): pasado este tiempo, mejor el esqueleto que una línea vieja. */
const MAX_AGE_MS = 3 * 24 * 3600_000;

/** Con filtro va en otro sitio: así la copia sin filtro, que se prepara desde Vigilar, no la quita. */
const slot = (tickers: string[] | undefined) => (tickers ? LS_HISTORY_FILTERED : LS_HISTORY);
const mark = (registry: string, tickers: string[] | undefined) => (tickers ? `${registry}|${tickers.join(',')}` : registry);

interface Saved { account: string; registry: string; savedAt: number; data: PortfolioHistory }

const account = () => {
  const id = localStorage.getItem(AUTH_CHANGED);
  return DEMO || !id || id === 'anonymous' ? null : id;
};

/**
 * Huella de las operaciones y los valores con los que se calcula un histórico. Con una sola compra de más o de menos ya
 * es otro: sumarle el precio en directo de la cartera de ahora enseñaba la compra como si fuera ganancia.
 */
export function registryKey({ operations, instruments }: Pick<CarteraView, 'operations' | 'instruments'>): string {
  // De cada valor, solo lo que mueve el cálculo: el servidor rellena sector y nombre por su cuenta, y las notas dan igual.
  const text = JSON.stringify([operations, instruments.map((i) => [i.ticker, i.symbol, i.currency, i.kind, i.isin])]);
  let hash = 5381;
  for (let i = 0; i < text.length; i++) hash = (hash * 33 + text.charCodeAt(i)) | 0;
  return `${operations.length}.${text.length}.${hash >>> 0}`;
}

/**
 * La última Evolución de un año de esta cuenta, para pintarla mientras llega la de ahora (el servidor tarda unos
 * segundos). Solo vale para el mismo registro de operaciones y el mismo filtro, y se borra al salir.
 */
export function savedHistory(registry: string, tickers?: string[]): PortfolioHistory | undefined {
  try {
    const saved = JSON.parse(localStorage.getItem(slot(tickers)) ?? 'null') as Saved | null;
    if (!saved || saved.account !== account() || saved.registry !== mark(registry, tickers) || Date.now() - saved.savedAt > MAX_AGE_MS) return undefined;
    return saved.data.points.length ? saved.data : undefined;
  } catch {
    return undefined;
  }
}

export const historyKey = (from: string, to: string, tickers: string[] | undefined, registry: string) =>
  ['portfolio-history', from, to, tickers?.join(',') ?? '', registry];

/**
 * Pide la Evolución de un año en cuanto se conocen las operaciones, sin esperar a que se monte Cartera: es lo que más
 * tarda. Con una copia guardada no hace falta (se pinta ella mientras llega la de ahora).
 */
export function prefetchHistory(qc: QueryClient, view: CarteraView) {
  const registry = registryKey(view);
  if (!view.operations.length || savedHistory(registry)) return;
  const to = localToday();
  const from = periodStart('1y', to, view.operations.reduce((d, o) => (o.date < d ? o.date : d), to));
  const asked = account();
  // Con su reintento: la gráfica, si se abre mientras tanto, espera a esta misma petición. Se guarda aunque no se llegue a abrir Cartera: si no, se repetiría en cada arranque.
  void qc.fetchQuery({ queryKey: historyKey(from, to, undefined, registry), queryFn: () => api.portfolioHistory(from, to), staleTime: 5 * 60_000, retry: 1 })
    .then((data) => { if (account() === asked) saveHistory(registry, data); }, () => undefined);
}

export function saveHistory(registry: string, data: PortfolioHistory, tickers?: string[]) {
  const id = account();
  // Una incompleta (la fuente no contestaba) no pisa a la buena.
  if (!id || data.stale) return;
  try {
    localStorage.setItem(slot(tickers), JSON.stringify({ account: id, registry: mark(registry, tickers), savedAt: Date.now(), data } satisfies Saved));
  } catch {
    localStorage.removeItem(slot(tickers)); // sin hueco: se prescinde de la copia
  }
}
