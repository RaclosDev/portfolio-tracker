import type { QueryClient } from '@tanstack/react-query';
import { INTRADAY_MINUTES, type IntradayInterval } from '@/shared';
import { api } from '../../api/client.ts';

/**
 * Consultas de velas, compartidas por el gráfico y por quien quiere tenerlas listas antes de abrirlo. Este
 * módulo es ligero a propósito: no arrastra la librería de gráficos al paquete principal.
 */
export const candlesQuery = (symbol: string) => ({
  queryKey: ['candles', symbol] as const,
  // La primera vez valen las que tenga guardadas el servidor, que salen sin esperar a la fuente; las de ahora se piden
  // a continuación, para quien las esté enseñando.
  queryFn: async ({ client }: { client: QueryClient }) => {
    const queryKey = ['candles', symbol];
    if (client.getQueryData(queryKey) !== undefined) return api.candles(symbol);
    const { renew, ...data } = await api.savedCandles(symbol);
    if (renew) setTimeout(() => void client.invalidateQueries({ queryKey, exact: true }, { cancelRefetch: false }), 0);
    return data;
  },
  staleTime: 30_000,
});

/** Las de toda la historia del valor: tardan más y solo se piden cuando no bastan los cinco años de `candlesQuery`. */
export const allCandlesQuery = (symbol: string) => ({
  queryKey: ['candles', symbol, 'max'] as const,
  queryFn: async () => {
    const all = await api.allCandles(symbol);
    // Vacía es que ninguna fuente ha contestado: como fallo, no se queda guardada seis horas.
    if (!all.candles.length) throw new Error('Sin histórico');
    return all;
  },
  staleTime: 6 * 3_600_000,
  retry: false,
});

/** `ext`: con horario ampliado (preapertura, después del cierre y sesión nocturna), en su propia caché. */
export const intradayQuery = (symbol: string, interval: IntradayInterval, ext = false) => ({
  queryKey: ext ? ['candles', symbol, interval, 'ext'] : ['candles', symbol, interval],
  queryFn: () => api.candles(symbol, interval, ext),
  staleTime: 30_000,
});

/** Clave donde el gráfico guarda si se ven las velas de fuera de horario. */
export const EXT_KEY = 'watchlist.velas.horarioAmpliado';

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
  if (step) void qc.prefetchQuery(intradayQuery(symbol, step, storedExt()));
}

function storedExt(): boolean {
  try {
    return localStorage.getItem(EXT_KEY) === 'true';
  } catch {
    return false;
  }
}
