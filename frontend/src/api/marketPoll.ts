import type { Quote } from '@/shared';

/**
 * Ritmo del sondeo de precios con todas las bolsas cerradas. Un sábado la lista seguía pidiendo precios cada 2 s
 * para recibir siempre los mismos. Con todo cerrado se pregunta una vez por minuto (o al ritmo del usuario, si lo
 * tiene más lento): así, al abrir una bolsa, el siguiente sondeo trae `REGULAR` y se vuelve solo al ritmo normal.
 */
export const CLOSED_POLL_MS = 60_000;

/**
 * ¿Están cerradas todas las bolsas de estas cotizaciones? Como el servidor para los avisos (`AlertService.allClosed`):
 * cuenta como cerrada la cotización que falta, la guardada (`stale`) o la que dice `CLOSED`. Los fondos se valoran
 * una vez al día y tampoco cuentan. Sin estado de mercado (alguna fuente no lo da) se supone abierta: mejor sondear
 * de más que dejar quieto un precio que se mueve.
 */
export function allMarketsClosed(quotes: Iterable<Quote | null | undefined>): boolean {
  let any = false;
  for (const q of quotes) {
    any = true;
    if (!q || q.stale || q.quoteType === 'MUTUALFUND') continue;
    if (q.marketState !== 'CLOSED') return false;
  }
  return any;
}

/** Cuánto se espera para volver a pedir los precios que el servidor está renovando. */
export const RENEW_POLL_MS = 500;

/** ¿Ha contestado el servidor con los últimos precios conocidos? Si la siguiente petición falla, al ritmo normal. */
export const renewing = ({ state }: { state: { data?: { renew?: boolean }; status: string } }) =>
  state.data?.renew && state.status !== 'error' ? RENEW_POLL_MS : false;

/** Cada cuánto pedir precios: `normalMs` con alguna bolsa abierta; con todas cerradas, mucho más despacio. */
export function pollInterval(quotes: Iterable<Quote | null | undefined> | undefined, normalMs: number): number {
  return quotes && allMarketsClosed(quotes) ? Math.max(normalMs, CLOSED_POLL_MS) : normalMs;
}
