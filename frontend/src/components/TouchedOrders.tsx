import { displayTicker, type HoldingRow, type TouchedOrder } from '@/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { createPortal } from 'react-dom';
import { api } from '../api/client.ts';
import type { OperationDraft } from '../features/cartera/OperationDialog.tsx';
import { boughtDraft, soldDraft } from '../features/items/boughtDraft.ts';
import { price, timeAgo } from '../lib/format.ts';
import { Dialog } from './Dialog.tsx';
import { toastError } from './feedback.tsx';
import { Icon } from './Icon.tsx';

export const touchedKey = ['touchedOrders'] as const;

/** Órdenes tocadas pendientes de revisar (se repasan cada minuto; el servidor las detecta en cada vuelta). */
export const useTouchedOrders = (enabled = true) =>
  useQuery({ queryKey: touchedKey, queryFn: api.touchedOrders, refetchInterval: 60_000, enabled });

/** Las órdenes de antes de la venta llegan sin lado: son de compra. */
const isSell = (o: TouchedOrder) => o.side === 'sell';

/** Fecha local AAAA-MM-DD del momento en que se tocó la orden. */
const localDate = (iso: string) => new Date(iso).toLocaleDateString('sv-SE');

/**
 * Aviso en la cabecera: «Orden completada» cuando el precio ha llegado a una orden activa. Al pulsarlo se ven
 * las órdenes; cada una se revisa (abre la compra en la cartera con sus datos) o se descarta si no se ejecutó.
 */
export function TouchedOrdersButton({ onReview }: { onReview: (o: TouchedOrder) => void }) {
  const qc = useQueryClient();
  const { data = [] } = useTouchedOrders();
  const [open, setOpen] = useState(false);
  // Mientras se descarta una, su botón no admite otro toque: dos seguidos mandaban el descarte dos veces.
  const [dismissing, setDismissing] = useState<string | null>(null);
  if (!data.length) return null;

  const dismiss = async (o: TouchedOrder) => {
    if (dismissing != null) return;
    setDismissing(`${o.itemId}-${o.side ?? 'buy'}`);
    try {
      await api.dismissTouchedOrder(o.itemId, isSell(o) ? 'sell' : 'buy');
      await qc.invalidateQueries({ queryKey: touchedKey });
      if (data.length === 1) setOpen(false);
    } catch (e) {
      toastError('No se pudo descartar la orden.')(e);
    } finally {
      setDismissing(null);
    }
  };

  const label = data.length === 1 ? 'Orden completada' : `${data.length} órdenes completadas`;
  return (
    <>
      <button type="button" className="order-done" aria-label={label} title="Revisa la operación y apúntala en la cartera" onClick={() => setOpen(true)}>
        <Icon name="check" size={16} />
        <span className="order-done__label">{label}</span>
        <span className="order-done__count" aria-hidden="true">{data.length}</span>
      </button>
      {/* Fuera de la cabecera: sus reglas para los botones con icono encogían los de este diálogo en el móvil. */}
      {open && createPortal(
        <Dialog title={label} onClose={() => setOpen(false)}>
          <p className="muted">El precio ha llegado a {data.length === 1 ? 'esta orden' : 'estas órdenes'}. Revisa la operación con los datos reales del banco y apúntala en la cartera.</p>
          <ul className="touched-list">
            {data.map((o) => (
              <li key={`${o.itemId}-${o.side ?? 'buy'}-${o.orderPrice}`}>
                <div className="touched-list__info">
                  <strong>{o.name ?? displayTicker(o)}</strong>
                  <span className="muted">
                    {displayTicker(o)} · orden de {isSell(o) ? 'venta' : 'compra'} a {price(o.orderPrice, o.currency)} · cotizaba a {price(o.price, o.currency)} · {timeAgo(o.at)}
                  </span>
                </div>
                <div className="touched-list__actions">
                  <button type="button" className="btn btn--ghost" disabled={dismissing === `${o.itemId}-${o.side ?? 'buy'}`} onClick={() => void dismiss(o)}>No se ejecutó</button>
                  <button
                    type="button"
                    className="btn btn--primary"
                    onClick={() => {
                      setOpen(false);
                      onReview(o);
                    }}
                  >
                    Revisar y apuntar
                  </button>
                </div>
              </li>
            ))}
          </ul>
        </Dialog>,
        document.body,
      )}
    </>
  );
}

/**
 * Datos con los que se abre la operación en la cartera a partir de una orden tocada: los mismos que «Compra» y «Venta» en
 * la ficha (`held`, si ya lo tienes), con el precio, el día y el aviso de la orden.
 */
export function touchedDraft(o: TouchedOrder, held?: HoldingRow): OperationDraft {
  const { symbol, isin, currency, orderPrice } = o;
  const sell = isSell(o);
  return {
    ...(sell && held
      ? soldDraft({ item: { symbol, isin, sellOrderActive: true, sellOrderPrice: orderPrice }, quote: { currency }, metrics: { sellOrderExpired: false } }, held)
      : boughtDraft({ item: o, quote: { currency }, metrics: { shares: o.shares, entryPrice: orderPrice } })),
    type: sell ? 'sell' : 'buy',
    price: orderPrice,
    date: localDate(o.at),
    note: `Tu orden de ${isSell(o) ? 'venta' : 'compra'} a ${price(o.orderPrice, o.currency)} se tocó el ${new Date(o.at).toLocaleString('es-ES', { dateStyle: 'short', timeStyle: 'short' })}. Revisa los datos con los del banco (acciones, precio, comisión, cambio…) antes de guardar.`,
  };
}
