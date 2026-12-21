import type { ChartDrawing } from '@/shared';
import type { QueryClient } from '@tanstack/react-query';
import { api } from '../../api/client.ts';

/** Los dibujos de un valor en la caché de consultas. */
export const drawingsKey = (symbol: string) => ['drawings', symbol] as const;

export const drawingsQuery = (symbol: string) => ({
  queryKey: drawingsKey(symbol),
  queryFn: () => api.drawings(symbol),
  staleTime: Infinity,
});

/** El servidor sustituye TODOS los dibujos del valor en cada guardado. */
export const NOT_LOADED = 'Los dibujos de este valor aún no se han cargado: no se guarda nada para no borrar los anteriores.';

/**
 * Guardado de los dibujos de un valor. Solo se guarda si la lista ya se cargó bien: sobre una lista desconocida
 * (cargando o fallida), `[nuevo]` borraría en el servidor todos los dibujos anteriores. Los guardados del mismo
 * valor van de uno en uno porque cada uno necesita la versión que dejó el anterior (ver `api.saveDrawings`).
 */
export const drawingsSave = (qc: QueryClient, symbol: string) => ({
  mutationKey: drawingsKey(symbol),
  scope: { id: `drawings:${symbol}` },
  mutationFn: (next: ChartDrawing[]) => api.saveDrawings(symbol, next),
  onMutate: async (next: ChartDrawing[]) => {
    if (qc.getQueryState(drawingsKey(symbol))?.status !== 'success') throw new Error(NOT_LOADED);
    // Una lectura en vuelo (tras guardar otra cosa se vuelven a pedir) traería la lista de antes de este dibujo y,
    // al llegar, lo borraría de la pantalla; el guardado siguiente partiría de ella y lo borraría en el servidor.
    await qc.cancelQueries({ queryKey: drawingsKey(symbol) });
    qc.setQueryData(drawingsKey(symbol), next);
  },
  // Lo que ha quedado en el servidor manda, salvo que haya otro guardado detrás: ese ya pintó lo suyo.
  onSuccess: (saved: ChartDrawing[]) => {
    if (Array.isArray(saved) && qc.isMutating({ mutationKey: drawingsKey(symbol) }) <= 1) qc.setQueryData(drawingsKey(symbol), saved);
  },
  // Si falla (también por un 409 de otro dispositivo), se vuelve a leer la lista del servidor.
  onError: () => qc.invalidateQueries({ queryKey: drawingsKey(symbol) }),
});
