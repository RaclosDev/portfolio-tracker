import { invalidateUserData } from '../api/bootstrap.ts';
import { MAX_BUY_LEVELS, displayTicker, type Item, type ItemPatch } from '@/shared';
import { useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { parseDecimal, price } from '../lib/format.ts';
import { levelDone, shiftLevels } from '../lib/levels.ts';
import { Dialog } from './Dialog.tsx';
import { toastError } from './feedback.tsx';

/**
 * Tras apuntar la operación de una orden tocada: arrastrar los precios (el 2 pasa a 1, el 3 a 2) o poner otros. En la
 * compra, los de compra; en la venta, los de venta (si no, el valor seguiría «en zona de venta» con lo ya vendido).
 */
export function LevelsAfterBuy({ items, lists, bought, currency, side = 'buy', update, onClose }: { items: Item[]; lists?: string; bought: number; currency?: string; side?: 'buy' | 'sell'; update: (item: Item, patch: ItemPatch) => Promise<unknown>; onClose: () => void }) {
  const qc = useQueryClient();
  const item = items[0]!;
  const sell = side === 'sell';
  const current = sell ? (item.sellPrices ?? []) : item.buyPrices;
  const what = sell ? 'venta' : 'compra';
  const shifted = shiftLevels(current, bought, side);
  /** La orden que seguía puesta a ese lado. Si la operación ha llegado a su precio, lo normal es que ya no exista. */
  const orderPrice = sell ? (item.sellOrderActive ? item.sellOrderPrice : null) : (item.orderActive ? item.orderPrice : null);
  const orderDone = orderPrice != null && levelDone(orderPrice, bought, side);
  const [closeOrder, setCloseOrder] = useState(orderDone);
  const fmt = (v: number) => String(v).replace('.', ',');
  const [values, setValues] = useState(() => Array.from({ length: MAX_BUY_LEVELS }, (_, i) => (shifted[i] != null ? fmt(shifted[i]!) : '')));
  const [saving, setSaving] = useState(false);
  const parsed = values.map((v) => (v.trim() ? parseDecimal(v) : null));
  const invalid = parsed.some((p, i) => values[i]!.trim() && (p == null || p <= 0));

  const save = async () => {
    setSaving(true);
    try {
      const next = parsed.filter((p): p is number => p != null);
      const order = orderPrice == null || !closeOrder ? {}
        : sell ? { sellOrderActive: false, sellOrderPrice: null, sellOrderUntil: null } : { orderActive: false, orderPrice: null, orderUntil: null };
      for (const i of items) await update(i, { ...(sell ? { sellPrices: next } : { buyPrices: next }), ...order });
      await invalidateUserData(qc);
      onClose();
    } catch (e) {
      toastError(`No se pudieron guardar los precios de ${what}.`)(e);
      setSaving(false);
    }
  };

  return (
    <Dialog
      title={sell ? 'Precios de venta' : 'Precios de compra'}
      onClose={onClose}
      frozen={saving}
      footer={
        <>
          <button type="button" className="btn btn--ghost" onClick={onClose}>Dejar como estaban</button>
          <button type="button" className="btn btn--primary" disabled={invalid || saving} onClick={() => void save()}>
            Guardar
          </button>
        </>
      }
    >
      <p className="muted">
        {item.name ?? displayTicker(item)}{lists ? ` · ${lists}` : ''}.{' '}
        {!current.length ? 'Puedes poner precios nuevos.' : shifted.length < current.length ? 'Quitamos el precio cumplido.' : 'No se ha cumplido ningún precio.'}
      </p>
      <div className="form">
        {values.map((v, i) => (
          <div key={i} className="field">
            <label htmlFor={`lvl-${i}`}>{sell ? 'Venta' : 'Compra'} {i + 1}{currency ? ` (${currency})` : ''}</label>
            <input
              id={`lvl-${i}`}
              inputMode="decimal"
              value={v}
              data-autofocus={i === 0 ? '' : undefined}
              aria-invalid={!!v.trim() && (parsed[i] == null || parsed[i]! <= 0)}
              onChange={(e) => setValues((vs) => vs.map((x, j) => (j === i ? e.target.value : x)))}
            />
          </div>
        ))}
        {orderPrice != null && (
          <label className="check">
            <input type="checkbox" checked={closeOrder} onChange={(e) => setCloseOrder(e.target.checked)} />
            Quitar la orden de {what} a {price(orderPrice, currency)}{orderDone ? ': ya se ha ejecutado' : ''}
          </label>
        )}
      </div>
    </Dialog>
  );
}
