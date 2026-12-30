import { DEFAULT_SETTINGS, DEFAULT_STATUS_NAMES, localToday, sellMetrics, type Item } from '@/shared';
import { useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState, type FormEvent, type KeyboardEvent, type MouseEvent } from 'react';
import { api, isUnanswered } from '../../api/client.ts';
import { invalidateUserData } from '../../api/bootstrap.ts';
import { ifUnanswered, patchItem, useSettings } from '../../api/hooks.ts';
import { USER_DATA } from '../../api/userData.ts';
import { errorText, toast } from '../../components/feedback.tsx';
import { BackClose } from '../../components/backClose.ts';
import { askDiscard, useUnsaved } from '../../components/unsaved.ts';
import { Icon } from '../../components/Icon.tsx';
import { Attempts } from '../../lib/changes.ts';
import { useFrozen } from '../../lib/useFrozen.ts';
import { pct } from '../../lib/format.ts';
import { SellLevelsFields, SellLevelsView } from '../watchlist/SellLevels.tsx';
import { badSellNumber, sellDataOf, sellDraftOf, type SellDraft } from '../watchlist/sell.ts';
import { HELD_LIST } from './watchItem.ts';

interface Props {
  symbol: string;
  isin: string | null;
  name: string;
  /** Precio de hoy y tu precio medio, los dos en la divisa del valor. */
  price: number | null;
  /** El precio es el último guardado: no sirve para proponer el de una orden. */
  stale?: boolean;
  average: number | null;
  currency: string;
  /** El valor de Vigilar, si ya está en alguna lista. */
  item: Item | undefined;
}

const NO_SELL = { sellPrices: [], sellOrderActive: false, sellOrderPrice: null, sellOrderUntil: null };

/**
 * «Tus precios de venta» en la ficha de Cartera. Son los mismos que en Vigilar (un solo sitio donde guardarlos y los
 * mismos avisos); si el valor no estaba en ninguna lista, al guardar se añade a «En cartera».
 */
export function SellPlan({ symbol, isin, name, price, stale, average, currency, item }: Props) {
  const qc = useQueryClient();
  const settings = useSettings().data ?? DEFAULT_SETTINGS;
  const names = settings.statusNames ?? DEFAULT_STATUS_NAMES;
  const [draft, setDraft] = useState<SellDraft | null>(null);
  const [focus, setFocus] = useState('s0');
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const form = useRef<HTMLFormElement>(null);
  useFrozen(form, saving);
  const editing = draft != null;
  const [opened, setOpened] = useState('');
  /** El valor tal como estaba al abrir la edición: solo se guarda lo que se ha tocado. */
  const [openedItem, setOpenedItem] = useState(item);
  const [attempts, setAttempts] = useState(() => new Attempts());
  const dirty = editing && JSON.stringify(draft) !== opened;
  useUnsaved(dirty);

  useEffect(() => {
    if (!editing) return;
    const el = form.current?.querySelector<HTMLInputElement>(`[data-field="${focus}"]`);
    el?.focus();
    if (el && el.type !== 'checkbox') el.select();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [editing]);

  const open = (field: string) => {
    setError(null);
    setFocus(field);
    const start = sellDraftOf(item);
    setOpened(JSON.stringify(start));
    setOpenedItem(item);
    setAttempts(new Attempts());
    setDraft(start);
  };
  const close = () => setDraft(null);
  const tapRow = (e: MouseEvent) => {
    const row = (e.target as HTMLElement).closest<HTMLElement>('[data-edit]');
    if (row && window.getSelection()?.isCollapsed) open(row.dataset.edit!);
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!draft || saving) return;
    const bad = badSellNumber(draft);
    if (bad != null) return setError(`«${bad}» no es un número válido.`);
    const data = sellDataOf(draft);
    if (!item && !data.sellPrices.length && !data.sellOrderActive) return close();
    setSaving(true);
    setError(null);
    try {
      if (item) {
        const seen = openedItem ?? { ...item, ...NO_SELL };
        const patch = attempts.changes(seen, data);
        if (Object.keys(patch).length) await patchItem(seen, patch, { sent: attempts.sent, base: attempts.base });
      }
      else {
        const lists = await api.lists();
        const list = lists.find((l) => l.name.trim().toLowerCase() === HELD_LIST.toLowerCase()) ?? (await api.createList(HELD_LIST));
        attempts.sent(data);
        await api.createItem({ listId: list.id, symbol, isin, name, ...data });
      }
      // Con los datos nuevos ya puestos al cerrar: si no, por un momento se verían los de antes.
      await invalidateUserData(qc, USER_DATA.items);
      toast(item ? `${name}: precios de venta guardados.` : `${name}: precios de venta guardados. Lo tienes en la lista «${HELD_LIST}» de Vigilar.`);
      close();
    } catch (err) {
      if (isUnanswered(err)) attempts.lost();
      ifUnanswered(() => invalidateUserData(qc, USER_DATA.items))(err);
      setError(errorText(err, 'No se pudo guardar.'));
    } finally {
      setSaving(false);
    }
  };

  const keys = (e: KeyboardEvent) => {
    if (e.key !== 'Escape') return;
    e.stopPropagation();
    close();
  };

  const metrics = sellMetrics(item ?? NO_SELL, price, settings.bands, localToday());
  return (
    <form ref={form} className={`sell-plan sheet__section ${editing ? 'sheet--editing' : 'sheet--tappable'}`} aria-label="Tus precios de venta"
      onSubmit={submit} onKeyDown={editing ? keys : undefined} onClick={editing ? undefined : tapRow}>
      {dirty && <BackClose onBack={() => void askDiscard().then((ok) => { if (ok) close(); })} />}
      <h3>
        Tus precios de venta
        {editing ? (
          <span className="sheet__edit-actions">
            <button type="button" className="icon-btn sheet__edit" data-cancel onClick={close} aria-label="Cancelar" title="Cancelar (Esc)">×</button>
            <button type="submit" className="icon-btn sheet__edit sheet__save" disabled={saving} onClick={(e) => { if (e.detail > 1) e.preventDefault(); }} aria-label="Guardar" title="Guardar (Intro)">
              <Icon name="check" />
            </button>
          </span>
        ) : (
          <button type="button" className="icon-btn sheet__edit" onClick={() => open('s0')} aria-label="Editar los precios y la orden de venta" title="Editar">
            <Icon name="pencil" />
          </button>
        )}
      </h3>
      {error && <p className="error-box sheet__error" role="alert">{error}</p>}
      {draft ? (
        <SellLevelsFields draft={draft} onChange={(p) => setDraft((d) => d && { ...d, ...p })} now={price} stale={stale} currency={currency} bands={settings.bands} names={names} />
      ) : (
        <SellLevelsView
          item={item ?? NO_SELL}
          saved={item}
          metrics={metrics}
          now={price}
          currency={currency}
          names={names}
          tap={(f) => f}
          note={average ? (p) => `${pct(p / average - 1, 1)} sobre tu precio medio` : undefined}
        />
      )}
      {!item && <p className="sub sell-plan__where">Te avisamos cuando el precio llegue. Se guardan en Vigilar, en la lista «{HELD_LIST}».</p>}
    </form>
  );
}
