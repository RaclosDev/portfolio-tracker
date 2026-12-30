import { numberProblem } from '../../lib/numberProblem.ts';
import { buyOrderFields, MAX_BUY_LEVELS, orderToSave, type ItemPatch, type WatchlistRow } from '@/shared';
import { useRef, useState, type FormEvent, type KeyboardEvent } from 'react';
import { isUnanswered } from '../../api/client.ts';
import { useSaveItem } from '../../api/hooks.ts';
import { formError, toast } from '../../components/feedback.tsx';
import { firstInvalidNumber, parseDecimal, parseMoney } from '../../lib/format.ts';
import { Attempts } from '../../lib/changes.ts';
import { useOrderPrice } from './orderPrice.ts';
import { sellDataOf, sellDraftOf, type SellDraft } from './sell.ts';

const str = (v: number | null | undefined) => (v == null ? '' : String(v).replace('.', ','));

export interface SheetDraft extends SellDraft {
  levels: string[];
  orderActive: boolean;
  orderPrice: string;
  orderUntil: string;
  brokerTarget: string;
  brokerName: string;
  invest: string;
  shares: string;
  notes: string;
}

/**
 * Borrador de la ficha en modo edición: los campos se editan donde se ven y al guardar solo se
 * envía lo que ha cambiado. Se crea al montar, así que la ficha se monta de nuevo al entrar a editar.
 */
export function useSheetDraft(row: WatchlistRow, onDone: () => void) {
  const { item } = row;
  const [d, setD] = useState<SheetDraft>(() => ({
    levels: Array.from({ length: MAX_BUY_LEVELS }, (_, i) => str(item.buyPrices[i])),
    orderActive: item.orderActive,
    orderPrice: str(item.orderPrice),
    orderUntil: item.orderUntil ?? '',
    ...sellDraftOf(item),
    brokerTarget: str(item.brokerTarget),
    brokerName: item.brokerName ?? '',
    invest: str(item.investAmount),
    shares: str(item.sharesOverride),
    notes: item.notes ?? '',
  }));
  const [initial] = useState(() => JSON.stringify(d));
  const [opened] = useState(item);
  const [attempts] = useState(() => new Attempts());
  const [error, setError] = useState<string | null>(null);
  /** Lo escrito que no es un número: la ficha marca ese campo. */
  const [invalid, setInvalid] = useState<string | null>(null);
  const save = useSaveItem();

  const set = <K extends keyof SheetDraft>(k: K, v: SheetDraft[K]) => setD((p) => ({ ...p, [k]: v }));
  const order = useOrderPrice('buy');
  const now = row.quote?.stale ? null : row.quote?.price ?? null;
  const setLevel = (i: number, v: string) => {
    const levels = d.levels.map((x, j) => (j === i ? v : x));
    setD({ ...d, levels, orderPrice: order.releveled(d.orderPrice, levels, now) });
  };
  const setOrderPrice = (orderPrice: string) => { order.typed(); setD((p) => ({ ...p, orderPrice })); };
  const setOrder = (on: boolean) => setD({ ...d, orderActive: on, orderPrice: order.toggled(on, d.orderPrice, d.levels, now) });
  const setSell = (patch: Partial<SellDraft>) => setD((p) => ({ ...p, ...patch }));

  /** El guardado en curso: salir de la ficha y pulsar ✕ a la vez no lo manda dos veces. */
  const saving = useRef<Promise<boolean> | null>(null);
  /** Guarda y cierra la edición. Falso si no se ha podido (el motivo queda en la ficha). */
  const submit = (e?: FormEvent): Promise<boolean> => {
    e?.preventDefault();
    saving.current ??= store().finally(() => { saving.current = null; });
    return saving.current;
  };
  const store = async (): Promise<boolean> => {
    setError(null);
    setInvalid(null);
    const bad = firstInvalidNumber([...d.levels, d.orderActive ? d.orderPrice : '', ...d.sellLevels, d.sellOrderActive ? d.sellOrderPrice : '', d.brokerTarget, d.shares])
      ?? (numberProblem(d.invest, { money: true }) ? d.invest : null);
    if (bad != null) {
      setInvalid(bad);
      setError(`«${bad}» no es un número válido.`);
      return false;
    }
    if (d.shares.trim() && numberProblem(d.shares, { integer: true })) {
      setInvalid(d.shares);
      setError(`Acciones: ${numberProblem(d.shares, { integer: true })!.toLowerCase()}.`);
      return false;
    }
    const buyPrices = d.levels.map((v) => parseDecimal(v)).filter((v): v is number => v != null && v > 0);
    const data: ItemPatch = {
      buyPrices,
      ...buyOrderFields(orderToSave(d.orderActive, parseDecimal(d.orderPrice), d.orderUntil, buyPrices)),
      ...sellDataOf(d),
      brokerTarget: parseDecimal(d.brokerTarget),
      brokerName: d.brokerTarget.trim() ? d.brokerName.trim() || null : null,
      investAmount: parseMoney(d.invest),
      sharesOverride: d.shares.trim() ? parseDecimal(d.shares) || null : null,
      notes: d.notes.trim() || null,
    };
    const patch = attempts.changes(opened, data);
    if (!Object.keys(patch).length) {
      onDone();
      return true;
    }
    try {
      await save.mutateAsync({ seen: opened, data: patch, sent: attempts.sent, base: attempts.base });
      toast(`${item.name ?? item.symbol}: cambios guardados.`);
      onDone();
      return true;
    } catch (err) {
      if (isUnanswered(err)) attempts.lost();
      setError(formError(err, 'No se pudo guardar.', true));
      return false;
    }
  };

  // Esc cancela y Ctrl/⌘+Intro guarda, también desde las notas.
  const keys = (e: KeyboardEvent) => {
    if (e.key === 'Escape') {
      e.stopPropagation();
      onDone();
    } else if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
      e.preventDefault();
      void submit();
    }
  };

  return { d, dirty: JSON.stringify(d) !== initial, set, setLevel, setOrder, setOrderPrice, setSell, submit, keys, error, invalid, pending: save.isPending };
}
