import { useState } from 'react';
import type { Settings } from '@/shared';
import { useSettings, useUpdateSettings } from '../../api/hooks.ts';
import { Dialog } from '../../components/Dialog.tsx';
import { Icon } from '../../components/Icon.tsx';
import { toast, toastError } from '../../components/feedback.tsx';
import { price as fmtPrice } from '../../lib/format.ts';

export type PriceAlert = Settings['priceAlerts'][number];

const MAX = 100;
const parse = (s: string) => {
  const n = Number(s.trim().replace(/\./g, '').replace(',', '.'));
  return Number.isFinite(n) && n > 0 ? n : null;
};
/** Al tick de la bolsa: 2 decimales desde 10, 3 desde 1 y 4 por debajo. */
export const tickRound = (v: number) => { const d = v < 1 ? 4 : v < 10 ? 3 : 2; return Math.round(v * 10 ** d) / 10 ** d; };
const es = (v: number) => v.toLocaleString('es-ES', { maximumFractionDigits: 4 });

/** Los avisos de precio del usuario (en sus ajustes: los vigila el servidor y llegan por push con la app cerrada). */
export function usePriceAlerts() {
  const settings = useSettings();
  const update = useUpdateSettings();
  const alerts: PriceAlert[] = settings.data?.priceAlerts ?? [];
  const save = (next: PriceAlert[]) => update.mutateAsync({ priceAlerts: next });
  return {
    alerts,
    save,
    pending: update.isPending,
    add: async (a: Omit<PriceAlert, 'id' | 'createdAt'>) => {
      if (alerts.length >= MAX) {
        toast(`Como mucho ${MAX} avisos de precio. Borra alguno antes.`, { kind: 'error' });
        return false;
      }
      const id = `${Date.now().toString(36)}${Math.random().toString(36).slice(2, 6)}`;
      await save([...alerts, { ...a, id, createdAt: new Date().toISOString() }]);
      return true;
    },
    remove: async (id: string) => {
      const gone = alerts.find((a) => a.id === id);
      await save(alerts.filter((a) => a.id !== id));
      if (gone) toast('Aviso borrado', { action: { label: 'Deshacer', onClick: () => void save([...alerts]) } });
    },
  };
}

/** «sube de 17,00» / «baja de 8,00» */
export const alertText = (a: Pick<PriceAlert, 'op' | 'price'>, currency?: string | null) =>
  `${a.op === 'above' ? 'Sube de' : 'Baja de'} ${fmtPrice(a.price, currency ?? undefined)}`;

interface DialogProps {
  symbol: string;
  name: string;
  /** Precio de ahora: decide si el aviso es de subida o de bajada y da las cifras rápidas. */
  current: number | null;
  currency?: string | null;
  /** Precio propuesto (el del punto del gráfico donde se pulsó). */
  initial?: number | null;
  onClose: () => void;
}

/**
 * Crear un aviso de precio. Se escribe el precio o se elige una cifra rápida (bajada de un 5 o 10 %, subida de un
 * 5 o 10 %): si queda por encima del precio de ahora avisa al subir; si queda por debajo, al bajar.
 */
export function PriceAlertDialog({ symbol, name, current, currency, initial, onClose }: DialogProps) {
  const pa = usePriceAlerts();
  const [text, setText] = useState(initial ? es(tickRound(initial)) : '');
  const [note, setNote] = useState('');
  const value = parse(text);
  const op: PriceAlert['op'] = current != null && value != null && value > current ? 'above' : 'below';
  const diff = current != null && value != null ? value / current - 1 : null;
  const mine = pa.alerts.filter((a) => a.symbol === symbol);
  const quick = current == null ? [] : [-0.1, -0.05, 0.05, 0.1].map((p) => ({ p, v: tickRound(current * (1 + p)) }));

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (value == null) return;
    const ok = await pa
      .add({ symbol, name, op, price: Math.round(value * 10_000) / 10_000, note: note.trim() || null })
      .catch(toastError('No se pudo guardar el aviso.'));
    if (ok) {
      toast(`Te avisaremos si ${name} ${op === 'above' ? 'sube' : 'baja'} de ${fmtPrice(value, currency ?? undefined)}`);
      onClose();
    }
  };

  return (
    <Dialog
      title={`Aviso de precio · ${name}`}
      onClose={onClose}
      footer={
        <div className="settings__footer-actions">
          <button type="button" className="btn" onClick={onClose}>Cancelar</button>
          <button type="submit" form="price-alert-form" className="btn btn--primary" disabled={value == null || pa.pending}>
            Crear aviso
          </button>
        </div>
      }
    >
      <form id="price-alert-form" className="price-alert" onSubmit={submit}>
        {current != null && <p className="muted">Ahora cotiza a <strong className="num">{fmtPrice(current, currency ?? undefined)}</strong>.</p>}
        <div className="field">
          <label htmlFor="price-alert-price">Avisarme cuando el precio {value == null ? 'llegue a' : op === 'above' ? 'suba de' : 'baje de'}</label>
          <input id="price-alert-price" className="input num" inputMode="decimal" autoComplete="off" value={text} onChange={(e) => setText(e.target.value)} placeholder="Precio" autoFocus={!initial} />
          {diff != null && <span className="field__help">{diff >= 0 ? '+' : ''}{(diff * 100).toLocaleString('es-ES', { minimumFractionDigits: 1, maximumFractionDigits: 1 })} % desde ahora</span>}
        </div>
        {quick.length > 0 && (
          <div className="price-alert__quick" role="group" aria-label="Cifras rápidas">
            {quick.map(({ p, v }) => (
              <button key={p} type="button" className="btn btn--small" onClick={() => setText(es(v))}>
                {p > 0 ? '+' : '−'}{Math.abs(p * 100)} %
              </button>
            ))}
          </div>
        )}
        <div className="field">
          <label htmlFor="price-alert-note">Nota (opcional)</label>
          <input id="price-alert-note" className="input" maxLength={80} value={note} onChange={(e) => setNote(e.target.value)} placeholder="p. ej. vender la mitad" />
        </div>
        <p className="muted small">Llega como notificación aunque tengas la app cerrada (actívalas en Ajustes → Notificaciones). Avisa una vez al cruzar el precio.</p>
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

export function PriceAlertList({ alerts, currency, onRemove, showName }: { alerts: PriceAlert[]; currency?: string | null; onRemove: (id: string) => void; showName?: boolean }) {
  return (
    <ul className="price-alert__list">
      {alerts.map((a) => (
        <li key={a.id}>
          <span className={`delta ${a.op === 'above' ? 'up' : 'down'}`} aria-hidden="true">{a.op === 'above' ? '▲' : '▼'}</span>
          <div className="alert-list__text">
            <strong>{showName ? `${a.name || a.symbol}: ` : ''}{alertText(a, currency)}</strong>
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
      <button type="button" className="btn btn--small" onClick={() => setOpen(true)} title="Avisarme cuando el precio suba o baje de una cifra">
        <Icon name="bell" size={14} /> Aviso{n ? ` · ${n}` : ''}
      </button>
      {open && <PriceAlertDialog {...props} onClose={() => setOpen(false)} />}
    </>
  );
}
