import { useMutation, useQueryClient } from '@tanstack/react-query';
import { LOCALE } from '../../lib/locale.ts';
import { useRef, useState } from 'react';
import type { Settings } from '@/shared';
import { api, ApiError, authorizedFetch } from '../../api/client.ts';
import { keys, useSettings } from '../../api/hooks.ts';
import { parseBody } from '../../api/responseBody.ts';
import { parseAlertPrice, typedPrice } from './alertPrice.ts';
import { tickRound } from './quickPrice.ts';
import { QuickPrices } from './QuickPrices.tsx';
import { applyAlertsUpdate, undoAlertsUpdate, type AlertChanges, type AlertsUpdate } from './alertsUpdate.ts';
import { Dialog } from '../../components/Dialog.tsx';
import { Icon } from '../../components/Icon.tsx';
import { formError, toast, toastError } from '../../components/feedback.tsx';
import { PushHint } from './PushHint.tsx';
import { parseDecimal, price as fmtPrice } from '../../lib/format.ts';

export type PriceAlert = Settings['priceAlerts'][number];

const MAX = 100;
const QUICK = [-0.1, -0.05, 0.05, 0.1];

const newId = () => `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;

const ALERTS_MUTATION = ['settings', 'priceAlerts'] as const;

/** Un aviso suelto, por su id: el servidor cambia ese y deja los demás como estén. Devuelve los ajustes al día. */
async function sendAlert(method: 'PUT' | 'DELETE', id: string, alert?: PriceAlert): Promise<Settings> {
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
      let saved: Settings | undefined;
      for (const a of put) saved = await sendAlert('PUT', a.id, a);
      for (const id of remove) saved = await sendAlert('DELETE', id);
      return saved ?? api.settings();
    },
    // Lo guardado manda, salvo que venga otro cambio detrás: ese ya está pintado y su respuesta llegará después.
    onSuccess: (saved: Settings) => {
      if (qc.isMutating({ mutationKey: ALERTS_MUTATION }) <= 1) qc.setQueryData(keys.settings, saved);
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
    remove: async (id: string) => {
      const current = qc.getQueryData<Settings>(keys.settings)?.priceAlerts ?? alerts;
      const gone = current.find((a) => a.id === id);
      try {
        await save((cur) => cur.filter((a) => a.id !== id));
      } catch (e) {
        return toastError('No se pudo borrar el aviso.')(e);
      }
      // Deshacer vuelve a poner solo el borrado: devolver la lista entera de antes deshacía también lo cambiado después.
      if (gone) toast('Aviso borrado', { action: { label: 'Deshacer', onClick: async () => { await save((cur) => (cur.some((a) => a.id === id) ? cur : [...cur, gone])); } } });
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
  /** Si el precio de ahora aún se está pidiendo o no lo hay: sin él no se puede crear. */
  priceState?: 'ready' | 'loading' | 'missing';
  /** Precio propuesto (el del punto del gráfico donde se pulsó). */
  initial?: number | null;
  onClose: () => void;
}

/**
 * Crear un aviso de precio. Se escribe el precio o se elige una cifra rápida (bajada de un 5 o 10 %, subida de un
 * 5 o 10 %): si queda por encima del precio de ahora avisa al subir; si queda por debajo, al bajar.
 */
export function PriceAlertDialog({ symbol, name, current, currency, initial, priceState = 'ready', onClose }: DialogProps) {
  const pa = usePriceAlerts();
  const [first] = useState(initial ? typedPrice(tickRound(initial)) : '');
  const [text, setText] = useState(first);
  const [note, setNote] = useState('');
  const [error, setError] = useState<string | null>(null);
  const value = parseAlertPrice(text);
  const op: PriceAlert['op'] = current != null && value != null && value > current ? 'above' : 'below';
  const diff = current != null && value != null ? value / current - 1 : null;
  const mine = pa.alerts.filter((a) => a.symbol === symbol);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (value == null || priceState !== 'ready') return;
    setError(null);
    const ok = await pa
      .add({ symbol, name, op, price: value < 0.01 ? value : Math.round(value * 10_000) / 10_000, note: note.trim() || null })
      .catch((err: unknown) => setError(formError(err, 'No se pudo guardar el aviso.')));
    if (ok) {
      toast(`Te avisaremos si ${name} ${op === 'above' ? 'sube' : 'baja'} de ${fmtPrice(value, currency ?? undefined)}`);
      onClose();
    }
  };

  return (
    <Dialog
      title={`Aviso de precio · ${name}`}
      onClose={onClose}
      dirty={text !== first || note.trim() !== ''}
      busy={pa.pending}
      footer={
        <>
          <button type="button" className="btn" onClick={onClose}>Cancelar</button>
          <button type="submit" form="price-alert-form" className="btn btn--primary" disabled={value == null || pa.pending || priceState !== 'ready'}>
            Crear aviso
          </button>
        </>
      }
    >
      <form id="price-alert-form" className="price-alert" onSubmit={submit}>
        {error && <p className="error-box" role="alert">{error}</p>}
        {priceState === 'loading' && <p className="muted" role="status">Buscando su precio…</p>}
        {priceState === 'missing' && <p className="error-box" role="alert">Este valor no tiene precio ahora. Prueba más tarde.</p>}
        {current != null && <p className="muted">Ahora cotiza a <strong className="num">{fmtPrice(current, currency ?? undefined)}</strong>.</p>}
        <div className="field">
          <label htmlFor="price-alert-price">Avisarme cuando el precio {value == null ? 'llegue a' : op === 'above' ? 'suba de' : 'baje de'}</label>
          <input id="price-alert-price" className="input num" inputMode="decimal" autoComplete="off" value={text} onChange={(e) => setText(e.target.value)} placeholder="Precio" autoFocus={!initial} />
          {diff != null && <span className="field__help">{value != null && text.includes('.') && `= ${typedPrice(value)} · `}{diff >= 0 ? '+' : ''}{(diff * 100).toLocaleString(LOCALE, { minimumFractionDigits: 1, maximumFractionDigits: 1 })} % desde ahora</span>}
        </div>
        {current != null && <QuickPrices current={current} steps={QUICK} onPick={setText} />}
        <div className="field">
          <label htmlFor="price-alert-note">Nota (opcional)</label>
          <input id="price-alert-note" className="input" maxLength={80} value={note} onChange={(e) => setNote(e.target.value)} placeholder="p. ej. vender la mitad" />
        </div>
        <PushHint />
        {mine.length > 0 && (
          <>
            <h3 className="price-alert__h">Avisos de este valor</h3>
            <PriceAlertList alerts={mine} currency={currency} onRemove={pa.remove} />
          </>
        )}
      </form>
    </Dialog>
  );
}

export function PriceAlertList({ alerts, currency, currencyOf, onRemove, onOpen, showName }: {
  alerts: PriceAlert[];
  currency?: string | null;
  /** En la lista de todos los avisos, la divisa de cada valor (el aviso no la guarda). */
  currencyOf?: (symbol: string) => string | null | undefined;
  onRemove: (id: string) => void;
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
          <button type="button" className="icon-btn" aria-label={`Borrar el aviso: ${alertText(a, currency)}`} title="Borrar" onClick={() => onRemove(a.id)}>
            <Icon name="trash" size={16} />
          </button>
        </li>
      ))}
    </ul>
  );
}

/** Botón de la ficha: abre el diálogo de aviso de precio del valor. */
export function PriceAlertButton(props: Omit<DialogProps, 'onClose' | 'initial'>) {
  const [open, setOpen] = useState(false);
  const { alerts } = usePriceAlerts();
  const n = alerts.filter((a) => a.symbol === props.symbol).length;
  return (
    <>
      <button type="button" className="btn btn--small" onClick={() => setOpen(true)} title="Avisarme cuando el precio suba o baje de una cifra" aria-label={n > 0 ? `Aviso · ${n}` : undefined}>
        <Icon name="bell" size={14} /> Aviso{n > 0 && <span className="count">{n}</span>}
      </button>
      {open && <PriceAlertDialog {...props} onClose={() => setOpen(false)} />}
    </>
  );
}

/**
 * Valor de una línea de tendencia ahora, como la calcula el servidor: el tiempo corre por sesiones (sin fines de
 * semana), en días para las de diario y en horas para las de intradía.
 */
export function trendValueNow(t1: string, p1: number, t2: string, p2: number, now = Date.now()): number | null {
  const daily = t1.length === 10;
  const session = (ms: number) => {
    const day = Math.floor(ms / 86_400_000);
    const fromMonday = day + 3;
    const weeks = Math.floor(fromMonday / 7);
    const dow = ((fromMonday % 7) + 7) % 7;
    const weekdays = weeks * 5 + Math.min(dow, 5);
    if (daily) return weekdays;
    return weekdays * 24 + (dow >= 5 ? 24 : (((ms % 86_400_000) + 86_400_000) % 86_400_000) / 3_600_000);
  };
  const ms = (t: string) => (t.length === 10 ? Date.parse(`${t}T00:00:00Z`) : Date.parse(t));
  const a = session(ms(t1));
  const b = session(ms(t2));
  if (a === b) return null;
  return p1 + ((p2 - p1) * (session(now) - a)) / (b - a);
}

interface TrendProps {
  symbol: string;
  name: string;
  drawing: { points: { t: string; p: number }[] };
  current: number | null;
  currency?: string | null;
  onClose: () => void;
}

/** Aviso al romper una línea de tendencia dibujada (se prolonga en el tiempo, como en TradingView). */
export function TrendAlertDialog({ symbol, name, drawing, current, currency, onClose }: TrendProps) {
  const pa = usePriceAlerts();
  const [a, b] = drawing.points as [{ t: string; p: number }, { t: string; p: number }];
  const now = trendValueNow(a.t, a.p, b.t, b.p);
  const [op, setOp] = useState<PriceAlert['op']>(current != null && now != null && current > now ? 'below' : 'above');
  const [note, setNote] = useState('');
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    const ok = await pa
      .add({ symbol, name, op, price: 0, note: note.trim() || null, kind: 'line', line: { t1: a.t, p1: a.p, t2: b.t, p2: b.p } })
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

/** Indicadores con aviso (los que calcula el servidor) y el nombre de sus líneas. */
export const ALERT_INDICATORS: Record<string, [string, string][]> = {
  sma: [['v', 'Media']], ema: [['v', 'Media']], wma: [['v', 'Media']],
  rsi: [['v', 'RSI'], ['ma', 'Media del RSI']],
  macd: [['macd', 'MACD'], ['signal', 'Señal'], ['hist', 'Histograma']],
  bb: [['upper', 'Banda superior'], ['mid', 'Base'], ['lower', 'Banda inferior']],
};

/** Escala de cada indicador: solo se cruzan líneas que van en la misma (las medias y Bollinger, con el precio). */
const ALERT_SCALE: Record<string, string> = { sma: 'price', ema: 'price', wma: 'price', bb: 'price', rsi: 'rsi', macd: 'macd' };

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
  /** Los otros indicadores del gráfico. */
  peers?: AlertPeer[];
  onDone: () => void;
}

type Other = NonNullable<NonNullable<PriceAlert['ind']>['other']>;

/** Aviso sobre un indicador: el precio cruza una de sus líneas, o la línea cruza un nivel (RSI por encima de 70…). */
export function IndicatorAlertForm({ symbol, name, kind, params, label, peers = [], onDone }: IndProps) {
  const pa = usePriceAlerts();
  const lines = ALERT_INDICATORS[kind] ?? [];
  const osc = kind === 'rsi' || kind === 'macd';
  const [line, setLine] = useState(lines[0]?.[0] ?? 'v');
  const [target, setTarget] = useState<'price' | 'level' | 'line'>(osc ? 'level' : 'price');
  const [otherKey, setOtherKey] = useState('');
  const [op, setOp] = useState<PriceAlert['op']>('above');
  const [level, setLevel] = useState(kind === 'rsi' ? '70' : '0');
  const [note, setNote] = useState('');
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
      {mine.length > 0 && <PriceAlertList alerts={mine} onRemove={pa.remove} />}
    </div>
  );
}
