import { useMutation, useQueryClient } from '@tanstack/react-query';
import { LOCALE } from '../../lib/locale.ts';
import { useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { Settings } from '@/shared';
import { api, ApiError, authorizedFetch } from '../../api/client.ts';
import { keys, useSettings } from '../../api/hooks.ts';
import { parseBody } from '../../api/responseBody.ts';
import { beforeAsking } from '../../api/userData.ts';
import { parseAlertPrice, typedPrice } from './alertPrice.ts';
import { alertLine, priceMoment, trendValueAt, type LineChart, type PriceMoment } from './trendLine.ts';
import { tickRound } from './quickPrice.ts';
import { ALERT_INDICATORS, ALERT_KINDS, ALERT_SCALE, buildInd, defaultOther, draftParams, indDraft, KIND_ORDER, type AlertIndKind, type AlertIndLine, type IndDraft, type IndTarget } from './indicatorAlert.ts';
import { QuickPrices } from './QuickPrices.tsx';
import { applyAlertsUpdate, undoAlertsUpdate, type AlertChanges, type AlertsUpdate } from './alertsUpdate.ts';
import { Dialog } from '../../components/Dialog.tsx';
import { Icon } from '../../components/Icon.tsx';
import { formError, toast, toastError } from '../../components/feedback.tsx';
import { askDiscard } from '../../components/unsaved.ts';
import { PushHint } from './PushHint.tsx';
import { parseDecimal, price as fmtPrice } from '../../lib/format.ts';

export type PriceAlert = Settings['priceAlerts'][number];

const MAX = 100;
const QUICK = [-0.1, -0.05, 0.05, 0.1];

const newId = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

const ALERTS_MUTATION = ['settings', 'priceAlerts'] as const;

/** Un aviso suelto, por su id: el servidor cambia ese y deja los demás como estén. Devuelve los ajustes al día. */
export async function sendAlert(method: 'PUT' | 'DELETE', id: string, alert?: PriceAlert): Promise<Settings> {
  const res = await authorizedFetch(method, `/api/settings/price-alerts/${encodeURIComponent(id)}`, alert);
  const parsed = parseBody(await res.text(), res.ok, (data) => Array.isArray((data as Settings | null)?.priceAlerts));
  if (!parsed.ok) throw new ApiError(res.status, parsed.message);
  if (!res.ok) throw new ApiError(res.status, (parsed.data as { error?: string }).error ?? `Error ${res.status}`);
  return parsed.data as Settings;
}

/**
 * Los avisos de precio del usuario (en sus ajustes: los vigila el servidor y llegan por push con la app cerrada).
 * Cada cambio sale de la lista que hay en ese momento en la caché (ver `alertsUpdate.ts`), se pinta ya y al servidor
 * van solo los avisos cambiados, de uno en uno y en orden: así dos dispositivos no se pisan.
 */
export function usePriceAlerts() {
  const qc = useQueryClient();
  const settings = useSettings();
  const update = useMutation({
    mutationKey: ALERTS_MUTATION,
    scope: { id: 'price-alerts' },
    mutationFn: async ({ put, remove }: AlertChanges & { before: readonly PriceAlert[] }) => {
      const late = beforeAsking(qc, { own: put.length + remove.length });
      let saved: Settings | undefined;
      for (const a of put) saved = await sendAlert('PUT', a.id, a);
      for (const id of remove) saved = await sendAlert('DELETE', id);
      return { saved: saved ?? await api.settings(), late };
    },
    // Lo guardado manda, salvo que venga otro cambio detrás: ese ya está pintado y su respuesta llegará después.
    onSuccess: ({ saved, late }) => {
      if (qc.isMutating({ mutationKey: ALERTS_MUTATION }) <= 1) late(keys.settings, saved);
    },
    // Lo pintado por adelantado se quita antes de volver a pedir: sin red, el aviso se quedaba en la lista sin existir.
    onError: (_e, { before, ...changes }) => {
      undoAlertsUpdate(qc, keys.settings, before, changes);
      return qc.invalidateQueries({ queryKey: keys.settings });
    },
  });
  const alerts: PriceAlert[] = settings.data?.priceAlerts ?? [];
  /** Acepta la lista nueva o, mejor, cómo sacarla de la actual (`(cur) => …`). */
  const save = async (change: AlertsUpdate) => {
    await qc.cancelQueries({ queryKey: keys.settings });
    const before = qc.getQueryData<Settings>(keys.settings)?.priceAlerts ?? [];
    return update.mutateAsync({ ...applyAlertsUpdate(qc, keys.settings, change), before });
  };
  /** El del aviso que se está creando: si se pierde la respuesta y se vuelve a pulsar, es el mismo y no se duplica. */
  const draftId = useRef(newId());
  return {
    alerts,
    save,
    pending: update.isPending,
    add: async (a: Omit<PriceAlert, 'id' | 'createdAt'>) => {
      const current = qc.getQueryData<Settings>(keys.settings)?.priceAlerts ?? alerts;
      if (current.length >= MAX) {
        toast(`Como mucho ${MAX} avisos de precio. Borra alguno antes.`, { kind: 'error' });
        return false;
      }
      const id = draftId.current;
      await save((cur) => [...cur.filter((x) => x.id !== id), { ...a, id, createdAt: new Date().toISOString() }]);
      if (draftId.current === id) draftId.current = newId();
      return true;
    },
    /** Cambia un aviso ya puesto, con su mismo id. Si otro dispositivo lo borró mientras, vuelve a quedar puesto. */
    edit: (a: PriceAlert) => save((cur) => (cur.some((x) => x.id === a.id) ? cur.map((x) => (x.id === a.id ? a : x)) : [...cur, a])),
    remove: async (id: string) => {
      const current = qc.getQueryData<Settings>(keys.settings)?.priceAlerts ?? alerts;
      const gone = current.find((a) => a.id === id);
      try {
        await save((cur) => cur.filter((a) => a.id !== id));
      } catch (e) {
        return toastError('No se pudo borrar el aviso.')(e);
      }
      // Deshacer vuelve a poner solo el borrado: devolver la lista entera de antes deshacía también lo cambiado después.
      if (gone) toast(`Aviso de ${gone.name || gone.symbol} borrado.`, { action: { label: 'Deshacer', group: { key: 'price-alert', text: (n) => `${n} avisos borrados.` }, onClick: async () => { await save((cur) => (cur.some((a) => a.id === id) ? cur : [...cur, gone])); } } });
    },
  };
}

/** «sube de 17,00» / «baja de 8,00» / «cruza al alza la línea de tendencia» / «RSI 14 sube de 70». */
export const alertText = (a: Pick<PriceAlert, 'op' | 'price'> & Partial<Pick<PriceAlert, 'kind' | 'ind'>>, currency?: string | null) => {
  const up = a.op === 'above';
  if (a.kind === 'line') return `Rompe ${up ? 'al alza' : 'a la baja'} la línea de tendencia`;
  if (a.kind === 'indicator' && a.ind) {
    const label = a.ind.label || a.ind.kind.toUpperCase();
    if (a.ind.target === 'line' && a.ind.other) {
      return `${label} cruza ${up ? 'al alza' : 'a la baja'} ${a.ind.other.label || a.ind.other.kind.toUpperCase()}`;
    }
    return a.ind.target === 'price'
      ? `Cruza ${up ? 'al alza' : 'a la baja'} ${label}`
      : `${label} ${up ? 'sube de' : 'baja de'} ${a.price.toLocaleString(LOCALE, { maximumFractionDigits: 4 })}`;
  }
  return `${up ? 'Sube de' : 'Baja de'} ${fmtPrice(a.price, currency ?? undefined)}`;
};

interface DialogProps {
  symbol: string;
  name: string;
  /** Precio de ahora: decide si el aviso es de subida o de bajada y da las cifras rápidas. */
  current: number | null;
  currency?: string | null;
  /** Si el precio de ahora aún se está pidiendo o no lo hay: sin él no se puede crear uno de precio. */
  priceState?: 'ready' | 'loading' | 'missing';
  /** Precio propuesto (el del punto del gráfico donde se pulsó). */
  initial?: number | null;
  /** Aviso ya puesto que se cambia; sin él, uno nuevo. */
  edit?: PriceAlert;
  onClose: () => void;
}

/** Qué se vigila: el precio, un indicador (contra el precio, un nivel u otra línea) o una línea dibujada. */
type Watch = 'fixed' | IndTarget | 'trend';

const watchOf = (a?: PriceAlert): Watch => (a?.kind === 'line' ? 'trend' : a?.kind === 'indicator' && a.ind ? a.ind.target : 'fixed');

/** Lo que se propone al elegir cada condición: el precio con la media de 200, la de 50 con la de 200 y el RSI en 70. */
const startOf = (watch: Watch) => (watch === 'level' ? indDraft('rsi') : indDraft('sma', 'v', { n: watch === 'line' ? 50 : 200 }));

/** Un indicador del aviso: cuál es, qué línea suya y con qué parámetros. */
function IndFields({ id, label, value, kinds, paramsHidden, onChange }: {
  id: string;
  label: string;
  value: IndDraft;
  kinds: AlertIndKind[];
  /** Usa los mismos parámetros que el otro indicador: no se repiten. */
  paramsHidden?: boolean;
  onChange: (next: IndDraft) => void;
}) {
  const lines = ALERT_INDICATORS[value.kind]!;
  // El periodo de la media del RSI solo cuenta si es esa la línea que se mira.
  const params = ALERT_KINDS[value.kind].params.filter((p) => p.key !== 'ma' || value.line === 'ma');
  return (
    <div className="alert-ind" role="group" aria-label={label}>
      <div className="field">
        <label htmlFor={`${id}-kind`}>{label}</label>
        <select id={`${id}-kind`} value={value.kind} onChange={(e) => onChange(indDraft(e.target.value as AlertIndKind))}>
          {kinds.map((k) => <option key={k} value={k}>{ALERT_KINDS[k].name}</option>)}
        </select>
      </div>
      {lines.length > 1 && (
        <div className="field">
          <label htmlFor={`${id}-line`}>Línea</label>
          <select id={`${id}-line`} value={value.line} onChange={(e) => onChange({ ...value, line: e.target.value as AlertIndLine })}>
            {lines.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
          </select>
        </div>
      )}
      {!paramsHidden && params.map((p) => (
        <div key={p.key} className="field alert-ind__param">
          <label htmlFor={`${id}-${p.key}`}>{p.label}</label>
          <input id={`${id}-${p.key}`} className="input num" inputMode={p.decimal ? 'decimal' : 'numeric'} autoComplete="off" value={value.text[p.key]}
            aria-invalid={draftParams({ ...value, text: { ...indDraft(value.kind).text, [p.key]: value.text[p.key]! } }) == null || undefined}
            onChange={(e) => onChange({ ...value, text: { ...value.text, [p.key]: e.target.value } })} />
        </div>
      ))}
    </div>
  );
}

const typedLevel = (n: number) => String(n).replace('.', ',');

/** Crear o cambiar un aviso del valor: de precio, de un indicador o de un cruce entre dos. */
export function PriceAlertDialog({ edit, onClose, ...props }: DialogProps) {
  /** El que se cambia, elegido en la lista de abajo o ya al abrir. */
  const [editing, setEditing] = useState(edit);
  const back = edit || !editing ? undefined : () => setEditing(undefined);
  return <AlertForm key={editing?.id ?? ''} {...props} edit={editing} onEdit={setEditing} onBack={back} onClose={onClose} />;
}

/**
 * El formulario. En los de precio se escribe la cifra o se elige una rápida (un 5 o un 10 % arriba o abajo): si queda
 * por encima del precio de ahora avisa al subir; si queda por debajo, al bajar.
 */
function AlertForm({ symbol, name, current, currency, initial, priceState: asked = 'ready', edit, onEdit, onBack, onClose }: DialogProps & {
  onEdit: (a: PriceAlert) => void;
  onBack?: () => void;
}) {
  // Sin precio no se sabe si el aviso es de subida o de bajada.
  const priceState = asked === 'ready' && current == null ? 'missing' : asked;
  const pa = usePriceAlerts();
  const ind = edit?.kind === 'indicator' ? edit.ind : null;
  const [first] = useState(() => {
    const watch = watchOf(edit);
    const a = ind ? indDraft(ind.kind, ind.line, ind.params) : startOf(watch);
    return {
      watch,
      text: edit ? (watch === 'fixed' ? typedPrice(edit.price) : '') : initial ? typedPrice(tickRound(initial)) : '',
      a,
      b: ind?.other ? indDraft(ind.other.kind, ind.other.line, ind.other.params) : defaultOther(a),
      level: watch === 'level' && edit ? typedLevel(edit.price) : '70',
      dir: edit?.op ?? ('above' as PriceAlert['op']),
      note: edit?.note ?? '',
    };
  });
  const [form, setForm] = useState(first);
  const set = (patch: Partial<typeof first>) => setForm((f) => ({ ...f, ...patch }));
  const { watch, text, a, b, dir, note } = form;
  const [error, setError] = useState<string | null>(null);
  const dirty = JSON.stringify(form) !== JSON.stringify(first);

  const value = parseAlertPrice(text);
  // Sin tocar la cifra, el aviso sigue siendo del mismo lado aunque el precio ya la haya pasado (p. ej. al cambiar la nota).
  const samePrice = first.watch === 'fixed' && edit != null && text === first.text;
  const fixedOp: PriceAlert['op'] = samePrice ? edit.op : current != null && value != null && value > current ? 'above' : 'below';
  const diff = current != null && value != null ? value / current - 1 : null;
  const level = parseDecimal(form.level); // vacío o mal escrito, null: antes un nivel vacío se guardaba como 0

  /** Un oscilador se cruza con otra línea suya: si tenían los mismos parámetros, los siguen teniendo. */
  const osc = ALERT_SCALE[a.kind] !== 'price';
  const linked = osc && a.kind === b.kind && JSON.stringify(first.a.text) === JSON.stringify(first.b.text);
  const setA = (next: IndDraft) => {
    const patch: Partial<typeof first> = { a: next };
    if (next.kind !== a.kind && ALERT_SCALE[next.kind] !== ALERT_SCALE[b.kind]) patch.b = defaultOther(next);
    else if (osc && next.kind === b.kind) {
      if (linked || first.a.kind !== next.kind) patch.b = { ...b, text: { ...next.text, ...(b.line === 'ma' ? { ma: b.text.ma! } : {}) }, extra: next.extra };
      if (next.line === b.line) patch.b = { ...(patch.b ?? b), line: defaultOther(next).line };
    }
    if (next.kind !== a.kind && watch === 'level') patch.level = next.kind === 'rsi' ? '70' : next.kind === 'macd' ? '0' : '';
    set(patch);
  };
  const setWatch = (w: Watch) => {
    // Al volver a la condición que tenía, lo suyo; en las demás, lo que se suele poner.
    const start = w === first.watch ? first.a : startOf(w);
    set({ watch: w, a: start, b: w === first.watch ? first.b : defaultOther(start), level: w === first.watch ? first.level : '70' });
  };

  /** Lo que se guarda; null si falta algo por rellenar. */
  const draft = (): Omit<PriceAlert, 'id' | 'createdAt'> | null => {
    const base = { symbol, name, note: note.trim() || null };
    if (watch === 'trend') return edit ? { ...base, op: dir, price: 0, kind: 'line', line: edit.line } : null;
    if (watch === 'fixed') {
      if (value == null || (priceState !== 'ready' && !samePrice)) return null;
      return { ...base, op: fixedOp, price: samePrice ? edit.price : value < 0.01 ? value : Math.round(value * 10_000) / 10_000 };
    }
    const built = buildInd(a, watch, b);
    if (!built || (watch === 'level' && level == null)) return null;
    return { ...base, op: dir, price: watch === 'level' ? level! : 0, kind: 'indicator', ind: built };
  };
  const ready = draft();
  const mine = pa.alerts.filter((x) => x.symbol === symbol && x.id !== edit?.id);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!ready || pa.pending) return;
    setError(null);
    const fail = (err: unknown) => { setError(formError(err, 'No se pudo guardar el aviso.')); return false; };
    const ok = edit
      ? await pa.edit({ ...ready, id: edit.id, createdAt: edit.createdAt }).then(() => true, fail)
      : await pa.add(ready).catch(fail);
    if (!ok) return;
    toast(edit ? `Aviso de ${name} cambiado`
      : watch === 'fixed' ? `Te avisaremos si ${name} ${ready.op === 'above' ? 'sube' : 'baja'} de ${fmtPrice(ready.price, currency ?? undefined)}`
        : `Aviso de ${name} creado`);
    onClose();
  };
  const leave = (go: () => void) => async () => { if (!dirty || await askDiscard()) go(); };

  const kinds = watch === 'price' ? KIND_ORDER.filter((k) => ALERT_SCALE[k] === 'price') : KIND_ORDER;
  return (
    <Dialog
      title={`${edit ? 'Editar aviso' : 'Nuevo aviso'} · ${name}`}
      onBack={onBack && (() => void leave(onBack)())}
      onClose={onClose}
      dirty={dirty}
      busy={pa.pending}
      footer={
        <>
          <button type="button" className="btn" data-cancel onClick={onClose}>Cancelar</button>
          <button type="submit" form="price-alert-form" className="btn btn--primary" disabled={!ready || pa.pending || (!!edit && !dirty)}>
            {edit ? 'Guardar' : 'Crear aviso'}
          </button>
        </>
      }
    >
      <form id="price-alert-form" className="price-alert" onSubmit={submit}>
        {error && <p className="error-box" role="alert">{error}</p>}
        {watch === 'fixed' && priceState === 'loading' && <p className="muted" role="status">Buscando su precio…</p>}
        {watch === 'fixed' && priceState === 'missing' && <p className="error-box" role="alert">Este valor no tiene precio ahora. Prueba más tarde.</p>}
        {current != null && <p className="muted">Ahora cotiza a <strong className="num">{fmtPrice(current, currency ?? undefined)}</strong>.</p>}
        {watch !== 'trend' && (
          <div className="field">
            <label htmlFor="price-alert-watch">Avisarme cuando</label>
            <select id="price-alert-watch" value={watch} onChange={(e) => setWatch(e.target.value as Watch)}>
              <option value="fixed">El precio llegue a una cifra</option>
              <option value="price">El precio cruce una media o una banda</option>
              <option value="line">Se crucen dos indicadores</option>
              <option value="level">Un indicador pase de un nivel</option>
            </select>
          </div>
        )}
        {watch === 'fixed' && (
          <>
            <div className="field">
              <label htmlFor="price-alert-price">{value == null || (current == null && !samePrice) ? 'Precio' : fixedOp === 'above' ? 'Cuando suba de' : 'Cuando baje de'}</label>
              <input id="price-alert-price" className="input num" inputMode="decimal" autoComplete="off" value={text} onChange={(e) => set({ text: e.target.value })} placeholder="Precio" data-autofocus={(!initial && !edit) || undefined} />
              {diff != null && <span className="field__help">{value != null && text.includes('.') && `= ${typedPrice(value)} · `}{diff >= 0 ? '+' : ''}{(diff * 100).toLocaleString(LOCALE, { minimumFractionDigits: 1, maximumFractionDigits: 1 })} % desde ahora</span>}
            </div>
            {current != null && <QuickPrices current={current} steps={QUICK} onPick={(t) => set({ text: t })} />}
          </>
        )}
        {(watch === 'price' || watch === 'level' || watch === 'line') && (
          <IndFields id="alert-a" label="Indicador" value={a} kinds={kinds} onChange={setA} />
        )}
        {watch === 'line' && (
          <IndFields id="alert-b" label="Cruza con" value={b} kinds={KIND_ORDER.filter((k) => ALERT_SCALE[k] === ALERT_SCALE[a.kind])}
            paramsHidden={osc && a.kind === b.kind && a.line !== b.line && JSON.stringify(a.text) === JSON.stringify(b.text) && b.line !== 'ma'}
            onChange={(next) => set({ b: osc && next.kind === a.kind && next.kind !== b.kind ? { ...next, text: a.text, extra: a.extra } : next })} />
        )}
        {watch !== 'fixed' && (
          <div className="alert-ind">
            <div className="field">
              <label htmlFor="price-alert-dir">{watch === 'trend' ? 'Avisarme cuando el precio' : 'Dirección'}</label>
              <select id="price-alert-dir" value={dir} onChange={(e) => set({ dir: e.target.value as PriceAlert['op'] })}>
                <option value="above">{watch === 'trend' ? 'cruce la línea al alza' : watch === 'level' ? 'Sube de' : 'Al alza'}</option>
                <option value="below">{watch === 'trend' ? 'cruce la línea a la baja' : watch === 'level' ? 'Baja de' : 'A la baja'}</option>
              </select>
            </div>
            {watch === 'level' && (
              <div className="field alert-ind__param">
                <label htmlFor="price-alert-level">Nivel</label>
                <input id="price-alert-level" className="input num" inputMode="text" autoComplete="off" value={form.level} aria-invalid={level == null || undefined} onChange={(e) => set({ level: e.target.value })} />
              </div>
            )}
          </div>
        )}
        {watch !== 'fixed' && watch !== 'trend' && <p className="muted small">Se calcula con velas diarias.</p>}
        <div className="field">
          <label htmlFor="price-alert-note">Nota (opcional)</label>
          <input id="price-alert-note" className="input" maxLength={80} value={note} onChange={(e) => set({ note: e.target.value })} placeholder="p. ej. vender la mitad" />
        </div>
        <PushHint />
        {!edit && mine.length > 0 && (
          <>
            <h3 className="price-alert__h">Avisos de este valor</h3>
            <PriceAlertList alerts={mine} currency={currency} onRemove={pa.remove} onEdit={(x) => void leave(() => onEdit(x))()} />
          </>
        )}
      </form>
    </Dialog>
  );
}

export function PriceAlertList({ alerts, currency, currencyOf, onRemove, onEdit, onOpen, showName }: {
  alerts: PriceAlert[];
  currency?: string | null;
  /** En la lista de todos los avisos, la divisa de cada valor (el aviso no la guarda). */
  currencyOf?: (symbol: string) => string | null | undefined;
  onRemove: (id: string) => void;
  onEdit: (alert: PriceAlert) => void;
  /** Lleva al valor del aviso. */
  onOpen?: (symbol: string) => void;
  showName?: boolean;
}) {
  return (
    <ul className="price-alert__list">
      {alerts.map((a) => ({ a, currency: currencyOf?.(a.symbol) ?? currency })).map(({ a, currency }) => (
        <li key={a.id}>
          <span className={`delta ${a.op === 'above' ? 'up' : 'down'}`} aria-hidden="true">{a.op === 'above' ? '▲' : '▼'}</span>
          <div className="alert-list__text">
            {onOpen
              ? <button type="button" className="link-btn" onClick={() => onOpen(a.symbol)}>{showName && `${a.name || a.symbol}: `}{alertText(a, currency)}</button>
              : <strong>{showName ? `${a.name || a.symbol}: ` : ''}{alertText(a, currency)}</strong>}
            {a.note && <span className="muted small">{a.note}</span>}
          </div>
          <button type="button" className="icon-btn" aria-label={`Editar el aviso: ${alertText(a, currency)}`} title="Editar" onClick={() => onEdit(a)}>
            <Icon name="pencil" size={16} />
          </button>
          <button type="button" className="icon-btn" aria-label={`Borrar el aviso: ${alertText(a, currency)}`} title="Borrar" onClick={() => onRemove(a.id)}>
            <Icon name="trash" size={16} />
          </button>
        </li>
      ))}
    </ul>
  );
}

/** Campanita de la ficha: abre los avisos del valor. En el móvil lleva su texto, como los botones de al lado. */
export function PriceAlertButton({ iconOnly, ...props }: Omit<DialogProps, 'onClose' | 'initial' | 'edit'> & { iconOnly?: boolean }) {
  const [open, setOpen] = useState(false);
  const { alerts } = usePriceAlerts();
  const n = alerts.filter((a) => a.symbol === props.symbol).length;
  return (
    <>
      <button type="button" className={`btn btn--small${iconOnly ? ' xp__bell' : ''}`} onClick={() => setOpen(true)} title={n > 0 ? 'Avisos de este valor' : 'Crear un aviso de este valor'} aria-label={n > 0 ? `Aviso · ${n}` : iconOnly ? 'Aviso' : undefined}>
        <Icon name="bell" size={iconOnly ? 16 : 14} />{!iconOnly && ' Aviso'}{n > 0 && <span className="count">{n}</span>}
      </button>
      {open && <PriceAlertDialog {...props} onClose={() => setOpen(false)} />}
    </>
  );
}

interface TrendProps {
  symbol: string;
  name: string;
  drawing: { points: { t: string; p: number }[] };
  /** El gráfico donde está dibujada: el aviso sale de lo que se ve en él. */
  chart: LineChart;
  /** De cuándo es el precio: la línea se mira en ese momento. */
  quote: PriceMoment | null;
  current: number | null;
  currency?: string | null;
  onClose: () => void;
}

/** Aviso al romper una línea de tendencia dibujada (se prolonga en el tiempo, como en TradingView). */
export function TrendAlertDialog({ symbol, name, drawing, chart, quote, current, currency, onClose }: TrendProps) {
  const pa = usePriceAlerts();
  const [when] = useState(() => priceMoment(quote));
  const [line] = useState(() => alertLine(drawing.points, symbol, chart, when));
  const now = trendValueAt(symbol, line, when);
  const [op, setOp] = useState<PriceAlert['op']>(current != null && now != null && current > now ? 'below' : 'above');
  const [note, setNote] = useState('');
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const ok = await pa
      .add({ symbol, name, op, price: 0, note: note.trim() || null, kind: 'line', line })
      .catch(toastError('No se pudo guardar el aviso.'));
    if (ok) {
      toast(`Te avisaremos si ${name} rompe la línea ${op === 'above' ? 'al alza' : 'a la baja'}`);
      onClose();
    }
  };
  return (
    <Dialog
      title={`Aviso en la línea · ${name}`}
      onClose={onClose}
      dirty={note.trim() !== ''}
      busy={pa.pending}
      footer={
        <>
          <button type="button" className="btn" onClick={onClose}>Cancelar</button>
          <button type="submit" form="trend-alert-form" className="btn btn--primary" disabled={pa.pending || now == null}>Crear aviso</button>
        </>
      }
    >
      <form id="trend-alert-form" className="price-alert" onSubmit={submit}>
        {now != null && (
          <p className="muted">
            La línea está ahora en <strong className="num">{fmtPrice(now, currency ?? undefined)}</strong>
            {current != null && <> y el precio en <strong className="num">{fmtPrice(current, currency ?? undefined)}</strong></>}.
          </p>
        )}
        <div className="field">
          <label htmlFor="trend-alert-op">Avisarme cuando el precio</label>
          <select id="trend-alert-op" className="input" value={op} onChange={(e) => setOp(e.target.value as PriceAlert['op'])}>
            <option value="above">cruce la línea al alza</option>
            <option value="below">cruce la línea a la baja</option>
          </select>
        </div>
        <div className="field">
          <label htmlFor="trend-alert-note">Nota (opcional)</label>
          <input id="trend-alert-note" className="input" maxLength={80} value={note} onChange={(e) => setNote(e.target.value)} />
        </div>
        <p className="muted small">Si mueves la línea, crea el aviso de nuevo.</p>
        <PushHint />
      </form>
    </Dialog>
  );
}

/** Otro indicador del gráfico con el que se puede cruzar (MA 20 con MA 200…). */
export interface AlertPeer {
  kind: string;
  params: Record<string, number>;
  label: string;
}

interface IndProps {
  symbol: string;
  name: string;
  kind: string;
  params: Record<string, number>;
  label: string;
  /** Precio de ahora y su divisa, para cambiar el aviso a uno de precio. */
  current: number | null;
  currency?: string | null;
  /** Los otros indicadores del gráfico. */
  peers?: AlertPeer[];
  onDone: () => void;
}

type Other = NonNullable<NonNullable<PriceAlert['ind']>['other']>;

/** Aviso sobre un indicador: el precio cruza una de sus líneas, o la línea cruza un nivel (RSI por encima de 70…). */
export function IndicatorAlertForm({ symbol, name, current, currency, kind, params, label, peers = [], onDone }: IndProps) {
  const pa = usePriceAlerts();
  const lines = ALERT_INDICATORS[kind] ?? [];
  const osc = kind === 'rsi' || kind === 'macd';
  const [line, setLine] = useState(lines[0]?.[0] ?? 'v');
  const [target, setTarget] = useState<'price' | 'level' | 'line'>(osc ? 'level' : 'price');
  const [otherKey, setOtherKey] = useState('');
  const [op, setOp] = useState<PriceAlert['op']>('above');
  const [level, setLevel] = useState(kind === 'rsi' ? '70' : '0');
  const [note, setNote] = useState('');
  const [editing, setEditing] = useState<PriceAlert | null>(null);
  const mine = pa.alerts.filter((a) => a.symbol === symbol && a.kind === 'indicator' && a.ind?.kind === kind);
  const lvl = parseDecimal(level); // vacío o mal escrito, null: antes un nivel vacío se guardaba como 0
  const lineName = lines.find(([k]) => k === line)?.[1] ?? '';
  // Con qué puede cruzarse: las otras líneas de este indicador (la señal del MACD) y las de otros de su misma escala.
  const others: [string, Other][] = [
    ...lines.filter(([k]) => k !== line).map(([k, l]): [string, Other] => [`self:${k}`, { kind: kind as Other['kind'], params, line: k as Other['line'], label: `${label} · ${l}`.slice(0, 40) }]),
    ...peers
      .filter((p) => ALERT_INDICATORS[p.kind] && ALERT_SCALE[p.kind] === ALERT_SCALE[kind] && !(p.kind === kind && JSON.stringify(p.params) === JSON.stringify(params)))
      .flatMap((p, i) => ALERT_INDICATORS[p.kind]!.map(([k, l]): [string, Other] => [
        `peer:${i}:${k}`,
        { kind: p.kind as Other['kind'], params: p.params, line: k as Other['line'], label: (ALERT_INDICATORS[p.kind]!.length > 1 ? `${p.label} · ${l}` : p.label).slice(0, 40) },
      ])),
  ];
  const other = others.find(([k]) => k === otherKey)?.[1] ?? others[0]?.[1];
  const create = async () => {
    if (target === 'level' && lvl == null) return;
    if (target === 'line' && !other) return;
    const full = lines.length > 1 ? `${label} · ${lineName}` : label;
    const ok = await pa
      .add({
        symbol, name, op, price: target === 'level' ? lvl! : 0, note: note.trim() || null, kind: 'indicator',
        ind: { kind: kind as 'sma', params, line: line as 'v', target, label: full.slice(0, 40), ...(target === 'line' ? { other } : {}) },
      })
      .catch(toastError('No se pudo guardar el aviso.'));
    if (ok) {
      toast('Aviso creado');
      onDone();
    }
  };
  return (
    <div className="ind-alert">
      {lines.length > 1 && (
        <label className="xp-inddlg__row">Línea
          <select value={line} onChange={(e) => setLine(e.target.value)}>
            {lines.map(([k, l]) => <option key={k} value={k}>{l}</option>)}
          </select>
        </label>
      )}
      <label className="xp-inddlg__row">Condición, en velas diarias
        <select value={target} onChange={(e) => setTarget(e.target.value as 'price' | 'level' | 'line')}>
          {!osc && <option value="price">El precio cruza la línea</option>}
          <option value="level">La línea cruza un nivel</option>
          {others.length > 0 && <option value="line">La línea cruza otra línea</option>}
        </select>
      </label>
      {target === 'line' && (
        <label className="xp-inddlg__row">Con
          <select value={otherKey || others[0]?.[0]} onChange={(e) => setOtherKey(e.target.value)}>
            {others.map(([k, o]) => <option key={k} value={k}>{o.label}</option>)}
          </select>
        </label>
      )}
      <label className="xp-inddlg__row">Dirección
        <select value={op} onChange={(e) => setOp(e.target.value as PriceAlert['op'])}>
          <option value="above">Al alza</option>
          <option value="below">A la baja</option>
        </select>
      </label>
      {target === 'level' && (
        <label className="xp-inddlg__row">Nivel
          <input type="text" inputMode="decimal" value={level} onChange={(e) => setLevel(e.target.value)} />
        </label>
      )}
      <label className="xp-inddlg__row">Nota
        <input type="text" maxLength={80} value={note} onChange={(e) => setNote(e.target.value)} />
      </label>
      <button type="button" className="btn btn--small btn--primary" disabled={pa.pending || (target === 'level' && lvl == null)} onClick={() => void create()}>
        Crear aviso
      </button>
      <PushHint />
      {mine.length > 0 && <PriceAlertList alerts={mine} currency={currency} onRemove={pa.remove} onEdit={setEditing} />}
      {/* Fuera de la ventana del indicador, que se queda con el tabulador y con Escape de lo que lleva dentro. */}
      {editing && createPortal(
        <div onKeyDown={(e) => e.stopPropagation()}>
          <PriceAlertDialog symbol={symbol} name={name} current={current} currency={currency} edit={editing} onClose={() => setEditing(null)} />
        </div>,
        document.body,
      )}
    </div>
  );
}
