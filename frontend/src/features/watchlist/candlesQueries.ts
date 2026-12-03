import type { QueryClient } from '@tanstack/react-query';
import { INTRADAY_MINUTES, type IntradayInterval } from '@/shared';
import { api } from '../../api/client.ts';

/**
 * Consultas de velas, compartidas por el gráfico y por quien quiere tenerlas listas antes de abrirlo. Este
 * módulo es ligero a propósito: no arrastra la librería de gráficos al paquete principal.
 */
export const candlesQuery = (symbol: string) => ({
  queryKey: ['candles', symbol] as const,
  queryFn: () => api.candles(symbol),
  staleTime: 30_000,
});

export const intradayQuery = (symbol: string, interval: IntradayInterval) => ({
  queryKey: ['candles', symbol, interval] as const,
  queryFn: () => api.candles(symbol, interval),
  staleTime: 30_000,
});

/** Clave donde el gráfico guarda el último intervalo elegido. */
export const STEP_KEY = 'watchlist.velas.intervalo';

export const isIntradayInterval = (v: unknown): v is IntradayInterval => typeof v === 'string' && v in INTRADAY_MINUTES;

/** Intervalo intradía guardado, si lo es (el diario, semanal y mensual salen de las velas diarias). */
export function storedIntraday(): IntradayInterval | null {
  try {
    const raw = localStorage.getItem(STEP_KEY);
    const v: unknown = raw == null ? null : JSON.parse(raw);
    return isIntradayInterval(v) ? v : null;
  } catch {
    return null;
  }
}

/**
 * Pide ya las velas que el gráfico va a necesitar (las diarias y, si es lo último que se eligió, las del
 * intervalo intradía), en paralelo con la descarga del código del gráfico. Si ya están frescas, no pide nada.
 */
export function prefetchCandles(qc: QueryClient, symbol: string) {
  void qc.prefetchQuery(candlesQuery(symbol));
  const step = storedIntraday();
  if (step) void qc.prefetchQuery(intradayQuery(symbol, step));
}
