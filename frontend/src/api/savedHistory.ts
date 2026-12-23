import type { CarteraView, PortfolioHistory } from '@/shared';
import { AUTH_CHANGED, DEMO, LS_HISTORY } from './client.ts';

/** Como la copia de la primera pantalla (`bootstrap.ts`): pasado este tiempo, mejor el esqueleto que una línea vieja. */
const MAX_AGE_MS = 3 * 24 * 3600_000;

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
 * segundos). Solo vale para el mismo registro de operaciones, y se borra al salir.
 */
export function savedHistory(registry: string): PortfolioHistory | undefined {
  try {
    const saved = JSON.parse(localStorage.getItem(LS_HISTORY) ?? 'null') as Saved | null;
    if (!saved || saved.account !== account() || saved.registry !== registry || Date.now() - saved.savedAt > MAX_AGE_MS) return undefined;
    return saved.data.points.length ? saved.data : undefined;
  } catch {
    return undefined;
  }
}

export function saveHistory(registry: string, data: PortfolioHistory) {
  const id = account();
  // Una incompleta (la fuente no contestaba) no pisa a la buena.
  if (!id || data.stale) return;
  try {
    localStorage.setItem(LS_HISTORY, JSON.stringify({ account: id, registry, savedAt: Date.now(), data } satisfies Saved));
  } catch {
    localStorage.removeItem(LS_HISTORY); // sin hueco: se prescinde de la copia
  }
}
