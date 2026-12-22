import { localToday, readCash, wealthByBroker, type BrokerWealth, type CashBalances } from '@/shared';
import { useMemo, useState } from 'react';
import { Dialog } from '../../components/Dialog.tsx';
import { formError, toast } from '../../components/feedback.tsx';
import { InfoTip } from '../../components/HoverInfo.tsx';
import { parseDecimal, shortDate } from '../../lib/format.ts';
import { useSavedPref } from '../../lib/savedPref.ts';
import { useEur } from './useEur.ts';
import type { CarteraModel } from './model.ts';

const KEY = 'cartera.efectivo';
const typed = (v: number | null) => (v == null ? '' : String(v).replace('.', ','));
const amount = (raw: string) => parseDecimal(raw, { thousandsDot: true });

export function useWealth(model: CarteraModel) {
  const pref = useSavedPref(KEY);
  const cash = useMemo(() => readCash(pref.value), [pref.value]);
  const today = localToday();
  const rows = useMemo(
    () => wealthByBroker({ open: model.valuation.open, operations: model.view.operations, ledger: model.ledger, cash, today }),
    [model, cash, today],
  );
  const known = rows.filter((r) => r.cashEur != null);
  return { ...pref, cash, rows, cashEur: known.length ? known.reduce((s, r) => s + r.cashEur!, 0) : null };
}

function CashDialog({ rows, model, cash, save, onClose }: {
  rows: BrokerWealth[]; model: CarteraModel; cash: CashBalances; save: ReturnType<typeof useSavedPref>['save']; onClose: () => void;
}) {
  const [brokers, setBrokers] = useState(() => [...new Set([...rows.map((r) => r.broker), ...model.brokers])]);
  const before = useMemo(() => new Map(rows.map((r) => [r.broker, typed(r.cashEur)])), [rows]);
  const [values, setValues] = useState<Record<string, string>>(() => Object.fromEntries(before));
  const [added, setAdded] = useState('');
  const bad = Object.values(values).find((v) => v.trim() && amount(v) == null);
  const changed = brokers.filter((b) => (values[b] ?? '') !== (before.get(b) ?? ''));
  const add = () => {
    const name = added.trim();
    if (name && !brokers.includes(name)) setBrokers([...brokers, name]);
    setAdded('');
  };
  const submit = () => {
    // Solo cambia lo que se ha tocado: el resto sigue contando desde el día en que se puso.
    const next: CashBalances = { ...cash };
    const lastOpId = Math.max(0, ...model.view.operations.map((o) => o.id));
    for (const b of changed) {
      const v = amount(values[b] ?? '');
      if (v == null) delete next[b];
      else next[b] = { eur: v, date: localToday(), lastOpId };
    }
    save.mutate(next, { onSuccess: () => { toast('Efectivo guardado'); onClose(); } });
  };
  return (
    <Dialog title="Efectivo por bróker" className="plan-dialog" dirty={changed.length > 0} onClose={onClose} footer={(
      <>
        <button type="button" className="btn" onClick={onClose}>Cancelar</button>
        <button type="button" className="btn btn--primary" disabled={!!bad || !changed.length || save.isPending} onClick={submit}>
          {save.isPending ? 'Guardando…' : 'Guardar'}
        </button>
      </>
    )}>
      <p className="muted small">Escribe el dinero que tienes hoy en cada bróker, en euros. Las compras, ventas y cobros que apuntes después lo irán moviendo solos.</p>
      {brokers.map((b, i) => (
        <label key={b} className="plan-field">
          <span>{b}</span>
          <input className="input num" inputMode="decimal" autoComplete="off" placeholder="Sin apuntar" aria-label={`Efectivo en ${b} (€)`} autoFocus={i === 0}
            value={values[b] ?? ''} onChange={(e) => setValues({ ...values, [b]: e.target.value })} />
        </label>
      ))}
      <div className="plan-add">
        <input className="input" placeholder="Otra cuenta o bróker" aria-label="Otra cuenta o bróker" maxLength={40} value={added}
          onChange={(e) => setAdded(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); add(); } }} />
        <button type="button" className="btn" disabled={!added.trim()} onClick={add}>Añadir</button>
      </div>
      {bad && <p className="field__error" role="alert">«{bad}» no es un número.</p>}
      {save.isError && <p className="field__error" role="alert">{formError(save.error, 'No se ha podido guardar. Vuelve a intentarlo.')}</p>}
    </Dialog>
  );
}

/** Valores y efectivo de cada bróker: lo que tienes en total y lo que queda libre para comprar. */
export function WealthCard({ model }: { model: CarteraModel }) {
  const eur = useEur();
  const { rows, cash, cashEur, ready, save } = useWealth(model);
  const [editing, setEditing] = useState(false);
  const { valueEur, missing } = model.valuation.summary;
  const known = cashEur != null;
  return (
    <section className="pcard portfolio-wealth" aria-labelledby="wealth-title">
      <div className="pcard__head">
        <h2 id="wealth-title">Patrimonio</h2>
        <InfoTip label="Cómo se calcula el efectivo">
          Parte del saldo que escribiste y le suma las ventas y los cobros netos y le resta las compras que apuntes después. Si ingresas o
          retiras dinero, vuelve a escribir el saldo.
        </InfoTip>
        <button type="button" className="btn btn--small plan-edit" disabled={!ready} onClick={() => setEditing(true)}>{known ? 'Editar efectivo' : 'Añadir efectivo'}</button>
      </div>
      {!known && ready ? <p className="muted">Apunta el dinero que tienes en cada bróker y verás aquí tu patrimonio completo y cuánto te queda libre para comprar.</p> : (
        <>
          <dl className="plan-totals">
            <div><dt>Total</dt><dd className="num">{eur(missing.length || cashEur == null ? null : valueEur + cashEur)}</dd></div>
            <div><dt>Libre para comprar</dt><dd className="num">{eur(cashEur)}</dd></div>
          </dl>
          <table className="plan-table">
            <thead><tr><th scope="col">Bróker</th><th scope="col">Valores</th><th scope="col">Efectivo</th></tr></thead>
            <tbody>
              {rows.map((r) => (
                <tr key={r.broker}>
                  <th scope="row">{r.broker}{r.since && <span className="sub">
                    {r.movedEur ? `${eur(r.movedEur)} desde el ${shortDate(r.since)}` : `Saldo del ${shortDate(r.since)}`}
                  </span>}</th>
                  <td className="num">{eur(r.stocksEur)}</td>
                  <td className="num">{r.cashEur == null ? <span className="muted">{ready ? 'Sin apuntar' : '–'}</span> : eur(r.cashEur)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          {rows.some((r) => (r.cashEur ?? 0) < 0) && <p className="muted small">Un saldo en negativo suele ser un ingreso sin apuntar: edita el efectivo.</p>}
        </>
      )}
      {editing && <CashDialog rows={rows} model={model} cash={cash} save={save} onClose={() => { save.reset(); setEditing(false); }} />}
    </section>
  );
}
