import { mainBroker } from '../items/boughtDraft.ts';
import type { useCarteraModel } from './model.ts';
import { OperationDialog, type OperationDraft } from './OperationDialog.tsx';
import type { ComponentProps } from 'react';

/** Los pasos que van detrás de una operación guardada (ver `App.tsx`): bajan con el formulario, así siempre están. */
export { LevelsAfterBuy } from '../../components/LevelsAfterBuy.tsx';
export { sendAlert } from '../alerts/sendAlert.ts';
export { afterSplit, alertsAfterSplit } from '../watchlist/afterSplit.ts';

type Model = NonNullable<ReturnType<typeof useCarteraModel>>;

/** Lo que el formulario de operaciones necesita saber de la cartera. */
export const operationContext = (model: Model) => ({
  // Un valor sin operaciones (se borraron) no manda: su símbolo guardado puede ser de otra cosa.
  instruments: model.view.instruments.filter((i) => model.view.operations.some((o) => o.ticker === i.ticker)),
  brokers: model.brokers,
  holdings: model.valuation.open.map((r) => ({
    ticker: r.ticker, members: r.ledger.members, name: r.name, shares: r.ledger.shares, price: r.price, currency: r.currency,
    fxRate: r.fxRate, ledger: r.ledger, broker: mainBroker(r.ledger).broker,
  })),
});

/** Apuntar una compra, venta o cobro sin salir de Vigilar: al cerrar se sigue en la misma ficha. */
export function NewOperation({ model, draft, onClose, onCreated, onUndone }: { model: Model; draft: OperationDraft } & Pick<ComponentProps<typeof OperationDialog>, 'onClose' | 'onCreated' | 'onUndone'>) {
  return <OperationDialog operation={null} draft={draft} {...operationContext(model)} onClose={onClose} onCreated={onCreated} onUndone={onUndone} />;
}
