import { invalidateUserData } from '@/api/bootstrap.ts';
import { LOCALE } from '../../lib/locale.ts';
import { USER_DATA } from '@/api/userData.ts';
import { HIDDEN, isPrivate, usePrivate } from '../../lib/privacy.ts';
import {
  instrumentKind,
  isinInSymbol,
  KNOWN_BROKERS,
  localToday,
  sharesAt,
  OPERATION_LABELS,
  OPERATION_TYPES,
  operationInputSchema,
  type CarteraView,
  type HoldingRow,
  type Instrument,
  type Operation,
  type OperationInput,
  type OperationType,
  type Quote,
  type SymbolSearchResult,
} from '@/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useCallback, useEffect, useRef, useState, type FormEvent } from 'react';
import { api, ApiError, isUnanswered, isUnconfirmed } from '../../api/client.ts';
import { keys, useOperationMutations } from '../../api/hooks.ts';
import { CompanyLogo } from '../../components/CompanyLogo.tsx';
import { Dialog } from '../../components/Dialog.tsx';
import { formError, toast } from '../../components/feedback.tsx';
import { askDiscard } from '../../components/unsaved.ts';
import { DateField } from '../../components/DateField.tsx';
import { Attempts } from '../../lib/changes.ts';
import { shortCompany } from '../../lib/companyName.ts';
import { MINOR_CURRENCY, money, parseDecimal, parseMoney, price } from '../../lib/format.ts';
import { numberProblem } from '../../lib/numberProblem.ts';
import { splitRatio, tidy, understood } from '../../lib/typedNumber.ts';
import { QuoteSymbolField } from './QuoteSymbolField.tsx';
import { AverageAfter } from './AverageAfter.tsx';
import { fixedCurrency, inOther, operationCurrency } from './operationCurrency.ts';
import { otherHalf, sameOperation } from './transferPair.ts';
import { keepInCash } from './cashUndo.ts';
import { currentIds, laterThatDay, recovered } from './putBack.ts';
import { draftInstrument, freeTicker, proposeTicker } from './proposeTicker.ts';
import { tradeTotal } from './tradeTotal.ts';
import { scrollBehavior } from '../../lib/motion.ts';
import { currencyCode } from './currencyCode.ts';
import { knownBroker } from './knownBroker.ts';
import { feesInEuros, shownFields, shownOnly } from './shownOnly.ts';
import { checkOperation, type OperationField, type OperationProblem } from './operationCheck.ts';

/** Campo del formulario de cada dato que puede rechazar el servidor. */
const ISSUE_FIELDS: Record<string, OperationField[]> = {
  date: ['op-date'], currency: ['op-currency'], shares: ['op-shares'], price: ['op-price'], fees: ['op-fees', 'op-fees2'], fxRate: ['op-fx'], amountEur: ['op-amount', 'op-gross'], splitRatio: ['op-ratio'], dayOrder: ['op-dayorder'], transferRef: ['op-transfer-ref'],
  withholdingEs: ['op-wh-es', 'op-wh-sale'], withholdingForeign: ['op-wh-f'],
};
/** El que está a la vista: el mismo dato va en un campo o en otro según el tipo de operación. */
const issueField = (path: string) => ISSUE_FIELDS[path]?.find((id) => document.getElementById(id));

/** Datos con los que abrir el alta (p. ej. «Lo he comprado» desde la lista de vigilancia). */
export interface OperationDraft {
  type?: OperationType;
  ticker?: string;
  symbol?: string;
  isin?: string | null;
  name?: string | null;
  currency?: string;
  shares?: number;
  price?: number;
  /** Divisa de `price` y `fees`: si el valor está guardado en otra, no se proponen. */
  priceCurrency?: string;
  /** Comisión, en la divisa del valor. */
  fees?: number;
  /** `price` es la cotización del momento (no un precio decidido): solo vale para una operación de hoy. */
  priceIsLive?: boolean;
  /** Vacía: la pone quien apunta, y el foco va a ella (un dividendo por apuntar solo trae su fecha ex). */
  date?: string;
  /** Importe bruto de un cobro, en euros. Puede llegar con el formulario ya abierto. */
  gross?: number;
  /** Copia de otra operación: el foco va a la cantidad, ya marcada para escribir la de esta vez. */
  repeat?: boolean;
  /** Proporción de un split, como se escribe («1:10»). */
  ratio?: string;
  broker?: string | null;
  /** Aviso arriba del formulario (p. ej. de qué orden viene). */
  note?: string;
  /** Al guardar la operación nueva (p. ej. para cerrar la orden de la que viene). */
  onSaved?: (op: OperationInput) => void;
}

interface Props {
  operation: Operation | null;
  draft?: OperationDraft;
  instruments: Instrument[];
  brokers: string[];
  /** Posiciones abiertas: atajos para elegir el valor y «vender todas». */
  holdings?: Holding[];
  onClose: () => void;
  /** Abre una nueva con el mismo valor, tipo, cantidad y bróker que la que se está viendo. */
  onRepeat?: (draft: OperationDraft) => void;
  /** Operación nueva guardada, si el borrador no trae ya su propio `onSaved`. */
  onCreated?: (op: OperationInput, symbol: string | null, currency: string, quoteCurrency: string | null) => void;
  /** Se ha deshecho el alta: lo que se propuso al guardarla ya no vale. */
  onUndone?: (op: OperationInput) => void;
}

export interface Holding {
  ticker: string;
  members: string[];
  name: string;
  shares: number;
  price: number | null;
  currency: string;
  /** El bróker donde tienes más: se propone al vender o apuntar un cobro. */
  broker?: string | null;
  /** Para decir cómo quedaría el precio medio al comprar más. */
  ledger: HoldingRow['ledger'];
  fxRate: number | null;
}

const MAIN_TYPES: OperationType[] = ['buy', 'sell', 'dividend'];

/** Bajo un campo de cifra: cómo se ha entendido lo escrito («1.500» → «= 1,5»), solo si no se lee igual. */
function Seen({ raw, read = parseDecimal, own }: { raw: string; read?: (raw: string) => number | null; /** El campo va tapado en modo privado: esto también. */ own?: boolean }) {
  const text = own && isPrivate() ? '' : understood(raw, read(raw));
  return text ? <span className="field__help field__seen num" aria-live="polite">{text}</span> : null;
}
// En modo privado tampoco se ve cuántas acciones tienes.
/** La divisa junto al nombre del campo. El penique (GBp) se queda con su código: no es lo mismo que «£». */
const sign = (c: string) => ({ EUR: '€', USD: '$', GBP: '£' } as Record<string, string>)[c] ?? c;
const fmtShares = (v: number) => (isPrivate() ? HIDDEN : v.toLocaleString(LOCALE, { maximumFractionDigits: 8 }));

const str = (v: number | null | undefined) => (v == null ? '' : String(v).replace('.', ','));
/** Un precio propuesto, con los céntimos completos: 176,90 y no 176,9. */
const priceStr = (v: number | null | undefined) => (v == null ? '' : (Number.isInteger(v * 10) ? v.toFixed(2) : String(v)).replace('.', ','));
const round2 = (n: number) => Math.round(n * 100) / 100;

/** Alta y edición de una operación del registro (compra, venta, dividendo…). */
export function OperationDialog({ operation: op, draft, instruments, brokers, holdings = [], onClose, onRepeat, onCreated, onUndone }: Props) {
  const { save, remove } = useOperationMutations();
  const hidden = usePrivate();
  // Un borrador con símbolo («Lo he comprado») es del valor que ya se tiene con ese símbolo, se llame como se llame su ticker.
  const initial = !op && draft?.symbol ? draftInstrument({ ...draft, symbol: draft.symbol }, instruments)
    : instruments.find((i) => i.ticker === (op?.ticker ?? draft?.ticker ?? '').trim().toUpperCase());
  const [type, setType] = useState<OperationType>(op?.type ?? draft?.type ?? 'buy');
  const [date, setDate] = useState(op?.date ?? draft?.date ?? localToday());

  const dateRef = useRef({ date, type });
  dateRef.current = { date, type };
  const qc = useQueryClient();
  const registered = qc.getQueryData<CarteraView>(keys.portfolio)?.operations ?? [];
  const usable = !inOther(fixedCurrency(registered, initial), draft?.priceCurrency) ? draft : undefined;
  const [ticker, setTicker] = useState(op?.ticker ?? (draft?.symbol ? initial?.ticker ?? freeTicker(draft.ticker, draft.symbol, instruments) : draft?.ticker) ?? '');
  /** El que ha puesto la app: al elegir otro valor cambia con él. El escrito a mano se queda. */
  const proposed = useRef(op ? '' : ticker);
  const [symbol, setSymbol] = useState<string | null>(initial?.symbol ?? draft?.symbol ?? null);
  const [name, setName] = useState(initial?.name ?? draft?.name ?? null);
  /** El valor del que salen el nombre, el símbolo y la divisa, como estaba al elegirlo. */
  const [seenInstrument, setSeenInstrument] = useState(initial);
  const [attempts] = useState(() => new Attempts());
  useEffect(() => attempts.forget(), [attempts, seenInstrument]);
  // El precio propuesto va con su divisa: 72,66 peniques no son 72,66 libras aunque el valor esté guardado en libras.
  // Tal como se escribe; `currency` es la divisa que se entiende. «GBp» (peniques) no puede acabar en «GBP» (libras).
  const [currencyRaw, setCurrency] = useState(op ? operationCurrency(op, initial) : (usable?.price != null && usable.priceCurrency) || (initial?.currency ?? draft?.currency ?? 'EUR'));
  const currency = currencyCode(currencyRaw);
  const [verifiedSymbol, setVerifiedSymbol] = useState<string | null>(null);
  const [quoteIsin, setQuoteIsin] = useState<string | null>(null);
  const [withoutQuote, setWithoutQuote] = useState(false);
  const [shares, setShares] = useState(str(op?.shares ?? draft?.shares));
  const [priceRaw, setPriceRaw] = useState(op ? str(op.price) : priceStr(usable?.price));
  /** El precio lo ha puesto la app con la cotización de ahora: al cambiar la fecha a otro día ya no vale. */
  const [autoPrice, setAutoPrice] = useState(!op && !!draft?.priceIsLive);
  const setPrice = (v: string, auto = false) => { setPriceRaw(v); setAutoPrice(auto); };
  const changeDate = (next: string) => {
    if (fieldError?.field === 'op-date') setFieldError(null);
    setDate(next);
    if (autoPrice && next !== localToday()) setPrice('', true);
    else if (autoPrice && !priceRaw && livePrice != null && trade) setPrice(priceStr(livePrice), true);
  };
  const [fees, setFees] = useState(str((op ? feesInEuros(op) : usable?.fees) || null));
  /**
   * El cambio escrito (o el guardado) y su divisa: con otra ya no vale, se llegue a ella como se llegue. `of` null: un valor
   * en euros con otro cambio; su divisa la dirá la cotización. Un cobro o un split no guardan el cambio de una compra.
   */
  const [fxTyped, setFxTyped] = useState(() => ({
    value: op && ['buy', 'sell', 'transfer_out', 'transfer_in'].includes(op.type) ? str(op.fxRate) : '',
    of: currency === 'EUR' && op && op.fxRate !== 1 ? null : currency as string | null,
  }));
  const fx = fxTyped.value;
  const fxTouched = fx !== '' && (fxTyped.of == null ? ticker === op?.ticker : fxTyped.of === currency);
  const setFx = (value: string) => setFxTyped({ value, of: currency });
  const grossDraft = draft?.gross != null ? draft.gross.toFixed(2).replace('.', ',') : '';
  const [amount, setAmount] = useState(op ? str(op.amountEur) : grossDraft);
  const [amountTouched, setAmountTouched] = useState(!!op);
  /** Lo ha escrito la persona, aunque luego lo haya borrado. */
  const grossTouched = useRef(false);
  const [whEs, setWhEs] = useState(str(op?.withholdingEs));
  const [whForeign, setWhForeign] = useState(str(op?.withholdingForeign));
  const [ratio, setRatio] = useState(op ? str(op.splitRatio) : (draft?.ratio ?? ''));
  // Con un solo bróker, siempre ese; si no, el que traiga el borrador (el de la posición).
  /** El bróker que pone la app al elegir un valor no es un cambio de quien escribe. */
  const [brokerTouched, setBrokerTouched] = useState(false);
  const [broker, setBroker] = useState(op?.broker ?? draft?.broker ?? (brokers.length === 1 ? brokers[0]! : ''));
  const [notes, setNotes] = useState(op?.notes ?? '');
  const [dayOrder, setDayOrder] = useState(op?.dayOrder != null ? String(op.dayOrder) : '');
  const [transferRef, setTransferRef] = useState(op?.transferRef ?? '');
  const [review, setReview] = useState(op?.needsReview ?? false);
  // Con el valor ya elegido se resume en una línea, como al editar en Vigilar; «Cambiar» vuelve al buscador.
  const [changing, setChanging] = useState(!op && !initial && !draft?.symbol);
  const [livePrice, setLivePrice] = useState<number | null>(null);
  /** Identifica esta alta: el mismo en cada intento, para que repetir «Guardar» no la duplique. */
  const [clientId] = useState(() => crypto.randomUUID());
  /** Lo que se ha enviado y puede haberse guardado, si la respuesta se perdió (ver `useOperationMutations`). */
  const sent = useRef(new Set<string>());
  /** Versión con la que guardar tras avisar de que otro dispositivo la cambió. */
  const latest = useRef<number | null>(null);
  /** Lo que «Deshacer» devuelve: la operación como estaba en la cuenta, también si otro dispositivo la cambió antes. */
  const stored = useRef(op);
  /** Cambios enviados cuya respuesta se perdió: si están guardados, son de aquí. */
  const unanswered = useRef<OperationInput[]>([]);
  const [error, setError] = useState<string | null>(null);
  const errorRef = useRef<HTMLParagraphElement>(null);
  useEffect(() => { if (error) { errorRef.current?.focus({ preventScroll: true }); errorRef.current?.scrollIntoView({ block: 'nearest', behavior: scrollBehavior() }); } }, [error]);
  // Error de un campo: se dice a su lado (aria-invalid y aria-describedby) y el foco va a él, que el resumen al pie no
  // decía cuál era ni lo leía el lector de pantalla al llegar al campo.
  const [fieldError, setFieldError] = useState<(OperationProblem & { field: OperationField }) | null>(null);
  useEffect(() => {
    const el = fieldError && document.getElementById(fieldError.field);
    if (!el) return;
    const details = el.closest('details');
    if (details) details.open = true; // la divisa y el orden en el día van en desplegables
    el.focus();
  }, [fieldError]);
  const invalid = (id: OperationField) => (fieldError?.field === id ? { 'aria-invalid': true, 'aria-describedby': `${id}-error` } as const : {});
  const fieldMessage = (id: OperationField) =>
    fieldError?.field === id ? <span id={`${id}-error`} className="field__error">{fieldError.message}</span> : null;
  // Cambios sin guardar: solo lo que escribe el usuario (el símbolo y la divisa también los rellena la búsqueda de cotización).
  const formState = JSON.stringify([type, date, ticker, shares, autoPrice ? '' : priceRaw, fees, fxTouched ? fx : '', amount === grossDraft ? 'propuesto' : amount, whEs, whForeign, ratio, brokerTouched && broker, notes, dayOrder, transferRef, review]);
  const [initialForm] = useState(formState);
  const dirty = formState !== initialForm;
  /** La otra mitad de un traspaso ya completo: comparten el importe y se corrige en las dos a la vez. */
  const [pair, setPair] = useState(() => (op ? otherHalf(qc.getQueryData<CarteraView>(keys.portfolio)?.operations ?? [], op) : undefined));

  const t = ticker.trim().toUpperCase();
  const quoteSymbol = symbol ?? (/^0P[A-Z0-9]{8}(?:\.[A-Z]{1,3})?$|^[A-Z]{2}[A-Z0-9]{9}\d$|^BORSA:2FADB\d+$|^[A-Z]+:[A-Z]{2}[A-Z0-9]{9}\d$/.test(t) ? t : '');
  const known = instruments.find((i) => i.ticker === t);
  // El bruto que llega tarde solo rellena un campo sin tocar, y si se sigue apuntando ese mismo cobro. No mueve el foco.
  useEffect(() => {
    if (!grossDraft || amount || grossTouched.current || type !== draft?.type || t !== draft.ticker?.toUpperCase()) return;
    setAmount(grossDraft);
    setFieldError((e) => (e?.field === 'op-gross' ? null : e));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [grossDraft]);
  const foreign = currency !== 'EUR';
  const { income, transfer, trade, withShares, fees: withFees } = shownFields(type);
  // Reembolso de un fondo: la gestora retiene el 19 % de la ganancia y la Renta lo descuenta de la cuota.
  const fund = instrumentKind(known ?? { ticker: t, symbol: quoteSymbol || null, name }) === 'FUND';
  const fundSale = type === 'sell' && (op?.withholdingEs != null || fund);

  // Importe en euros propuesto a partir de acciones, precio, comisiones y cambio (se puede corregir).
  const n = (s: string) => parseDecimal(s);
  // «1:3» o «1/3» además de un número, como en la importación.
  const ratioParsed = splitRatio(ratio);
  // Cambio: el que escribas; si no, el implícito en el total en € del extracto; si no, el de mercado de ese día.
  const marketFx = useQuery({
    queryKey: ['fx', 'EUR', currency, date],
    queryFn: () => api.fx([currency], date, 'EUR'),
    enabled: foreign && trade && /^[A-Z]{2}[A-Zpc]$/.test(currency) && /^\d{4}-\d{2}-\d{2}$/.test(date),
    staleTime: 60 * 60_000,
  }).data?.[currency];
  const impliedFx = (() => {
    const sh = n(shares), pr = n(priceRaw), total = parseMoney(amount);
    if (!foreign || !amountTouched || !sh || !pr || !total || total <= 0) return null;
    const gross = sh * pr + (type === 'buy' || type === 'transfer_in' ? 1 : -1) * (n(fees) ?? 0);
    const rate = gross > 0 ? Math.round((gross / total) * 10000) / 10000 : null;
    // Un 1 justo es el mismo total en las dos divisas (lo apuntado en euros), no un cambio.
    return rate === 1 ? null : rate;
  })();
  const fxAuto = fxTouched ? null : (impliedFx ?? (marketFx ? Math.round(marketFx * 10000) / 10000 : null));
  const fxShown = fxTouched ? fx : fxAuto != null ? str(fxAuto) : '';
  const fxN = foreign ? n(fxShown) : 1;
  // Un cambio muy distinto del de mercado suele ser un error (el inverso, o un 1 que se quedó puesto).
  const fxOff = foreign && fxN && marketFx ? (Math.abs(fxN / marketFx - 1) > 0.05 ? Math.abs(fxN / marketFx - 1) : null) : null;
  const suggested = trade && !numberProblem(shares) && !numberProblem(priceRaw, { zero: true }) ? tradeTotal(type === 'buy' || type === 'transfer_in' ? 'buy' : 'sell', n(shares), n(priceRaw), n(fees) ?? 0, currency, fxN) : null;
  const amountShown = amountTouched ? amount : suggested != null ? suggested.toFixed(2).replace('.', ',') : amount;
  // ISIN para la ficha del valor, solo si aún no tiene uno.
  const isin = known?.isin ? null : ((quoteSymbol === (draft?.symbol ?? '') ? draft?.isin : null) ?? quoteIsin ?? isinInSymbol(quoteSymbol));
  const quoteVerified = !!quoteSymbol && verifiedSymbol === quoteSymbol.trim().toUpperCase();
  const needsQuote = !(op && op.ticker === t && quoteSymbol === (initial?.symbol ?? ''));
  const savedFx = op?.fxRate;
  const sameValue = !!op && op.ticker === t;
  /** Un valor en euros comprado con cambio: el precio está en la divisa de la cotización. */
  const withRate = sameValue && savedFx !== 1 && known?.currency === 'EUR' && trade;
  /** La divisa que la cotización no puede cambiar; tampoco la de una compra sin precio al abrirla. */
  const fixed = withRate ? null : fixedCurrency(registered, known) ?? (sameValue && !income ? known?.currency ?? 'EUR' : null);
  const priceEmpty = useRef(!priceRaw);
  useEffect(() => { priceEmpty.current = !priceRaw; });
  const fillPrice = useCallback((value: number) => {
    if (!priceEmpty.current) return;
    setPriceRaw(priceStr(value));
    setAutoPrice(true);
  }, []);
  const acceptQuote = useCallback((quote: Quote | null) => {
    setVerifiedSymbol(quote?.symbol ?? null);
    setQuoteIsin(quote?.isin ?? null);
    // Con una cotización de otra divisa el valor sigue en la suya, y ese precio aquí no sirve.
    const other = inOther(fixed, quote?.currency);
    setLivePrice(other ? null : quote?.price ?? null);
    if (quote) {
      setName((current) => current || quote.name);
      // Una operación guardada en libras (cambio 0,86) no pasa a peniques (86) por abrirla.
      if (quote.currency && !other && !(quote.currency === 'GBp' && savedFx != null && savedFx > 0 && savedFx < 10)) setCurrency(quote.currency);
      // Precio de hoy como punto de partida en una compra o venta de hoy; en fechas pasadas no vale.
      if (quote.price && !other && dateRef.current.date === localToday() && ['buy', 'sell'].includes(dateRef.current.type)) fillPrice(quote.price);
    }
  }, [savedFx, fixed, fillPrice]);
  // Con el buscador plegado, la cotización se comprueba aquí (misma consulta y caché que el buscador).
  const checkSymbol = quoteSymbol.trim().toUpperCase();
  const summaryQuote = useQuery({
    queryKey: ['portfolio-symbol', checkSymbol],
    queryFn: () => api.quotes([checkSymbol]),
    enabled: !changing && !!checkSymbol,
    staleTime: 60_000,
    retry: false,
  });
  const quoteChecked = summaryQuote.data !== undefined;
  const summaryHit = summaryQuote.data?.find((q) => q.symbol === checkSymbol);
  useEffect(() => {
    if (!changing && quoteChecked) acceptQuote(summaryHit?.price != null ? summaryHit : null);
  }, [changing, quoteChecked, summaryHit, acceptQuote]);

  const brokerOptions = [...new Set([...brokers, ...KNOWN_BROKERS])];
  const held = holdings.find((h) => h.ticker === t || h.members.includes(t));
  // Una venta es de un solo bróker: «todas» son las que hay en el elegido.
  const brokerName = knownBroker(broker, brokers);
  const sellable = held ? tidy(sharesAt(held.ledger, brokerName)) : 0;
  // Al elegir un valor que ya tienes, su bróker sale puesto; el escrito a mano y el del borrador (o que venga por elegir) se respetan.
  const brokerFor = useRef(t);
  useEffect(() => {
    if (op || brokerTouched || (brokerFor.current === t && (broker || draft?.broker === null))) return;
    brokerFor.current = t;
    setBroker(held?.broker ?? (brokers.length === 1 ? brokers[0]! : ''));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [held?.ticker]);

  /** El precio que puso la app era del valor de antes: con otro, se vuelve a rellenar con su cotización. El bruto, vacío. */
  const forgetPrice = () => {
    if (grossDraft && amount === grossDraft) setAmount('');
    if (!autoPrice) return;
    setPrice('', true);
    priceEmpty.current = true;
  };

  // Elegir un valor que ya tienes (atajo o campo de ticker): trae su cotización, nombre y divisa.
  const chooseTicker = (value: string) => {
    setTicker(value);
    const next = instruments.find((i) => i.ticker === value.trim().toUpperCase());
    if (next || instruments.some((i) => i.symbol && i.symbol === symbol)) {
      setSymbol(next?.symbol ?? null);
      setName(next?.name ?? null);
      setSeenInstrument(next);
      setCurrency(next?.currency ?? 'EUR');
      setVerifiedSymbol(null);
      setWithoutQuote(false);
      forgetPrice();
    }
    return next;
  };

  // Al elegir el valor en el buscador: si ya lo tienes, es ese; si es nuevo, se propone su ticker (salvo que hayas escrito uno).
  /** Tras elegir el valor, al primer dato que falta: con el teclado el foco se perdía al desaparecer el buscador. */
  const focusData = () => requestAnimationFrame(() => {
    if (document.activeElement && document.activeElement !== document.body && document.activeElement.tagName !== 'DIALOG') return;
    document.querySelector<HTMLElement>(':is(#op-shares, #op-gross, #op-amount)')?.focus();
  });
  const pickValue = (r: SymbolSearchResult) => {
    focusData();
    forgetPrice();
    const s = r.symbol.trim().toUpperCase();
    const owned = instruments.find((i) => i.symbol?.toUpperCase() === s || (!!r.isin && i.isin === r.isin && !i.symbol));
    setChanging(false);
    if (owned) {
      setTicker(owned.ticker);
      setName(owned.name ?? r.name);
      setSeenInstrument(owned);
      if (owned.currency) setCurrency(owned.currency);
      return;
    }
    setName(r.name);
    if (!t || known || t === proposed.current) setTicker(proposed.current = proposeTicker(s, instruments));
  };

  /** ¿La ha cambiado otro dispositivo? Se queda con su versión: el siguiente intento ya vale. */
  const changedElsewhere = async (err: unknown) => {
    if (!op || !(err instanceof ApiError && err.status === 409)) return false;
    void invalidateUserData(qc, USER_DATA.operations);
    const all = await api.portfolio().then((p) => p.operations, () => []);
    const now = all.find((o) => o.id === op.id);
    if (now?.version == null) return false;
    const half = otherHalf(all, now);
    if (now.version === (latest.current ?? op.version) && half?.version === pair?.version) return false;
    latest.current = now.version;
    if (!unanswered.current.some((sent) => sameOperation(now, sent))) stored.current = now;
    setPair(half);
    return true;
  };

  const sending = useRef(false);
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (sending.current) return;
    setError(null);
    setFieldError(null);
    const problem = checkOperation({
      date,
      type, ticker: t, shares, price: priceRaw, fees: withFees ? fees : '', ratio, currency, quoteVerified, withoutQuote, needsQuote, fx: fxN, dayOrder, transferRef,
      amounts: income ? [['op-gross', amount], ['op-wh-es', whEs], ['op-wh-f', whForeign]] : trade ? [['op-amount', amountShown], ...(fundSale ? [['op-wh-sale', whEs] as [OperationField, string]] : [])] : [],
    });
    if (problem) {
      // Si el campo no está a la vista (p. ej. comisiones en un split), el aviso va abajo como siempre.
      const { field } = problem;
      if (field && document.getElementById(field)) return setFieldError({ ...problem, field });
      return setError(problem.message);
    }
    const data = shownOnly({
      date,
      ticker: t,
      type,
      shares: n(shares),
      price: n(priceRaw),
      fees: n(fees) ?? 0,
      fxRate: fxN ?? 1,
      amountEur: parseMoney(amountShown) ?? 0,
      withholdingEs: parseMoney(whEs),
      withholdingForeign: parseMoney(whForeign),
      splitRatio: ratioParsed.value,
      broker: brokerName || null,
      notes: notes.trim() || null,
      needsReview: review,
      source: op?.source ?? 'manual',
      sourceRef: op?.sourceRef ?? null,
      lotRef: type === 'scrip' ? (op?.lotRef ?? null) : null,
      dayOrder: dayOrder.trim() ? Number(dayOrder.trim()) : null,
      transferRef: transferRef.trim() || null,
      // La versión con la que se abrió: si otra pestaña la ha cambiado después, el servidor no la pisa (409).
      ...(op?.version != null ? { version: latest.current ?? op.version } : {}),
    }, fundSale, op);
    const own = withRate && fixedCurrency(registered, known, op.id);
    const all = { symbol: quoteSymbol.trim() || null, name, ...(withShares || !known ? { currency: own || currency } : {}), ...(isin ? { isin } : {}) };
    // De un valor que ya está, solo lo que cambia: con todo se deshacía el nombre o el símbolo puestos en otro dispositivo.
    const instrument = known && seenInstrument?.ticker === t ? attempts.changes(seenInstrument, all) : all;
    const payload = JSON.stringify([data, instrument]);
    sent.current.add(payload);
    sending.current = true;
    attempts.sent(instrument);
    const before = stored.current;
    // Solo el importe va a la par: el servidor lo cambia en la otra mitad, si nadie la ha tocado.
    const linked = pair?.version != null && before && data.type === before.type && data.transferRef === before.transferRef && data.amountEur !== before.amountEur
      ? { id: pair.id, version: pair.version } : undefined;
    try {
      const saved = await save.mutateAsync({ id: op?.id, data, instrument, clientId, edited: sent.current.size > 1, linked });
      onClose();
      const title = `${OPERATION_LABELS[type]} de ${name || known?.name || t}`;
      const done = op ? 'Cambios guardados.' : `${title}: ${/^(Compra|Venta|Prima)/.test(OPERATION_LABELS[type]) ? 'guardada' : 'guardado'}.`;
      toast(done, {
        action: {
          label: 'Deshacer',
          about: `operation:${saved.id}`,
          over: linked && [`operation:${linked.id}`],
          group: { key: `saved:${done}`, text: (n) => (op ? `${n} operaciones cambiadas.` : `${title}: ${n} operaciones guardadas.`) },
          onClick: async () => {
            if (op && before) {
              await api.updateOperation(op.id, { ...operationInputSchema.parse(before), version: saved.version }, undefined, linked && { ...linked, version: linked.version + 1 });
              return invalidateUserData(qc, USER_DATA.operations);
            }
            await api.deleteOperation(saved.id, saved.version);
            onUndone?.(data);
            await invalidateUserData(qc, USER_DATA.operations);
          },
        },
      });
      if (!op) {
        if (draft?.onSaved) draft.onSaved(data);
        else onCreated?.(data, quoteSymbol.trim() || null, currency, summaryHit?.currency ?? null);
      }
    } catch (err) {
      // Rechazada por el servidor o sin red desde el principio: seguro que no se ha guardado.
      if (!isUnconfirmed(err)) sent.current.delete(payload);
      if (isUnanswered(err)) attempts.lost();
      // Cambiada en otro dispositivo: se dice y, con otro «Guardar», queda lo de aquí. No hace falta recargar.
      if (await changedElsewhere(err)) return setError('Ha cambiado en otro dispositivo. Pulsa «Guardar» otra vez para quedarte con lo de aquí.');
      if (op && err instanceof ApiError && err.status === 0) unanswered.current.push(data);
      // Vender más de lo que hay: el aviso, junto a las acciones y no al final del formulario. Las de esta venta ya cuentan.
      const room = sellable + (op && op.type === type && op.ticker === t ? op.shares ?? 0 : 0);
      if (err instanceof ApiError && err.status === 400 && !err.issues?.length && (type === 'sell' || type === 'transfer_out') && (n(shares) ?? 0) > room + 1e-6 && document.getElementById('op-shares'))
        return setFieldError({ field: 'op-shares', message: isPrivate() ? 'No tienes tantas.' : formError(err, 'No tienes tantas.') });
      const issue = err instanceof ApiError ? err.issues?.find((i) => issueField(i.path)) : undefined;
      if (issue) return setFieldError({ field: issueField(issue.path)!, message: issue.message });
      setError(isUnconfirmed(err)
        ? 'Se ha cortado la conexión y no se sabe si se ha guardado. Pulsa «Guardar» otra vez: no se duplicará.'
        : formError(err, 'No se pudo guardar la operación. Vuelve a intentarlo.'));
    } finally {
      sending.current = false;
    }
  };

  // Se borra al momento y el aviso ofrece «Deshacer» (la vuelve a crear con los mismos datos), en vez de preguntar antes.
  const del = async () => {
    if (!op) return;
    setError(null);
    try {
      await remove.mutateAsync({ id: op.id, version: latest.current ?? op.version });
    } catch (err) {
      if (await changedElsewhere(err)) return setError('Ha cambiado en otro dispositivo. Pulsa «Borrar» otra vez para borrarla igualmente.');
      return setError(formError(err, 'No se pudo borrar la operación. Vuelve a intentarlo.'));
    }
    onClose();
    const gone = stored.current ?? op;
    const later = laterThatDay(qc.getQueryData<CarteraView>(keys.portfolio)?.operations ?? [], gone, instruments);
    const undoId = crypto.randomUUID();
    toast(`Operación de ${name || known?.name || op.ticker} borrada.`, {
      action: {
        label: 'Deshacer',
        about: `operation:${op.id}`,
        group: { key: 'operation', text: (n) => `${n} operaciones borradas.` },
        onClick: async () => {
          // Media pareja de un traspaso vuelve con el importe que tenga ahora la otra: es el mismo en las dos.
          const now = () => qc.getQueryData<CarteraView>(keys.portfolio)?.operations ?? [];
          const before = new Map(now().map((o) => [o.id, o.version]));
          const half = otherHalf(now(), gone);
          const back = await api.createOperation(operationInputSchema.parse(half ? { ...gone, amountEur: half.amountEur } : gone), undefined, undoId, currentIds(later));
          recovered(op.id, back.id);
          // La operación ya está: si falla el efectivo, se dice y se repite solo eso, que si no la contaría otra vez.
          const cash = (): Promise<void> => keepInCash(qc, gone, back.id).catch(() => {
            toast('La operación ha vuelto, pero no se pudo ajustar el efectivo.', { kind: 'error', action: { label: 'Reintentar', onClick: cash } });
          });
          await cash();
          await invalidateUserData(qc, USER_DATA.operations);
          // Al volver a su puesto puede numerar las de su día: lo guardado antes en ellas ya no se puede deshacer.
          toast('Operación recuperada.', { changed: now().filter((o) => before.has(o.id) && before.get(o.id) !== o.version).map((o) => `operation:${o.id}`) });
        },
      },
    });
  };

  // De la guardada, no de lo que se esté cambiando; el precio, el de ahora, y lo cobrado y las comisiones, por escribir.
  const repeat = async () => {
    if (!op || (dirty && !(await askDiscard()))) return;
    onRepeat?.({ type: op.type, ticker: op.ticker, shares: op.shares ?? undefined, broker: op.broker, priceIsLive: true, repeat: true });
  };
  useEffect(() => {
    if (!draft?.repeat) return;
    const frame = requestAnimationFrame(() => {
      const el = document.querySelector<HTMLInputElement>(':is(#op-shares, #op-gross, #op-amount)');
      el?.focus();
      el?.select();
    });
    return () => cancelAnimationFrame(frame);
  }, [draft?.repeat]);
  const askDate = !op && draft?.date === '';
  useEffect(() => {
    if (!askDate) return;
    const frame = requestAnimationFrame(() => document.getElementById('op-date')?.focus());
    return () => cancelAnimationFrame(frame);
  }, [askDate]);

  return (
    <Dialog
      title={op ? 'Editar operación' : 'Nueva operación'}
      onClose={onClose}
      dirty={dirty}
      busy={save.isPending || remove.isPending}
      footer={
        <>
          {op && (
            <button type="button" className="btn btn--danger-ghost" onClick={del} disabled={remove.isPending}>
              Borrar
            </button>
          )}
          {op && onRepeat && MAIN_TYPES.includes(op.type) && (
            <button type="button" className="btn" onClick={() => void repeat()} disabled={save.isPending || remove.isPending}>Repetir</button>
          )}
          <span className="spacer" />
          <button type="button" className="btn" data-cancel onClick={onClose} disabled={save.isPending || remove.isPending}>
            Cancelar
          </button>
          <button type="submit" form="op-form" className="btn btn--primary" disabled={save.isPending || remove.isPending}>
            {save.isPending ? 'Guardando…' : 'Guardar'}
          </button>
        </>
      }
    >
      <form id="op-form" className="form" onSubmit={submit} onInput={() => fieldError && setFieldError(null)}
        // «Vender todas», «Usar el actual»… también corrigen lo escrito.
        onClick={(e) => { if (fieldError && (e.target as Element).closest('button.link')) setFieldError(null); }} noValidate>
        {!op && draft?.note && <p className="notice notice--order">{draft.note}</p>}
        <div className="op-types" role="group" aria-label="Tipo de operación">
          {MAIN_TYPES.map((k) => (
            <button key={k} type="button" aria-pressed={type === k} onClick={() => setType(k)} data-autofocus={op && type === k ? true : undefined}>
              {OPERATION_LABELS[k]}
            </button>
          ))}
          <select
            className={`select op-types__more${MAIN_TYPES.includes(type) ? '' : ' on'}`}
            aria-label="Otros tipos de operación"
            value={MAIN_TYPES.includes(type) ? '' : type}
            onChange={(e) => e.target.value && setType(e.target.value as OperationType)}
          >
            <option value="">Otras</option>
            {OPERATION_TYPES.filter((k) => !MAIN_TYPES.includes(k)).map((k) => (
              <option key={k} value={k}>{OPERATION_LABELS[k]}</option>
            ))}
          </select>
        </div>

        <fieldset className="form__section">
          <legend className="sr-only">Valor</legend>
          {!changing && t ? (
            <div className="item-id">
              <CompanyLogo isin={known?.isin ?? isin ?? quoteIsin} symbol={quoteSymbol} name={name || known?.name || t} size={36} />
              <div className="item-id__text">
                <strong>{name || known?.name || held?.name || t}</strong>
                <span className="muted">
                  {[
                    t,
                    held ? `${fmtShares(held.shares)} en cartera` : known ? `Sin ${fund ? 'participaciones' : 'acciones'} ahora` : 'Valor nuevo',
                    livePrice != null ? price(livePrice, currency) : summaryHit?.price != null ? price(summaryHit.price, summaryHit.currency) : summaryQuote.isFetching ? 'Comprobando precio…' : quoteSymbol ? 'Sin cotización' : 'Sin cotización automática',
                  ].join(' · ')}
                </span>
              </div>
              <button type="button" className="btn btn--small" onClick={() => setChanging(true)}>Cambiar</button>
            </div>
          ) : (
            <>
              <div className="field field--wide">
                <QuoteSymbolField
                  inputId="op-symbol"
                  label="Valor"
                  autoFocus={!op && !draft}
                  value={quoteSymbol}
                  errorId={fieldError?.field === 'op-symbol' ? 'op-symbol-error' : undefined}
                  onChange={(value) => { setSymbol(value); setName(null); setVerifiedSymbol(null); setWithoutQuote(false); }}
                  onPick={pickValue}
                  onQuote={acceptQuote}
                />
                {fieldMessage('op-symbol')}
              </div>
              {holdings.length > 0 && (
                <div className="op-quick">
                  <span className="op-quick__label">Tus valores</span>
                  {[...holdings].sort((a, b) => a.name.localeCompare(b.name)).map((h) => {
                    const inst = instruments.find((i) => h.members.includes(i.ticker) || i.ticker === h.ticker);
                    return (
                    <button key={h.ticker} type="button" className="chip-btn" title={h.ticker} aria-pressed={held?.ticker === h.ticker}
                      onClick={() => { chooseTicker(h.members.find((m) => instruments.some((i) => i.ticker === m)) ?? h.ticker); setChanging(false); focusData(); }}>
                      <CompanyLogo isin={inst?.isin} symbol={inst?.symbol} name={h.name} size={20} />
                      {shortCompany(h.name)}
                    </button>
                    );
                  })}
                </div>
              )}
            </>
          )}
          {t && needsQuote && !quoteVerified && !summaryQuote.isFetching && <label className="check">
            <input type="checkbox" checked={withoutQuote} onChange={(e) => setWithoutQuote(e.target.checked)} />
            Guardar sin precio actualizado
          </label>}
          <div className="op-pair">
            <div className="field">
              <label htmlFor="op-date">Fecha</label>
              <DateField id="op-date" value={date} max={localToday()} onChange={changeDate} errorId={fieldError?.field === 'op-date' ? 'op-date-error' : undefined} />
              {fieldMessage('op-date')}
            </div>
            <div className="field">
              <label htmlFor="op-broker">Bróker</label>
              <input id="op-broker" list="op-brokers" maxLength={40} value={broker} onChange={(e) => { setBroker(e.target.value); setBrokerTouched(true); }} placeholder="Opcional" />
              <datalist id="op-brokers">
                {brokerOptions.map((b) => (
                  <option key={b} value={b} />
                ))}
              </datalist>
            </div>
          </div>
        </fieldset>
        {transfer && <div className="field">
          <label htmlFor="op-transfer-ref">Referencia del traspaso</label>
          <input id="op-transfer-ref" value={transferRef} onChange={(e) => setTransferRef(e.target.value)} maxLength={100} {...invalid('op-transfer-ref')} />
          {fieldMessage('op-transfer-ref')}
          <span className="field__help">La misma en la salida y en la entrada. Apunta primero la salida.</span>
        </div>}
        {withShares && (
          <fieldset className="form__section">
            <legend className="sr-only">Importe</legend>
            <div className="op-pair">
              <div className="field">
                <label htmlFor="op-shares">{type === 'scrip' ? 'Acciones recibidas' : fund ? 'Participaciones' : 'Acciones'}</label>
                <input id="op-shares" data-private={hidden || undefined} inputMode="decimal" value={shares} onChange={(e) => setShares(e.target.value)} {...invalid('op-shares')} />
                {fieldMessage('op-shares')}
                <Seen own raw={shares} />
                {held && (type === 'sell' || type === 'transfer_out') ? (
                  <span className="field__help">
                    {fieldError?.field !== 'op-shares' && <>Tienes {fmtShares(sellable)}{sellable < tidy(held.shares) && ` en ${brokerName} (${fmtShares(held.shares)} en total)`}{!op && n(shares) !== sellable && ' · '}</>}
                    {/* Al editar no: cambiaría las acciones de una venta ya hecha y no lo cobrado. */}
                    {!op && n(shares) !== sellable && <><button type="button" className="link" onClick={() => { setShares(str(sellable)); setAmountTouched(false); }}>{type === 'sell' ? 'Vender todas' : 'Traspasar todas'}</button></>}
                  </span>
                ) : null}
              </div>
              {trade && (
                <>
                  <div className="field">
                    <label htmlFor="op-price">Precio por unidad ({sign(currency)})</label>
                    <input id="op-price" inputMode="decimal" value={priceRaw} onChange={(e) => setPrice(e.target.value)} {...invalid('op-price')} />
                    {fieldMessage('op-price')}
                    <Seen raw={priceRaw} />
                    {livePrice != null && n(priceRaw) !== livePrice && (
                      <span className="field__help">
                        <button type="button" className="link" onClick={() => setPrice(priceStr(livePrice), true)}>Usar el actual: {price(livePrice, currency)}</button>
                      </span>
                    )}
                  </div>
                </>
              )}
            </div>
            {trade && (
              <div className="op-pair">
                <div className="field">
                  <label htmlFor="op-fees">Comisiones ({sign(currency)})</label>
                  <input id="op-fees" data-private={hidden || undefined} inputMode="decimal" value={fees} onChange={(e) => setFees(e.target.value)} {...invalid('op-fees')} />
                  {fieldMessage('op-fees')}
                  <Seen own raw={fees} />
                </div>
                {foreign && (
                  <div className="field">
                    <label htmlFor="op-fx">Cambio ({currency} por 1 €)</label>
                    <input id="op-fx" inputMode="decimal" value={fxShown} onChange={(e) => setFx(e.target.value)} {...invalid('op-fx')} />
                    {fieldMessage('op-fx')}
                    {fxTouched && <Seen raw={fx} />}
                    {!fxTouched && fxAuto != null && <span className="field__help">{impliedFx != null ? 'Según el total en €' : 'El de mercado'}</span>}
                    {fxOff && (
                      <span className="field__help" role="alert" style={{ color: 'var(--expired-fg)' }}>
                        Se aleja un {Math.round(fxOff * 100)} % del cambio de mercado de ese día ({str(Math.round(marketFx! * 10000) / 10000)}). Revisa que no sea el inverso o un 1 por defecto.
                      </span>
                    )}
                  </div>
                )}
                <div className={`field op-total${foreign ? ' op-total--wide' : ''}`}>
                  <label htmlFor="op-amount">{transfer ? 'Total traspasado (€)' : type === 'buy' ? 'Total pagado (€)' : 'Total recibido (€)'}</label>
                  <input
                    id="op-amount"
                    data-private={hidden || undefined}
                    inputMode="decimal"
                    value={amountShown}
                    onChange={(e) => {
                      setAmountTouched(true);
                      setAmount(e.target.value);
                    }}
                    {...invalid('op-amount')}
                  />
                  {fieldMessage('op-amount')}
                  {amountTouched && <Seen own raw={amount} read={parseMoney} />}
                  <span className="field__help">
                    {transfer && pair && parseMoney(amountShown) !== op?.amountEur ? `Cambia también en ${instruments.find((i) => i.ticker === pair.ticker)?.name ?? pair.ticker}` : transfer ? 'Lo que pasa al otro fondo' : !(n(fees) ?? 0) ? '' : type === 'buy' ? 'Con comisiones' : 'Ya sin comisiones'}
                    {amountTouched && suggested != null && parseMoney(amount) !== suggested && (fxTouched || impliedFx == null) && (
                      <>
                        {(transfer || !!(n(fees) ?? 0)) && ' · '}
                        <button type="button" className="link" onClick={() => setAmountTouched(false)}>
                          calcular ({money(suggested, 'EUR', 2)})
                        </button>
                      </>
                    )}
                  </span>
                </div>
                {fundSale && (
                  <div className="field">
                    <label htmlFor="op-wh-sale">Retención España (€)</label>
                    <input id="op-wh-sale" data-private={hidden || undefined} inputMode="decimal" value={whEs} onChange={(e) => setWhEs(e.target.value)} {...invalid('op-wh-sale')} />
                    {fieldMessage('op-wh-sale')}
                    <span className="field__help">19 % de la ganancia. No la restes del total.</span>
                  </div>
                )}
              </div>
            )}
            {/* Con «Orden en el día» la compra puede ir antes que un split o una venta de hoy: ahí no se adivina. */}
            {!op && type === 'buy' && held && !dayOrder.trim() && !numberProblem(shares) && (
              <AverageAfter holding={held} buy={fxN ? { date, shares: n(shares), price: n(priceRaw), fees: n(fees) ?? 0, amountEur: parseMoney(amountShown) ?? 0, fxRate: fxN, currency } : null} />
            )}
          </fieldset>
        )}

        {income && (
          <fieldset className="form__section">
            <legend>Cobro (en euros)</legend>
            <div className="op-pair">
              <div className="field">
                <label htmlFor="op-gross">Importe bruto</label>
                <input id="op-gross" data-private={hidden || undefined} inputMode="decimal" value={amount} onChange={(e) => { grossTouched.current = true; setAmount(e.target.value); }} {...invalid('op-gross')} />
                {fieldMessage('op-gross')}
                <Seen own raw={amount} read={parseMoney} />
              </div>
              <div className="field">
                <label htmlFor="op-fees2">Comisiones (€)</label>
                <input id="op-fees2" data-private={hidden || undefined} inputMode="decimal" value={fees} onChange={(e) => setFees(e.target.value)} {...invalid('op-fees2')} />
                {fieldMessage('op-fees2')}
                <Seen own raw={fees} />
              </div>
              <div className="field">
                <label htmlFor="op-wh-es">Retención España</label>
                <input id="op-wh-es" data-private={hidden || undefined} inputMode="decimal" value={whEs} onChange={(e) => setWhEs(e.target.value)} {...invalid('op-wh-es')} />
                {fieldMessage('op-wh-es')}
                <Seen own raw={whEs} read={parseMoney} />
                <span className="field__help">
                  {parseMoney(amount) && !whEs ? (
                    <button type="button" className="link" onClick={() => setWhEs(str(round2(parseMoney(amount)! * 0.19)))}>
                      19 %: {money(round2(parseMoney(amount)! * 0.19), 'EUR', 2)}
                    </button>
                  ) : (
                    ' '
                  )}
                </span>
              </div>
              <div className="field">
                <label htmlFor="op-wh-f">Retención en origen</label>
                <input id="op-wh-f" data-private={hidden || undefined} inputMode="decimal" value={whForeign} onChange={(e) => setWhForeign(e.target.value)} {...invalid('op-wh-f')} />
                {fieldMessage('op-wh-f')}
                <Seen own raw={whForeign} read={parseMoney} />
                <span className="field__help">Solo extranjeros</span>
              </div>
            </div>
            <div className="op-pair">
              <div className="field">
                <span className="label">Neto</span>
                <span className="field__value num">
                  {money((parseMoney(amount) ?? 0) - (parseMoney(whEs) ?? 0) - (parseMoney(whForeign) ?? 0) - (n(fees) ?? 0), 'EUR', 2)}
                </span>
              </div>
            </div>
          </fieldset>
        )}

        {type === 'split' && (
          <fieldset className="form__section">
            <legend>Split</legend>
            <div className="field">
              <label htmlFor="op-ratio">Acciones nuevas por cada antigua</label>
              {/* Texto, no decimal: el teclado numérico del móvil no tiene «:» ni «/». */}
              <input id="op-ratio" value={ratio} onChange={(e) => setRatio(e.target.value)} {...invalid('op-ratio')} />
              {fieldMessage('op-ratio')}
              <span className="field__help">
                {ratioParsed.error ?? (ratioParsed.value != null && /[:/]/.test(ratio)
                  ? `= ${ratioParsed.value.toLocaleString(LOCALE, { maximumFractionDigits: 6 })} por cada antigua`
                  : '2 = cada acción pasa a ser 2 · 1:3 (o 0,5) = contrasplit')}
              </span>
            </div>
          </fieldset>
        )}

        <details className="op-more" open={!!(op?.notes || op?.dayOrder != null || op?.needsReview)}>
          <summary>Más datos</summary>
          <div className="op-pair">
            <div className="field">
              <label htmlFor="op-ticker">Ticker en tu cartera</label>
              <input id="op-ticker" list="op-tickers" maxLength={32} value={ticker} onChange={(e) => { chooseTicker(e.target.value); }} autoComplete="off" />
              <datalist id="op-tickers">
                {instruments.map((i) => (
                  <option key={i.ticker} value={i.ticker}>
                    {i.name ?? i.ticker}
                  </option>
                ))}
              </datalist>
              <span className="field__help">{known ? (known.name ?? known.symbol ?? ' ') : t ? 'Valor nuevo' : 'Se rellena al elegir el valor'}</span>
            </div>
            {withShares && <div className="field">
              <label htmlFor="op-currency">Divisa del precio</label>
              <input id="op-currency" list="op-currencies" maxLength={3} value={currencyRaw} onChange={(e) => { setCurrency(e.target.value); }} onBlur={() => setCurrency(currency)} {...invalid('op-currency')} />
              {fieldMessage('op-currency')}
              <datalist id="op-currencies">{['EUR', 'USD', 'GBP', 'GBp', 'CHF', 'JPY', 'CAD'].map((c) => <option key={c} value={c} />)}</datalist>
              <span className="field__help">{MINOR_CURRENCY[currency] ? `${MINOR_CURRENCY[currency]}. Escribe el precio en esa unidad.` : ''}</span>
            </div>}
          </div>
          <div className="op-pair">
            <div className="field">
              <label htmlFor="op-dayorder">Orden en el día</label>
              <input id="op-dayorder" inputMode="numeric" value={dayOrder} onChange={(e) => setDayOrder(e.target.value)} placeholder="1, 2, 3…" {...invalid('op-dayorder')} />
              {fieldMessage('op-dayorder')}
            </div>
          </div>
          <div className="field field--wide">
            <label htmlFor="op-notes">Notas</label>
            <input id="op-notes" maxLength={1000} value={notes} onChange={(e) => setNotes(e.target.value)} />
          </div>
          <label className="check">
            <input type="checkbox" checked={review} onChange={(e) => setReview(e.target.checked)} /> Marcar para revisar
          </label>
        </details>

        {error && (
          <p className="error-box" role="alert" tabIndex={-1} ref={errorRef}>
            {error}
          </p>
        )}
      </form>
    </Dialog>
  );
}
