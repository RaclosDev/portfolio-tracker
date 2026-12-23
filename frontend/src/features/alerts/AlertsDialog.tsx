import { useQuery } from '@tanstack/react-query';
import { LOCALE } from '../../lib/locale.ts';
import { api } from '../../api/client.ts';
import { Dialog } from '../../components/Dialog.tsx';
import { goToRow, openOnArrival } from '../watchlist/Highlights.tsx';
import { PushHint } from './PushHint.tsx';
import { PriceAlertList, usePriceAlerts } from './PriceAlerts.tsx';

const KIND_LABEL = {
  reached: 'Zona de compra',
  near: 'Cerca de compra',
  orderTouched: 'Orden de compra',
  orderExpiring: 'Caduca compra',
  price: 'Precio',
  sellReached: 'Zona de venta',
  sellNear: 'Cerca de venta',
  sellOrderTouched: 'Orden de venta',
  sellOrderExpiring: 'Caduca venta',
} as const;

const PILL = {
  reached: 'pill--reached',
  near: 'pill--veryNear',
  orderTouched: 'badge--order',
  orderExpiring: 'badge--danger',
  price: 'badge--fx',
  sellReached: 'pill--sell',
  sellNear: 'pill--sell-near',
  sellOrderTouched: 'badge--order',
  sellOrderExpiring: 'badge--danger',
} as const;

/** «Iberdrola: en zona de compra» → «Iberdrola»: qué ha pasado ya lo dice la etiqueta. */
const subject = (a: { kind: string; title: string }) => (a.kind === 'price' ? a.title : a.title.split(': ')[0]!);

function when(iso: string) {
  const d = new Date(iso);
  const today = new Date().toDateString() === d.toDateString();
  return today
    ? `hoy, ${d.toLocaleTimeString(LOCALE, { hour: '2-digit', minute: '2-digit' })}`
    : d.toLocaleString(LOCALE, { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
}

/** Historial de los avisos que ha detectado el servidor. */
export function AlertsDialog({ itemIds, onClose, onPeek }: {
  itemIds: Map<string, number>;
  onClose: () => void;
  /** Abre la ficha de un valor que no está en la lista abierta. */
  onPeek?: (symbol: string) => void;
}) {
  const q = useQuery({ queryKey: ['alerts'], queryFn: api.alerts, refetchInterval: 30_000 });
  const pa = usePriceAlerts();
  const open = (symbol: string) => {
    const id = itemIds.get(symbol);
    onClose();
    if (id) {
      openOnArrival();
      setTimeout(() => goToRow(id), 50);
    }
    else onPeek?.(symbol);
  };
  // El aviso no guarda la divisa: se toma de la cotización de cada valor («Baja de 16,30 €», no «Baja de 16,30»).
  // La misma consulta y caché que el resto de la app; si no responde, el precio sale sin divisa como antes.
  const symbols = [...new Set(pa.alerts.map((a) => a.symbol))].sort();
  const quotes = useQuery({
    queryKey: ['alert-currencies', symbols],
    queryFn: () => api.quotes(symbols),
    enabled: symbols.length > 0,
    staleTime: 10 * 60_000,
    retry: false,
  });
  const currencyOf = (symbol: string) => quotes.data?.find((q) => q.symbol === symbol)?.currency;

  return (
    <Dialog title="Avisos" onClose={onClose} wide>
      <section className="price-alert__section">
        {pa.alerts.length > 0 && (
          <>
            <h3 className="price-alert__h">Avisos de precio</h3>
            <PriceAlertList alerts={pa.alerts} currencyOf={currencyOf} onRemove={(id) => void pa.remove(id)} onOpen={onPeek ? open : undefined} showName />
          </>
        )}
        <PushHint />
      </section>
      <h3 className="price-alert__h">Historial</h3>
      {q.isPending && <p className="muted">Cargando…</p>}
      {q.isError && <div className="error-box">No se pudo leer el historial. <button type="button" className="btn btn--small" onClick={() => void q.refetch()}>Reintentar</button></div>}
      {q.data && q.data.length === 0 && (
        <p className="muted small">Todavía no ha saltado ninguno</p>
      )}
      {q.data && q.data.length > 0 && (
        <ul className="alert-list">
          {q.data.map((a, i) => {
            return (
              <li key={`${a.at}-${i}`}>
                <span className={`pill ${PILL[a.kind]}`}>{KIND_LABEL[a.kind]}</span>
                <div className="alert-list__text">
                  {itemIds.has(a.symbol) || onPeek ? (
                    <button type="button" className="link-btn" onClick={() => open(a.symbol)}>
                      {subject(a)}
                    </button>
                  ) : (
                    <strong>{subject(a)}</strong>
                  )}
                  <span className="muted small">{a.body}</span>
                </div>
                <span className="muted small alert-list__when" title={`Mostrado en ${a.host}`}>
                  {when(a.at)}
                </span>
              </li>
            );
          })}
        </ul>
      )}
    </Dialog>
  );
}
