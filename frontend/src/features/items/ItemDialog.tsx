import { invalidateUserData } from '@/api/bootstrap.ts';
import { buyOrderFields, displayTicker, instrumentKind, isinInSymbol, isMuted, itemInputSchema, localToday, tickerFromSymbol, MAX_BUY_LEVELS, orderToSave, plannedShares, sellOrderFields, isBuyable, type ItemInput, type Settings, type WatchlistRow, type WatchlistView } from '@/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { ApiError, api, isUnanswered } from '../../api/client.ts';
import { keys, useDeleteItem, useSaveItem } from '../../api/hooks.ts';
import { CompanyLogo } from '../../components/CompanyLogo.tsx';
import { Dialog } from '../../components/Dialog.tsx';
import { formError, toast } from '../../components/feedback.tsx';
import { DateField } from '../../components/DateField.tsx';
import { Icon } from '../../components/Icon.tsx';
import { decimals, MINOR_CURRENCY, money, num, parseDecimal, parseMoney, pct, price, shortDate } from '../../lib/format.ts';
import { usePrivate } from '../../lib/privacy.ts';
import { useRecentSymbols } from '../../lib/recentSymbols.ts';
import { scrollBehavior } from '../../lib/motion.ts';
import { useOrderPrice } from '../watchlist/orderPrice.ts';
import { Attempts } from '../../lib/changes.ts';
import { numberProblem } from '../../lib/numberProblem.ts';
import { understood } from '../../lib/typedNumber.ts';
import { QuickPrices } from '../alerts/QuickPrices.tsx';
import { SymbolPicker } from './SymbolPicker.tsx';

interface Props {
  listId: number;
  row: WatchlistRow | null; // null = nuevo
  settings: Settings;
  fx: Record<string, number>;
  onClose: () => void;
  /** Valor nuevo guardado: su id, para llevar a su fila. */
  onAdded?: (id: number) => void;
  /** Alta desde el buscador de la cabecera: el valor ya viene elegido. */
  prefill?: { symbol: string; name?: string | null; isin?: string | null };
}

const str = (v: number | null | undefined) => (v == null ? '' : String(v).replace('.', ','));

const joinHelp = (...parts: string[]) => parts.filter(Boolean).join(' · ') || ' ';

const QUICK_STEPS = [-0.05, -0.1, -0.15];

export function ItemDialog({ listId, row, settings, fx, onClose, onAdded, prefill }: Props) {
  const item = row?.item;
  const [symbol, setSymbol] = useState(item?.symbol ?? prefill?.symbol ?? '');
  /** Lo escrito en el buscador: no es el valor hasta que se elige un resultado (o se comprueba que cotiza). */
  const [query, setQuery] = useState('');
  const [ticker, setTicker] = useState(item ? displayTicker(item) : '');
  const [isin, setIsin] = useState(item?.isin ?? prefill?.isin ?? '');
  const [name, setName] = useState(item?.name ?? prefill?.name ?? '');
  const [levels, setLevels] = useState<string[]>(
    Array.from({ length: MAX_BUY_LEVELS }, (_, i) => str(item?.buyPrices[i])),
  );
  const [brokerTarget, setBrokerTarget] = useState(str(item?.brokerTarget));
  const [brokerName, setBrokerName] = useState(item?.brokerName ?? 'Renta 4');
  const [invest, setInvest] = useState(str(item?.investAmount));
  const [shares, setShares] = useState(str(item?.sharesOverride));
  const [orderActive, setOrderActive] = useState(item?.orderActive ?? false);
  const [orderPrice, setOrderPrice] = useState(str(item?.orderPrice));
  const [orderUntil, setOrderUntil] = useState(item?.orderUntil ?? '');
  const [sellLevels, setSellLevels] = useState<string[]>(
    Array.from({ length: MAX_BUY_LEVELS }, (_, i) => str(item?.sellPrices?.[i])),
  );
  const [sellOrderActive, setSellOrderActive] = useState(item?.sellOrderActive ?? false);
  const [sellOrderPrice, setSellOrderPrice] = useState(str(item?.sellOrderPrice));
  const [sellOrderUntil, setSellOrderUntil] = useState(item?.sellOrderUntil ?? '');
  const [notes, setNotes] = useState(item?.notes ?? '');
  /** '' = avisos activados · 'always' · o una fecha AAAA-MM-DD hasta la que se silencian */
  const [muted, setMuted] = useState<string>(item?.mutedUntil ?? '');
  /** Con la fecha ya pasada se ve como activados, pero no se toca: al guardar no cambia. */
  const silenced = isMuted(muted, localToday());
  const [error, setError] = useState<string | null>(null);
  const errorRef = useRef<HTMLParagraphElement>(null);
  useEffect(() => { if (error) errorRef.current?.scrollIntoView({ block: 'nearest', behavior: scrollBehavior() }); }, [error]);
  /** Error de un campo: se dice a su lado y el foco va a él. */
  const hidden = usePrivate();
  const [fieldError, setFieldError] = useState<{ id: string; message: string } | null>(null);
  useEffect(() => {
    const el = fieldError && document.getElementById(fieldError.id);
    if (!el) return;
    const details = el.closest('details');
    if (details) details.open = true;
    el.focus();
  }, [fieldError]);
  /** Con el valor ya elegido: vuelve a enseñar el buscador para poner otro. */
  const [changing, setChanging] = useState(false);
  const [checking, setChecking] = useState(false);
  const searching = !symbol || changing;
  /** Cuántos precios se ven: los puestos, o uno; el «+» saca el siguiente. */
  const filled = (list: string[]) => Math.max(1, list.reduce((n, v, i) => (v.trim() ? i + 1 : n), 0));
  const [shownLevels, setShownLevels] = useState({ lvl: filled(levels), sell: filled(sellLevels) });
  /** Los precios puestos con «-5 %», «-10 %»…: qué botón y qué escribió. */
  const [quickPut, setQuickPut] = useState<{ step: number; text: string }[]>([]);
  const focusNext = useRef<string | null>(null);
  useEffect(() => {
    if (!focusNext.current) return;
    document.getElementById(focusNext.current)?.focus();
    focusNext.current = null;
  });
  // Hay cambios sin guardar si el formulario difiere de como se abrió (para no perderlos al cerrar sin querer).
  const formState = JSON.stringify([query, symbol, ticker, isin, name, levels, brokerTarget, brokerName, invest, shares, orderActive, orderPrice, orderUntil, sellLevels, sellOrderActive, sellOrderPrice, sellOrderUntil, notes, muted]);
  const [initialForm] = useState(formState);
  const [opened] = useState(item);
  const [attempts] = useState(() => new Attempts());
  // Una búsqueda a medias no es nada que perder.
  const dirty = !!symbol && formState !== initialForm;

  const recent = useRecentSymbols();
  const qc = useQueryClient();
  const save = useSaveItem();
  const del = useDeleteItem();

  const quoteQ = useQuery({
    queryKey: ['quote', symbol],
    queryFn: () => api.quote(symbol),
    enabled: symbol.length > 0,
    retry: false,
    staleTime: 60_000,
  });
  const quote = quoteQ.data;
  const current = quote?.price ?? null;
  /** El precio de ahora, si no es uno guardado: con él se proponen los de compra y el de la orden. */
  const live = quote?.stale ? null : current;
  const buyOrder = useOrderPrice('buy');
  const sellOrder = useOrderPrice('sell');
  const putLevels = (next: string[]) => { setLevels(next); setOrderPrice(buyOrder.releveled(orderPrice, next, live)); };
  const putSellLevels = (next: string[]) => { setSellLevels(next); setSellOrderPrice(sellOrder.releveled(sellOrderPrice, next, live)); };
  const currency = quote?.currency ?? null;
  // Si la divisa no está aún en la lista (p. ej. el primer valor en libras), se pide su tipo de cambio.
  const needsFx = !!currency && currency !== settings.baseCurrency && fx[currency] == null;
  const fxQ = useQuery({
    queryKey: ['fx', settings.baseCurrency, currency],
    queryFn: () => api.fx([currency!], undefined, settings.baseCurrency),
    enabled: needsFx,
    staleTime: 5 * 60_000,
  });
  const fxRate = !currency
    ? undefined
    : currency === settings.baseCurrency
      ? 1
      : (fx[currency] ?? fxQ.data?.[currency]);

  // Vista previa del cálculo de acciones, igual que en la tabla.
  const investN = parseMoney(invest) ?? settings.defaultInvest;
  const orderLive = orderActive && (!orderUntil || orderUntil >= localToday());
  const entry = (orderLive ? parseDecimal(orderPrice) : null) ?? parseDecimal(levels[0] ?? '');
  const sharesCalc = entry && fxRate && isBuyable(quote?.quoteType) ? (investN * fxRate) / entry : null;
  const planned = sharesCalc != null ? plannedShares(sharesCalc, quote?.quoteType) : null;
  const autoShares = planned == null || Number.isInteger(planned) ? num(sharesCalc, 2) : num(planned, decimals(planned));

  /** Fija el valor elegido y lleva al primer precio. */
  const choose = (r: { symbol: string; name?: string | null; isin?: string | null }) => {
    const rows = qc.getQueryData<WatchlistView>(keys.watchlist(listId))?.rows;
    if (rows?.some((x) => x.item.symbol === r.symbol && x.item.id !== item?.id)) {
      return setFieldError({ id: 'symbol', message: `${r.name ?? r.symbol} ya está en esta lista.` });
    }
    // Los precios rápidos salen del precio del valor de antes: con otro no valen. Los escritos a mano se respetan.
    if (r.symbol !== symbol) {
      const kept = levels.filter((v) => !quickPut.some((q) => q.text === v));
      if (kept.length < levels.length) {
        const next = levels.map((_, i) => kept[i] ?? '');
        setLevels(next);
        setShownLevels((x) => ({ ...x, lvl: filled(next) }));
      }
      setQuickPut([]);
      // El precio propuesto para la orden también era del valor de antes.
      setOrderPrice(buyOrder.toggled(false, orderPrice, levels, null));
      setSellOrderPrice(sellOrder.toggled(false, sellOrderPrice, sellLevels, null));
    }
    setSymbol(r.symbol);
    setTicker(tickerFromSymbol(r.symbol));
    setIsin(r.isin ?? isinInSymbol(r.symbol) ?? '');
    setName(r.name ?? '');
    setQuery('');
    setChanging(false);
    setFieldError(null);
    focusNext.current = 'lvl0';
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    setError(null);
    setFieldError(null);
    // Escrito sin elegir resultado: solo vale si es un ticker que cotiza. Se fija y se ve qué valor es antes de guardar.
    const typed = query.trim().toUpperCase();
    if (searching && (typed || !symbol)) {
      const refuse = (message: string) => setFieldError({ id: 'symbol', message });
      if (!typed) return refuse('Busca y elige el valor.');
      setChecking(true);
      try {
        const q = await qc.fetchQuery({ queryKey: ['quote', typed], queryFn: () => api.quote(typed), retry: false, staleTime: 60_000 });
        if (q?.price == null) return refuse('Elige un valor de la lista.');
        return choose({ symbol: typed, name: q.name, isin: q.isin });
      } catch (err) {
        return refuse(err instanceof ApiError && err.status >= 400 && err.status < 500 ? 'Elige un valor de la lista.' : 'No se pudo comprobar. Vuelve a intentarlo.');
      } finally {
        setChecking(false);
      }
    }
    // Un número mal escrito no se trata como «vacío»: borraría el dato que ya había.
    const numbers: [string, string][] = [
      ...levels.map((v, i): [string, string] => [`lvl${i}`, v]), ...sellLevels.map((v, i): [string, string] => [`sell${i}`, v]),
      ...(orderActive ? [['op', orderPrice] as [string, string]] : []), ...(sellOrderActive ? [['sop', sellOrderPrice] as [string, string]] : []),
      ['bt', brokerTarget], ['inv', invest], ['sh', shares],
    ];
    for (const [id, v] of numbers) {
      const message = numberProblem(v, { integer: id === 'sh', money: id === 'inv' });
      if (message) return setFieldError({ id, message });
    }
    const buyPrices = levels.map((v) => parseDecimal(v)).filter((v): v is number => v != null && v > 0);
    const sellPrices = sellLevels.map((v) => parseDecimal(v)).filter((v): v is number => v != null && v > 0);
    const data: ItemInput = {
      listId,
      symbol: symbol.trim(),
      ticker: ticker.trim() || tickerFromSymbol(symbol),
      isin: isin.trim() || quote?.isin || isinInSymbol(symbol) || null,
      name: name.trim() || null,
      buyPrices,
      brokerTarget: parseDecimal(brokerTarget),
      brokerName: brokerTarget.trim() ? brokerName.trim() || null : null,
      investAmount: parseMoney(invest),
      sharesOverride: parseDecimal(shares),
      ...buyOrderFields(orderToSave(orderActive, parseDecimal(orderPrice), orderUntil, buyPrices)),
      sellPrices,
      ...sellOrderFields(orderToSave(sellOrderActive, parseDecimal(sellOrderPrice), sellOrderUntil, sellPrices)),
      notes: notes.trim() || null,
      mutedUntil: (muted || null) as ItemInput['mutedUntil'],
    };
    // Al editar se envían solo los campos cambiados: si otra persona tocó el valor mientras esta ventana
    // estaba abierta (p. ej. quitó la orden), sus cambios no se pisan con los datos viejos de aquí.
    const payload = item
      ? attempts.changes(opened ?? item, data)
      : data;
    if (item && !Object.keys(payload).length) return onClose();
    try {
      const saved = await save.mutateAsync({ seen: opened, data: payload, sent: attempts.sent, base: attempts.base });
      onClose();
      if (!item && saved?.id) {
        toast(`${name || symbol} añadido.`);
        onAdded?.(saved.id);
      }
    } catch (err) {
      if (isUnanswered(err)) attempts.lost();
      setError(formError(err, 'No se pudo guardar.', true));
    }
  };

  // Se quita al momento y el aviso ofrece «Deshacer» (vuelve a crearlo con los mismos datos), en vez de preguntar antes.
  const remove = async () => {
    if (!item) return;
    try {
      await del.mutateAsync(item.id);
    } catch (err) {
      return setError(formError(err, 'No se pudo quitar.'));
    }
    onClose();
    const label = item.name ?? item.symbol;
    toast(`${label} quitado de la lista.`, {
      action: {
        label: 'Deshacer',
        group: { key: 'item', text: (n) => `${n} valores quitados de la lista.` },
        onClick: async () => {
          await api.createItem(itemInputSchema.parse(item)).catch((e: unknown) => {
            // Ya está: se había recuperado y solo se perdió la respuesta.
            if (!(e instanceof ApiError && e.status === 409)) throw e;
          });
          await invalidateUserData(qc);
          toast(`${label} recuperado.`);
        },
      },
    });
  };

  const invalid = (id: string) => (fieldError?.id === id ? { 'aria-invalid': true, 'aria-describedby': `${id}-error` } as const : {});
  /** La línea bajo un campo: su error o, si no, la ayuda (en el mismo sitio, para que nada se mueva). */
  const help = (id: string, text: ReactNode) =>
    fieldError?.id === id ? <span id={`${id}-error`} className="field__error" role="alert">{fieldError.message}</span> : <span className="field__help">{text}</span>;

  // Al añadir un valor, los precios de compra en un toque: cada uno va al primer hueco, y el ya puesto se apaga.
  const quickFrom = live;
  const full = levels.every((v) => v.trim());
  const quickUsed = (step: number) => full || quickPut.some((q) => q.step === step && levels.includes(q.text));
  const showQuick = !item && !(quoteQ.isFetched && quickFrom == null) && !(full && !quickPut.some((q) => levels.includes(q.text)));
  const pickQuick = (text: string, byKeyboard: boolean, step: number) => {
    const at = levels.findIndex((v) => !v.trim());
    const put = [...quickPut.filter((q) => q.step !== step), { step, text }];
    setQuickPut(put);
    const next = levels.map((v, i) => (i === at ? text : v));
    // Si todos son de los botones, del más cercano al más lejano, se pulsen en el orden que se pulsen. Lo escrito a mano no se mueve.
    const typed = next.some((v) => v.trim() && !put.some((q) => q.text === v));
    if (!typed) next.sort((a, b) => (parseDecimal(b) ?? 0) - (parseDecimal(a) ?? 0));
    putLevels(next);
    setShownLevels((x) => ({ ...x, lvl: Math.max(x.lvl, at + 1) }));
    if (byKeyboard) focusNext.current = `lvl${next.indexOf(text)}`;
  };

  const priceRows = (id: 'lvl' | 'sell', label: string, list: string[], set: (next: string[]) => void) => (
    <div className="item-prices">
      {list.slice(0, shownLevels[id]).map((v, i) => {
        const n = parseDecimal(v);
        const next = i + 1;
        return (
          <div className="item-price" key={i}>
            <label htmlFor={`${id}${i}`}>{label} {i + 1}</label>
            <input
              id={`${id}${i}`}
              className="num"
              inputMode="decimal"
              autoComplete="off"
              data-autofocus={(id === 'lvl' && i === 0 && !item) || undefined}
              value={v}
              onChange={(e) => set(list.map((x, j) => (j === i ? e.target.value : x)))}
              {...invalid(`${id}${i}`)}
            />
            {help(`${id}${i}`, <>{understood(v, n)} {n && current ? pct((n - current) / current) : ''}</>)}
            {next === shownLevels[id] && next < MAX_BUY_LEVELS && (
              <button type="button" className="icon-btn" aria-label={`Añadir ${label} ${next + 1}`} title={`Añadir ${label} ${next + 1}`}
                onClick={() => { setShownLevels((x) => ({ ...x, [id]: next + 1 })); focusNext.current = `${id}${next}`; }}>
                <Icon name="plus" size={18} />
              </button>
            )}
          </div>
        );
      })}
      {id === 'lvl' && showQuick && <QuickPrices current={quickFrom} steps={QUICK_STEPS} used={quickUsed} onPick={pickQuick} />}
    </div>
  );

  // Lo que ya estaba puesto al abrir se ve siempre; lo vacío va plegado en «Más».
  const sections: { key: string; filled: boolean; content: ReactNode }[] = [
    { key: 'order', filled: !!item?.orderActive, content: (
      <fieldset className={`form__section${orderActive ? ' form__section--order' : ''}`}>
        <legend className="sr-only">Orden de compra</legend>
        <label className="check">
          <input type="checkbox" checked={orderActive} onChange={(e) => { setOrderActive(e.target.checked); setOrderPrice(buyOrder.toggled(e.target.checked, orderPrice, levels, live)); }} />
          Orden de compra puesta
        </label>
        {orderActive && (
          <div className="grid-3">
            <div className="field">
              <label htmlFor="op">Precio límite</label>
              <input id="op" {...invalid('op')} inputMode="decimal" value={orderPrice} placeholder={levels[0]} onChange={(e) => { buyOrder.typed(); setOrderPrice(e.target.value); }} />
              {help('op', understood(orderPrice, parseDecimal(orderPrice)))}
            </div>
            <div className="field">
              <label htmlFor="ou">Válida hasta</label>
              <DateField id="ou" clearable value={orderUntil} onChange={setOrderUntil} />
            </div>
          </div>
        )}
      </fieldset>
    ) },
    { key: 'sellOrder', filled: !!item?.sellOrderActive, content: (
      <fieldset className={`form__section${sellOrderActive ? ' form__section--order' : ''}`}>
        <legend className="sr-only">Orden de venta</legend>
        <label className="check">
          <input type="checkbox" checked={sellOrderActive} onChange={(e) => { setSellOrderActive(e.target.checked); setSellOrderPrice(sellOrder.toggled(e.target.checked, sellOrderPrice, sellLevels, live)); }} />
          Orden de venta puesta
        </label>
        {sellOrderActive && (
          <div className="grid-3">
            <div className="field">
              <label htmlFor="sop">Precio límite</label>
              <input id="sop" {...invalid('sop')} inputMode="decimal" value={sellOrderPrice} placeholder={sellLevels[0]} onChange={(e) => { sellOrder.typed(); setSellOrderPrice(e.target.value); }} />
              {help('sop', understood(sellOrderPrice, parseDecimal(sellOrderPrice)))}
            </div>
            <div className="field">
              <label htmlFor="sou">Válida hasta</label>
              <DateField id="sou" clearable value={sellOrderUntil} onChange={setSellOrderUntil} />
            </div>
          </div>
        )}
      </fieldset>
    ) },
    { key: 'broker', filled: item?.brokerTarget != null, content: (
      <fieldset className="form__section">
        <legend>Objetivo del bróker</legend>
        <div className="grid-3">
          <div className="field">
            <label htmlFor="bt">Precio objetivo</label>
            <input id="bt" {...invalid('bt')} inputMode="decimal" value={brokerTarget} onChange={(e) => setBrokerTarget(e.target.value)} />
            {help('bt', joinHelp(understood(brokerTarget, parseDecimal(brokerTarget)), parseDecimal(brokerTarget) && current ? `${pct((parseDecimal(brokerTarget)! - current) / current)} potencial` : ''))}
          </div>
          <div className="field">
            <label htmlFor="bn">Bróker</label>
            <input id="bn" maxLength={40} value={brokerName} onChange={(e) => setBrokerName(e.target.value)} />
          </div>
          {/* El consenso no se edita: se queda como referencia junto al objetivo. */}
          {row?.targets?.mean != null && (
            <div className="field field--readonly">
              <span className="label">Consenso · {row.targets.analysts ?? '?'} analistas</span>
              <span className="field__value">{price(Math.round(row.targets.mean * 100) / 100, row.quote?.currency)}</span>
            </div>
          )}
        </div>
      </fieldset>
    ) },
    { key: 'invest', filled: item?.investAmount != null || item?.sharesOverride != null, content: (
      <fieldset className="form__section">
        <legend>Compra prevista</legend>
        <div className="grid-3">
          <div className="field">
            <label htmlFor="inv">Importe ({settings.baseCurrency})</label>
            <input id="inv" {...invalid('inv')} inputMode="decimal" value={invest} data-private={hidden || undefined} placeholder={hidden ? '' : num(settings.defaultInvest)} onChange={(e) => setInvest(e.target.value)} />
            {help('inv', hidden ? '' : understood(invest, parseMoney(invest)))}
          </div>
          <div className="field">
            <label htmlFor="sh">{instrumentKind({ ticker: ticker || symbol, symbol, name }, quote?.quoteType) === 'FUND' ? 'Participaciones' : 'Acciones'}</label>
            <input
              id="sh"
              {...invalid('sh')}
              inputMode="numeric"
              value={shares}
              data-private={hidden || undefined}
              placeholder={planned != null && !hidden ? num(planned, decimals(planned)) : ''}
              onChange={(e) => setShares(e.target.value)}
            />
            {help('sh', hidden && sharesCalc != null ? 'Automático' : sharesCalc != null ? (shares.trim() ? `Automático: ${autoShares}` : `Automático (${autoShares})`) : ' ')}
          </div>
          <div className="field field--readonly">
            <span className="label">Total</span>
            <span className="field__value">
              {entry && fxRate && !numberProblem(shares) && !numberProblem(invest, { money: true })
                ? money(((parseDecimal(shares) ?? (planned ?? 0)) * entry) / fxRate, settings.baseCurrency)
                : '–'}
            </span>
          </div>
        </div>
      </fieldset>
    ) },
    { key: 'notes', filled: !!item?.notes, content: (
      <div className="field field--wide">
        <label htmlFor="notes">Notas</label>
        <textarea id="notes" rows={3} maxLength={2000} value={notes} onChange={(e) => setNotes(e.target.value)} />
      </div>
    ) },
    { key: 'muted', filled: isMuted(item?.mutedUntil, localToday()), content: (
      <div className="field field--wide">
        <label htmlFor="muted">Avisos</label>
        <select
          id="muted"
          className="select"
          value={!silenced ? '' : muted === 'always' ? muted : 'fecha'}
          onChange={(e) => {
            const v = e.target.value;
            if (v === '' || v === 'always') return setMuted(v);
            if (v === 'fecha') return;
            const d = new Date();
            d.setDate(d.getDate() + Number(v) - 1);
            setMuted(localToday(d));
          }}
        >
          <option value="">Activados</option>
          <option value="1">Silenciar hoy</option>
          <option value="7">Silenciar una semana</option>
          <option value="30">Silenciar un mes</option>
          <option value="always">Silenciar hasta que los vuelva a activar</option>
          {silenced && muted !== 'always' && <option value="fecha">Silenciados hasta el {shortDate(muted)}</option>}
        </select>
      </div>
    ) },
    { key: 'id', filled: false, content: (
      <div className="grid-3">
        <div className="field">
          <label htmlFor="item-ticker">Ticker</label>
          <input id="item-ticker" maxLength={32} value={ticker} onChange={(e) => setTicker(e.target.value.toUpperCase())} placeholder={tickerFromSymbol(symbol)} />
        </div>
        <div className="field">
          <label htmlFor="item-isin">ISIN</label>
          <input id="item-isin" value={isin} onChange={(e) => setIsin(e.target.value.toUpperCase())} placeholder={quote?.isin ?? isinInSymbol(symbol) ?? 'Automático'} maxLength={12} />
        </div>
        <div className="field">
          <label htmlFor="name">Nombre</label>
          <input id="name" maxLength={120} value={name} onChange={(e) => setName(e.target.value)} placeholder={quote?.name ?? 'El del mercado'} />
        </div>
      </div>
    ) },
  ];
  const render = (want: boolean) => sections.filter((x) => x.filled === want).map((x) => <div key={x.key}>{x.content}</div>);

  return (
    <Dialog
      title={item ? `Editar ${item.name ?? item.symbol}` : 'Añadir valor'}
      onClose={onClose}
      dirty={dirty}
      busy={save.isPending || del.isPending}
      wide
      footer={
        <>
          {item && (
            <button type="button" className="btn btn--danger-ghost" onClick={remove} disabled={del.isPending}>
              Quitar de la lista
            </button>
          )}
          <span className="spacer" />
          <button type="button" className="btn" data-cancel onClick={onClose}>
            Cancelar
          </button>
          <button type="submit" form="item-form" className="btn btn--primary" disabled={save.isPending || del.isPending || checking}>
            {save.isPending ? 'Guardando…' : 'Guardar'}
          </button>
        </>
      }
    >
      <form id="item-form" className="form item-form" onSubmit={submit} onInput={() => fieldError && setFieldError(null)} noValidate>
        {searching ? (
          <div className={`field item-search${symbol ? '' : ' item-search--only'}`}>
            <label htmlFor="symbol">Nombre, ticker, ISIN o WKN</label>
            <div className="item-search__row">
              <SymbolPicker value={query} autoFocus placeholder="" recent={recent} errorId={fieldError?.id === 'symbol' ? 'symbol-error' : undefined}
                onChange={setQuery} onPick={choose} />
              {symbol && (
                <button type="button" className="icon-btn" aria-label="Dejar el valor que había" title="Dejar el valor que había" onClick={() => { setChanging(false); setQuery(''); setFieldError(null); }}>
                  <Icon name="close" size={18} />
                </button>
              )}
            </div>
            {help('symbol', checking ? 'Comprobando…' : '')}
          </div>
        ) : (
          <div className="item-id">
            <CompanyLogo isin={isin || quote?.isin} symbol={symbol} name={name || symbol} size={36} />
            <div className="item-id__text">
              <strong>{name.trim() || quote?.name || symbol}</strong>
              <span className="muted">
                {[ticker || tickerFromSymbol(symbol), quote?.exchange, quote?.price != null ? price(quote.price, quote.currency) : quoteQ.isFetching ? 'Comprobando…' : 'Sin cotización']
                  .filter(Boolean)
                  .join(' · ')}
              </span>
            </div>
            <button type="button" className="btn btn--small" onClick={() => { setChanging(true); focusNext.current = 'symbol'; }}>Cambiar</button>
          </div>
        )}

        {symbol && (
          <>
            <fieldset className="form__section">
              <legend className="sr-only">Precios{currency ? ` (${currency})` : ''}</legend>
              <div className="item-levels">
                {priceRows('lvl', 'Compra', levels, putLevels)}
                {priceRows('sell', 'Venta', sellLevels, putSellLevels)}
              </div>
              {currency && MINOR_CURRENCY[currency] && <p className="field__help">{MINOR_CURRENCY[currency]}</p>}
            </fieldset>
            {render(true)}
            <details className="op-more">
              <summary>Más datos</summary>
              {render(false)}
            </details>
          </>
        )}

        {error && (
          <p className="error-box" role="alert" ref={errorRef}>
            {error}
          </p>
        )}
      </form>
    </Dialog>
  );
}
