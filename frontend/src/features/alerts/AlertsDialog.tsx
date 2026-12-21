import { useQuery } from '@tanstack/react-query';
import { LOCALE } from '../../lib/locale.ts';
import { api } from '../../api/client.ts';
import { Dialog } from '../../components/Dialog.tsx';
import { goToRow } from '../watchlist/Highlights.tsx';
import { PriceAlertList, usePriceAlerts } from './PriceAlerts.tsx';

const KIND_LABEL = {
  reached: 'En zona',
  near: 'Muy cerca',
  orderTouched: 'Orden',
  orderExpiring: 'Caducidad',
  price: 'Precio',
} as const;

const PILL = {
  reached: 'pill--reached',
  near: 'pill--veryNear',
  orderTouched: 'badge--order',
  orderExpiring: 'badge--danger',
  price: 'badge--fx',
} as const;

function when(iso: string) {
  const d = new Date(iso);
  const today = new Date().toDateString() === d.toDateString();
  return today
    ? `hoy, ${d.toLocaleTimeString(LOCALE, { hour: '2-digit', minute: '2-digit' })}`
    : d.toLocaleString(LOCALE, { day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit' });
}

/** Historial de los avisos que ha detectado el servidor. */
export function AlertsDialog({ itemIds, onClose }: { itemIds: Map<string, number>; onClose: () => void }) {
  const q = useQuery({ queryKey: ['alerts'], queryFn: api.alerts, refetchInterval: 30_000 });
  const pa = usePriceAlerts();

  return (
    <Dialog title="Avisos" onClose={onClose} wide>
      <section className="price-alert__section">
        <h3 className="price-alert__h">Avisos de precio</h3>
        {pa.alerts.length ? (
          <PriceAlertList alerts={pa.alerts} onRemove={(id) => void pa.remove(id)} showName />
        ) : (
          <p className="muted small">Ninguno. Créalos desde la ficha de un valor (botón «Aviso») o manteniendo pulsado el gráfico en un precio.</p>
        )}
      </section>
      <h3 className="price-alert__h">Historial</h3>
      {q.isPending && <p className="muted">Cargando…</p>}
      {q.isError && <p className="error-box">No se pudo leer el historial.</p>}
      {q.data && q.data.length === 0 && (
        <p className="muted">
          Todavía no hay avisos.{' '}
Aparecerán aquí cuando un valor entre en zona de compra, se acerque a un nivel, toque una orden o llegue a
          su objetivo de venta. Para recibirlos también como notificación, actívalas en Ajustes → Notificaciones.
        </p>
      )}
      {q.data && q.data.length > 0 && (
        <ul className="alert-list">
          {q.data.map((a, i) => {
            const id = itemIds.get(a.symbol);
            return (
              <li key={`${a.at}-${i}`}>
                <span className={`pill ${PILL[a.kind]}`}>{KIND_LABEL[a.kind]}</span>
                <div className="alert-list__text">
                  {id ? (
                    <button
                      type="button"
                      className="link-btn"
                      onClick={() => {
                        onClose();
                        setTimeout(() => goToRow(id), 50);
                      }}
                    >
                      {a.title}
                    </button>
                  ) : (
                    <strong>{a.title}</strong>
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
