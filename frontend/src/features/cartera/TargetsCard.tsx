import { plain, readTargets, splitContribution, targetRows, type Target } from '@/shared';
import { useMemo, useRef, useState } from 'react';
import { flushSync } from 'react-dom';
import { CompanyLogo } from '../../components/CompanyLogo.tsx';
import { Dialog } from '../../components/Dialog.tsx';
import { shortCompany } from '../../lib/companyName.ts';
import { formError, toast } from '../../components/feedback.tsx';
import { InfoTip } from '../../components/HoverInfo.tsx';
import { Icon } from '../../components/Icon.tsx';
import { money, parseDecimal, qty, share } from '../../lib/format.ts';
import { usePrivate } from '../../lib/privacy.ts';
import { useSavedPref } from '../../lib/savedPref.ts';
import type { CarteraModel } from './model.ts';
import { targetsAfter } from './applyEdits.ts';
import { useWealth } from './useWealth.ts';
import './plan.css';

const KEY = 'cartera.objetivos';
const eur = (v: number) => money(v, 'EUR', 2);
/** Menos de medio punto de diferencia es estar en el objetivo. */
const CLOSE = 0.005;

interface Draft { ticker: string; name: string; pct: string }

function TargetsDialog({ targets, model, save, onClose }: {
  targets: Target[]; model: CarteraModel; save: ReturnType<typeof useSavedPref>['save']; onClose: () => void;
}) {
  const drafts = (list: readonly Target[]) => list.map((t): Draft => ({ ticker: t.ticker, name: model.names.get(t.ticker) ?? t.name, pct: String(+(t.weight * 100).toFixed(4)).replace('.', ',') }));
  // Como estaba al abrir: lo que llegue después de otro dispositivo no cuenta como tocado aquí.
  const [initial, setInitial] = useState(() => drafts(targets));
  const [rows, setRows] = useState(initial);
  const [added, setAdded] = useState('');
  const list = useRef<HTMLDivElement>(null);
  const addInput = useRef<HTMLInputElement>(null);
  const { open, summary } = model.valuation;
  // Con el mismo emparejamiento que la tarjeta: un valor con objetivo puesto por su nombre o en otra bolsa no se ofrece.
  const taken = new Set(targetRows(rows.map((r) => ({ ticker: r.ticker, name: r.name, weight: 0 })), open, summary.valueEur).map((t) => t.row?.ticker));
  const left = open.filter((r) => !taken.has(r.ticker)).sort((a, b) => (b.valueEur ?? 0) - (a.valueEur ?? 0));
  /** Lo que pesa hoy, hacia abajo a un decimal; vacío si no se sabe (faltan precios) o no llega. */
  const nowPct = (valueEur: number | null) => {
    const pct = summary.missing.length || !valueEur || !summary.valueEur ? 0 : Math.floor((valueEur / summary.valueEur) * 1000) / 10;
    return pct ? String(pct).replace('.', ',') : '';
  };
  const put = (next: Draft) => {
    setAdded('');
    // Ya está: se va a su peso, que es lo que se querrá cambiar.
    const same = rows.findIndex((r) => r.ticker === next.ticker || plain(r.ticker) === plain(next.ticker) || plain(r.name) === plain(next.name));
    if (same < 0) setRows([...rows, next]);
    else list.current?.querySelectorAll<HTMLInputElement>('.plan-pct input')[same]?.focus();
  };
  /** El foco pasa al «Quitar» siguiente o, si era el último, a «Añadir un valor» (con el dedo no: saldría el teclado). */
  const remove = (i: number, byKeyboard: boolean) => {
    flushSync(() => setRows(rows.filter((_, k) => k !== i)));
    const next = list.current?.querySelectorAll<HTMLButtonElement>('.icon-btn')[i];
    if (next) next.focus();
    else if (byKeyboard) addInput.current?.focus();
  };
  const bad = rows.find((r) => !((parseDecimal(r.pct) ?? 0) > 0));
  const sum = rows.reduce((s, r) => s + (parseDecimal(r.pct) ?? 0), 0);
  const over = sum > 100.0001;
  const add = () => {
    const text = added.trim();
    if (!text) return;
    // Con el emparejamiento de siempre (nombre, ticker o símbolo, sin tildes ni mayúsculas): escrito de otra manera, el
    // mismo valor salía dos veces y el reparto lo contaba por separado.
    const row = targetRows([{ ticker: text, name: text, weight: 0 }], open, summary.valueEur)[0]!.row;
    // Con objetivo puesto de otra manera (su nombre, otra bolsa), el que ya está.
    const mine = row && targetRows(rows.map((r) => ({ ticker: r.ticker, name: r.name, weight: 0 })), open, summary.valueEur).findIndex((x) => x.row?.ticker === row.ticker);
    if (mine != null && mine >= 0) return put(rows[mine]!);
    put(row ? { ticker: row.ticker, name: row.name, pct: '' } : { ticker: text, name: text, pct: '' });
  };
  const submit = () => {
    const parsed = (list: Draft[]) => list.map((r): Target => ({ ticker: r.ticker, name: r.name, weight: Math.min(1, parseDecimal(r.pct)! / 100) }));
    save.mutate((saved) => {
      const now = readTargets(saved);
      const next = targetsAfter(now, parsed(initial), parsed(rows));
      if (next.reduce((s, t) => s + t.weight, 0) <= 1.000001) return next;
      // Con lo llegado mientras tanto pasan del 100 %: se enseña todo junto, con su aviso, para que se ajuste.
      setInitial(drafts(now));
      setRows(drafts(next));
      return undefined;
    }, { onSuccess: (done) => { if (done) { toast('Pesos objetivo guardados'); onClose(); } } });
  };
  const changed = JSON.stringify(rows) !== JSON.stringify(initial);
  return (
    <Dialog title="Pesos objetivo" className="plan-dialog" dirty={changed} busy={save.isPending} onClose={onClose} footer={(
      <>
        <button type="button" className="btn" onClick={onClose}>Cancelar</button>
        <button type="button" className="btn btn--primary" disabled={!!bad || over || !changed || save.isPending} onClick={submit}>{save.isPending ? 'Guardando…' : 'Guardar'}</button>
      </>
    )}>
      <div ref={list} className="plan-rows">{rows.map((r, i) => (
        <div key={r.ticker} className="plan-field">
          <span>{r.name}</span>
          <span className="plan-pct">
            <input className="input num" inputMode="decimal" autoComplete="off" aria-label={`Objetivo de ${r.name} (%)`} autoFocus={!r.pct} value={r.pct}
              onChange={(e) => setRows(rows.map((x, k) => (k === i ? { ...x, pct: e.target.value } : x)))} /> %
          </span>
          <button type="button" className="icon-btn" aria-label={`Quitar ${r.name}`} title="Quitar" onClick={(e) => remove(i, e.detail === 0)}><Icon name="trash" /></button>
        </div>
      ))}</div>
      <div className="plan-add">
        <input ref={addInput} className="input" list="plan-values" placeholder="Añadir otro valor" aria-label="Añadir un valor" maxLength={80} value={added}
          onChange={(e) => setAdded(e.target.value)} onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); add(); } }} />
        <datalist id="plan-values">{left.map((r) => <option key={r.ticker} value={r.name}>{r.ticker}</option>)}</datalist>
        <button type="button" className="btn" disabled={!added.trim()} onClick={add}>Añadir</button>
      </div>
      {left.length > 0 && (
        <div className="op-quick" role="group" aria-label="Tus valores">
          {left.map((r) => (
            <button key={r.ticker} type="button" className="chip-btn" title={r.name} onClick={() => put({ ticker: r.ticker, name: r.name, pct: nowPct(r.valueEur) })}>
              <CompanyLogo isin={r.instrument?.isin} symbol={r.instrument?.symbol} name={r.name} size={20} />
              {shortCompany(r.name)}
            </button>
          ))}
        </div>
      )}
      {rows.length > 0 && <p className={over ? 'field__error' : 'muted small'} role="status">
        {over ? `Suman ${share(sum / 100)}: no pueden pasar del 100 %.` : `Suman ${share(sum / 100)}.`}
      </p>}
      {save.isError && <p className="field__error" role="alert">{formError(save.error, 'No se ha podido guardar. Vuelve a intentarlo.')}</p>}
    </Dialog>
  );
}

/** Cuánto pesa cada valor frente a lo que se quiere, y cómo repartir dinero nuevo para acercarse sin vender. */
export function TargetsCard({ model, withCash }: { model: CarteraModel; /** Con «Patrimonio» a la vista, la aportación propuesta es el efectivo libre. */ withCash: boolean }) {
  const { value, ready, save } = useSavedPref(KEY);
  const targets = useMemo(() => readTargets(value), [value]);
  const wealth = useWealth(model);
  const cashEur = withCash ? wealth.cashEur : null;
  const [editing, setEditing] = useState(false);
  const [typedAmount, setAmount] = useState<string | null>(null);
  const { valueEur, missing } = model.valuation.summary;
  const rows = useMemo(() => targetRows(targets, model.valuation.open, valueEur), [targets, model.valuation.open, valueEur]);
  const amount = typedAmount ?? (cashEur && cashEur > 0 ? String(Math.floor(cashEur)) : '');
  // Lo que sale solo es el efectivo libre: con el modo privado no se enseña hasta escribir otra cifra.
  const hiddenCash = usePrivate() && typedAmount == null && !!amount;
  const n = parseDecimal(amount, { thousandsDot: true });
  const plan = n && n > 0 && !missing.length ? splitContribution(rows, valueEur, n) : null;
  // En acciones, lo que cuestan las enteras; lo que no llega a otra más se suma a lo que sobra.
  const buys = (plan?.parts ?? []).filter((p) => p.eur >= 0.01).sort((a, b) => b.eur - a.eur);
  const rest = n && plan ? n - buys.reduce((s, p) => s + p.cost, 0) : 0;
  return (
    <section className="pcard portfolio-targets" aria-labelledby="targets-title">
      <div className="pcard__head">
        <h2 id="targets-title">Pesos objetivo</h2>
        <InfoTip label="Cómo se calculan los pesos">
          El peso es sobre el valor de tus acciones y fondos, sin contar el efectivo. El reparto solo compra: pone el dinero en lo que va más
          retrasado respecto a su objetivo.
        </InfoTip>
        <button type="button" className="btn btn--small plan-edit" disabled={!ready} onClick={() => setEditing(true)}>{targets.length ? 'Editar' : 'Elegir pesos'}</button>
      </div>
      {!targets.length ? <p className="muted">Di qué peso quieres para cada valor (por ejemplo, 10 % Santander y 30 % S&amp;P 500) y verás cuánto te desvías y cómo repartir lo próximo que inviertas.</p>
        : missing.length > 0 ? <p className="muted">Faltan precios de {missing.join(', ')}: los pesos se verán cuando lleguen.</p> : (
          <>
            <ul className="target-list">
              {rows.map((r) => {
                const diff = r.actual - r.weight;
                const scale = Math.max(...rows.map((x) => Math.max(x.actual, x.weight)));
                return (
                  <li key={r.ticker}>
                    <span className="target-list__name with-logo">
                      <CompanyLogo isin={r.row?.instrument?.isin} symbol={r.row?.instrument?.symbol} name={r.row?.name ?? r.name} size={24} />
                      <span>{r.row?.name ?? r.name}</span>
                    </span>
                    <span className="target-list__weights num">{share(r.actual)} <span className="muted">de {share(r.weight)}</span></span>
                    <span className="target-bar" aria-hidden><i style={{ width: `${(r.actual / scale) * 100}%` }} /><b style={{ left: `${(r.weight / scale) * 100}%` }} /></span>
                    <span className="sub">{Math.abs(diff) < CLOSE ? 'En su objetivo' : diff > 0 ? `Sobran ${eur(r.gapEur)}` : `Faltan ${eur(-r.gapEur)}`}</span>
                  </li>
                );
              })}
            </ul>
            <div className="contribution">
              <label className="plan-field">
                <span>Repartir una aportación de</span>
                <span className="plan-pct"><input className="input num" inputMode="decimal" autoComplete="off" aria-label="Aportación (€)" placeholder={hiddenCash ? '•••' : '1000'} value={hiddenCash ? '' : amount} onChange={(e) => setAmount(e.target.value)} /> €</span>
              </label>
              <div aria-live="polite">
                {amount.trim() && !(n && n > 0) && <p className="field__error">«{amount}» no es un importe.</p>}
                {plan && (
                  <ul className="contribution__list">
                    {buys.map((p) => (
                      <li key={p.target.ticker}>
                        <span>{p.target.row?.name ?? p.target.name}</span>
                        <span className="num"><strong>{p.cost > 0 ? eur(p.cost) : '–'}</strong>
                          <span className="sub">{p.shares === 0 ? 'No llega a una acción' : <>{p.shares != null && `${qty(p.shares)} ${p.shares === 1 ? 'acción' : 'acciones'} · `}pasa al {share(p.after)}</>}</span></span>
                      </li>
                    ))}
                    {rest >= 0.01 && <li><span className="muted">Sobra</span><span className="num"><strong>{eur(rest)}</strong>{plan.leftEur >= 0.01 && <span className="sub">tus objetivos ya quedan cubiertos</span>}</span></li>}
                  </ul>
                )}
              </div>
            </div>
          </>
        )}
      {editing && <TargetsDialog targets={targets} model={model} save={save} onClose={() => { save.reset(); setEditing(false); }} />}
    </section>
  );
}
