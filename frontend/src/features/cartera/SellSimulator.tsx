import { localToday, simulateSale, withKinds } from '@/shared';
import { useDeferredValue, useMemo, useState, type ReactNode } from 'react';
import { InfoTip } from '../../components/HoverInfo.tsx';
import { Dialog } from '../../components/Dialog.tsx';
import { mainBroker } from '../items/boughtDraft.ts';
import { firstInvalidNumber, money, parseDecimal, qty, share, shortDate } from '../../lib/format.ts';
import { usePrivate } from '../../lib/privacy.ts';
import { numberProblem } from '../../lib/numberProblem.ts';
import { tidy } from '../../lib/typedNumber.ts';
import { signed, type CarteraModel } from './model.ts';
import type { OperationDraft } from './OperationDialog.tsx';

const eur = (v: number) => money(v, 'EUR', 2);
const typed = (v: number) => String(v).replace('.', ',');

function Row({ label, children, tone, note }: { label: string; children: ReactNode; tone?: string; note?: ReactNode }) {
  return (
    <div className="sheet__row">
      <dt>{label}</dt>
      <dd className={`num${tone ? ` delta ${tone}` : ''}`}>{children}{note && <span className="sheet__sub">{note}</span>}</dd>
    </div>
  );
}

interface Props {
  model: CarteraModel;
  ticker: string;
  name: string;
  fund: boolean;
  /** Precio de hoy en la divisa del valor y cuántas unidades de ella son un euro. */
  price: number | null;
  currency: string;
  fxRate: number | null;
  onClose: () => void;
  onSell: (draft: OperationDraft) => void;
}

/** «¿Y si vendo?»: lo que ganarías, lo que sumaría al impuesto de este año y lo que te quedaría, sin apuntar nada. */
export function SellSimulator({ model, ticker, name, fund, price, currency, fxRate, onClose, onSell }: Props) {
  const t = model.ledger.byTicker.get(ticker);
  const held = tidy(t?.shares ?? 0);
  const unit = fund ? 'participaciones' : 'acciones';
  const hidden = usePrivate();
  const whole = Number.isInteger(held);
  const [shares, setShares] = useState(typed(held));
  const [at, setAt] = useState(price != null ? typed(price) : '');
  const [fees, setFees] = useState('');
  const bad = firstInvalidNumber([shares, at, fees]);
  const tooBig = numberProblem(at) === 'Demasiado grande' || numberProblem(fees) === 'Demasiado grande';
  const n = parseDecimal(shares) ?? 0;
  const p = parseDecimal(at) ?? 0;
  const rate = fxRate ?? (currency === 'EUR' ? 1 : null);
  const proceeds = rate && !tooBig ? Math.max(0, (n * p) / rate - (parseDecimal(fees) ?? 0)) : 0;
  // Recalcula el registro entero: con miles de operaciones no debe frenar lo que se escribe.
  const input = useDeferredValue(useMemo(() => ({ n, proceeds }), [n, proceeds]));
  const instruments = useMemo(() => withKinds(model.view.instruments, model.view.quotes), [model.view.instruments, model.view.quotes]);
  const today = localToday();
  const year = today.slice(0, 4);
  const result = useMemo(
    () => (input.n > 0 && input.proceeds > 0
      ? simulateSale({ operations: model.view.operations, instruments, ticker, shares: input.n, proceedsEur: input.proceeds, date: today })
      : null),
    [input, model.view.operations, instruments, ticker, today],
  );
  // Mientras se corrige un dato se queda el último resultado, atenuado: la hoja no se encoge bajo el dedo.
  const [last, setLast] = useState(result);
  if (result && result !== last) setLast(result);
  const r = result ?? last;
  const sharesBad = !!firstInvalidNumber([shares]);
  const tooMany = n > held + 1e-6;
  const part = (f: number) => {
    const v = held * f;
    return typed(whole ? Math.max(1, Math.round(v)) : Math.round(v * 1e4) / 1e4);
  };
  // Una venta es de un solo bróker: si en el principal no hay tantas, se elige al apuntarla.
  const main = t ? mainBroker(t) : null;
  const sellFrom = { broker: main && n <= main.shares + 1e-6 ? main.broker : null };
  const deferred = r?.sale.deferredLossEur ?? 0;

  return (
    <Dialog title={`¿Y si vendo ${name}?`} className="sell-sim" onClose={onClose} footer={(
      <>
        <button type="button" className="btn" onClick={onClose}>Cerrar</button>
        <button type="button" className="btn btn--primary" disabled={!result || !!bad || tooMany}
          onClick={() => onSell({ ticker, type: 'sell', ...sellFrom, shares: n, price: p, priceCurrency: currency, priceIsLive: p === price, fees: Math.round((parseDecimal(fees) ?? 0) * (rate ?? 1) * 1e4) / 1e4 || undefined })}>
          Apuntar esta venta
        </button>
      </>
    )}>
      <div className="sell-sim__form">
        <div className="field">
          <label htmlFor="sim-shares">{fund ? 'Participaciones' : 'Acciones'} (tienes {qty(held)})</label>
          <input id="sim-shares" data-private={hidden || undefined} className="input num" inputMode="decimal" autoComplete="off" value={shares} aria-invalid={tooMany || sharesBad || undefined} aria-describedby={tooMany || sharesBad ? 'sim-shares-error' : undefined} onChange={(e) => setShares(e.target.value)} />
          {(tooMany || sharesBad) && <span id="sim-shares-error" className="field__error" role="alert">{sharesBad ? 'No es un número válido.' : `Solo tienes ${qty(held)}.`}</span>}
        </div>
        <div className="field">
          <label htmlFor="sim-price">Precio ({currency})</label>
          <input id="sim-price" className="input num" inputMode="decimal" autoComplete="off" value={at} onChange={(e) => setAt(e.target.value)} />
        </div>
      <div className="sell-sim__parts" role="group" aria-label="Qué parte vender">
        {([[0.25, '25 %'], [0.5, 'Mitad'], [0.75, '75 %'], [1, 'Todo']] as const).map(([f, label]) => (
          <button key={f} type="button" className="btn btn--small" aria-pressed={shares === (f === 1 ? typed(held) : part(f))}
            onClick={() => setShares(f === 1 ? typed(held) : part(f))}>{label}</button>
        ))}
      </div>
        <div className="field">
          <label htmlFor="sim-fees">Comisión (€)</label>
          <input id="sim-fees" data-private={hidden || undefined} className="input num" inputMode="decimal" autoComplete="off" placeholder="0" value={fees} onChange={(e) => setFees(e.target.value)} />
        </div>
      </div>
      <div aria-live="polite">
        {bad && !sharesBad ? <p className="field__error">«{bad}» no es un número.</p>
          : tooBig ? <p className="field__error">Demasiado grande</p>
            : rate == null ? <p className="field__error">Falta el cambio de {currency} a euros: no se puede calcular ahora.</p>
              : !r ? <p className="muted">Escribe cuántas {unit} y a qué precio.</p>
                : (
                  <div className={result && !tooMany ? undefined : 'is-stale'}>
                    <dl className="sheet__section sell-sim__result">
                      <Row label="Recibes">{eur(r.sale.proceedsEur)}</Row>
                      <Row label="Te costaron" note={r.sale.matches.length > 0 && `compradas ${r.sale.matches.length === 1 ? 'el' : 'desde el'} ${shortDate(r.sale.matches[0]!.buyDate)}`}>{eur(r.sale.costEur)}</Row>
                      <Row label={r.sale.gainEur < 0 ? 'Pierdes' : 'Ganas'} tone={signed(r.sale.gainEur)}>{eur(Math.abs(r.sale.gainEur))}</Row>
                      <Row label={r.taxEur < 0 ? `Baja tu renta de ${year}` : `Suma a tu renta de ${year}`}
                        note={r.taxEur > 0 && r.sale.computableEur > 0 ? `${share(r.taxEur / r.sale.computableEur)} de la ganancia` : undefined}>
                        {eur(Math.abs(r.taxEur))}
                      </Row>
                      <Row label="Te queda, con impuestos"><strong>{eur(r.netEur)}</strong></Row>
                    </dl>
                    <ul className="sell-sim__notes">
                      {r.offsetEur > 0.005 && <li>{eur(r.offsetEur)} de la ganancia no pagan: se compensan con pérdidas.</li>}
                      {Math.abs(r.sale.taxGainEur - r.sale.gainEur) > 0.5 && <li>Para Hacienda el resultado es {eur(r.sale.taxGainEur)}: el coste fiscal es distinto por primas, derechos o pérdidas aplazadas.</li>}
                      {deferred > 0.005 && <li>{eur(deferred)} de la pérdida no se pueden restar todavía, porque compraste hace poco y sigues teniendo esas {unit}.</li>}
                      {r.repurchaseUntil && <li>Si vuelves a comprar hasta el {shortDate(r.repurchaseUntil)}, la pérdida se aplaza en la parte que recompres.</li>}
                      {r.pendingLossEur > 0.005 && <li>{eur(r.pendingLossEur)} de pérdida quedarían para compensar en los cuatro años siguientes.</li>}
                      {r.fundWithholdingEur > 0 && <li>La gestora te retendría unos {eur(r.fundWithholdingEur)} al reembolsar; se descuentan luego en la Renta. Un traspaso a otro fondo no paga ahora.</li>}
                      <li style={r.sharesLeft > 0 ? undefined : { visibility: 'hidden' }}>Te quedarían {qty(Math.max(0, r.sharesLeft))} {unit}.</li>
                    </ul>
                    <p className="muted small">Estimación <InfoTip label="Cómo se calcula">Con lo que llevas apuntado este año. Se venden primero las {unit} más antiguas, estén en el bróker que estén.</InfoTip></p>
                  </div>
                )}
      </div>
    </Dialog>
  );
}
