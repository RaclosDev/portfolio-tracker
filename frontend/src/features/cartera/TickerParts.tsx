import {
  INSTRUMENT_KIND_LABELS,
  INSTRUMENT_KIND_NOUNS,
  INSTRUMENT_KINDS,
  OPERATION_LABELS,
  averageNativePrice,
  instrumentKindInfo,
  positionOperations,
  sortOperations,
  type ClosedRow,
  type HoldingRow,
  type InstrumentKind,
  type Operation,
  type Quote,
  type TickerLedger,
} from '@/shared';
import { InfoTip } from '../../components/HoverInfo.tsx';
import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { isUnanswered } from '../../api/client.ts';
import { useOperationMutations, usePortfolioComposition } from '../../api/hooks.ts';
import { avgPrice, money, pct, qty, price, share, shortDate, shortMoney } from '../../lib/format.ts';
import { signed, type CarteraModel } from './model.ts';
import { DataBar } from './SortTable.tsx';
import { CompanyLogo } from '../../components/CompanyLogo.tsx';
import { formError } from '../../components/feedback.tsx';
import { BackClose } from '../../components/backClose.ts';
import { askDiscard, useUnsaved } from '../../components/unsaved.ts';
import { Attempts } from '../../lib/changes.ts';
import { instrumentData, rebaseFields, storedFields } from './instrumentFields.ts';
import { heldFor } from './heldFor.ts';
import { fixedCurrency, inOther, ratioLabel } from './operationCurrency.ts';
import { QuoteSymbolField } from './QuoteSymbolField.tsx';

/** Posiciones del fondo que se ven sin desplegar la lista entera. */
const HOLDINGS_SHOWN = 25;

const closedLike = ({ ticker, instrument, listings, quote, ledger, name, sector, currency, price, changePct, fxRate, historicEur, historicPct }: HoldingRow): ClosedRow =>
  ({ ticker, instrument, listings, quote, ledger, name, sector, currency, price, changePct, fxRate, totalEur: historicEur ?? 0, totalPct: historicPct });

/** Todo lo que la ficha de un valor necesita de la cartera. */
export function useTicker(model: CarteraModel, ticker: string) {
  // Salió entero en un traspaso que no ha llegado: no queda nada que vender, y el resultado es el de su fila en «En cartera».
  const gone = model.valuation.open.some((r) => r.ticker === ticker) ? undefined : model.valuation.transit.find((r) => r.ticker === ticker);
  const t = gone?.ledger ?? model.ledger.byTicker.get(ticker);
  const row = gone ? closedLike(gone) : [...model.valuation.open, ...model.valuation.closed].find((r) => r.ticker === ticker);
  const inst = model.view.instruments.find((i) => i.ticker === ticker);
  const composition = usePortfolioComposition(t ? t.shares > 0 : false).data?.[ticker];
  // Las de toda la posición: con el mismo ISIN en dos bolsas, también las del otro ticker.
  const ops = sortOperations(positionOperations(model.view.operations, t, ticker)).reverse();
  const cur = row?.currency ?? inst?.currency ?? 'EUR';
  const fxRate = row?.fxRate ?? null;
  return {
    t,
    row,
    gone,
    inst,
    composition,
    ops,
    cur,
    fxRate,
    lastBroker: ops.find((o) => o.broker)?.broker ?? null,
    valueEur: row && 'valueEur' in row ? row.valueEur : null,
    // Con el cambio de cada compra: con el de hoy, el precio medio en dólares cambiaría cada día con el euro.
    avgNative: t ? averageNativePrice(t, cur, fxRate) : null,
  };
}
export type TickerData = ReturnType<typeof useTicker>;
type Composition = NonNullable<TickerData['composition']>;

/**
 * Empresas que lleva dentro un fondo, de mayor a menor peso. Con `valueEur` (el fondo está en cartera) añade lo
 * que te toca de cada una; sin él (ficha del buscador) solo el peso.
 */
export function FundHoldings({ composition, valueEur }: { composition: Composition; valueEur?: number | null }) {
  const [all, setAll] = useState(false);
  const known = composition.holdings.reduce((s, h) => s + h.weight, 0);
  const mine = valueEur !== undefined;
  const yours = (w: number) => <td className="al-right num">{valueEur != null ? money(valueEur * w, 'EUR', 2) : '–'}</td>;
  return (
    <div className="table-wrap">
      <table className="wl-table cartera-table fund-holdings">
        <thead>
          <tr>
            <th>Empresa</th>
            <th className="al-right">Peso</th>
            {mine && (
              <th className="al-right" title="Lo que te toca de esa empresa por tener este fondo">
                Tu parte
              </th>
            )}
          </tr>
        </thead>
        <tbody>
          {(all ? composition.holdings : composition.holdings.slice(0, HOLDINGS_SHOWN)).map((h) => (
            <tr key={h.isin ?? h.name}>
              <td>
                <span className="with-logo">
                  <CompanyLogo isin={h.isin} name={h.name} size={20} />
                  <span>
                    {h.name}
                    {(h.ticker ?? h.isin) && <span className="sub"> {h.ticker ?? h.isin}</span>}
                  </span>
                </span>
              </td>
              <td className="al-right">
                <DataBar value={h.weight} max={composition.holdings[0]!.weight}>
                  <span className="num">{share(h.weight, 2)}</span>
                </DataBar>
              </td>
              {mine && yours(h.weight)}
            </tr>
          ))}
          {!all && composition.holdings.length > HOLDINGS_SHOWN && (
            <tr>
              <td colSpan={mine ? 3 : 2}>
                <button type="button" className="link-btn" onClick={() => setAll(true)}>
                  Ver las {composition.holdings.length} posiciones
                </button>
              </td>
            </tr>
          )}
          <tr className="fund-holdings__rest">
            <td className="muted">Resto sin desglosar</td>
            <td className="al-right num">{share(Math.max(0, 1 - known), 2)}</td>
            {mine && yours(Math.max(0, 1 - known))}
          </tr>
        </tbody>
      </table>
    </div>
  );
}

export function compositionSource(c: Composition) {
  return `${c.source}${c.asOf ? ` · ${shortDate(c.asOf)}` : ''}`;
}

/**
 * Lotes abiertos (FIFO) con lo que gana cada uno hoy. `valueEur` es el valor de la posición: cada lote
 * vale su parte (mismas acciones, mismo precio). `compact` quita las columnas que no caben en el panel estrecho;
 * `tiny` (móvil) deja tres y dos líneas por lote: las acciones y su precio van bajo el coste.
 */
export function LotsTable({ t, unit = 'acciones', cur, fxRate, valueEur, compact, tiny }: { t: TickerLedger; unit?: string; cur: string; fxRate: number | null; valueEur?: number | null; compact?: boolean; tiny?: boolean }) {
  compact ||= tiny;
  const short = (v: number | null) => (tiny ? shortMoney(v) : money(v, 'EUR', 2));
  const lotValue = (shares: number) => (valueEur != null && t.shares > 0 ? (valueEur * shares) / t.shares : null);
  const latent = (shares: number, cost: number) => {
    const v = lotValue(shares);
    return v == null ? null : v - cost;
  };
  const latentCell = (shares: number, cost: number) => {
    const l = latent(shares, cost);
    return (
      <td className={`al-right num delta ${signed(l)}`}>
        {short(l)}
        {l != null && cost > 0 && <span className="sub num">{pct(l / cost)}</span>}
      </td>
    );
  };
  const hasValue = valueEur != null;
  // En estrecho, el bróker solo si los lotes están en varios: con uno, ya lo dice el resumen.
  const brokers = new Set(t.openLots.map((l) => l.broker)).size > 1;
  const under = (shares: number, avg: number | null) => <span className="sub num">{qty(shares)} × {avgPrice(avg, cur)}</span>;
  return (
    <div className="table-wrap" role="region" aria-label="Lotes abiertos" tabIndex={0}>
      <table className="wl-table cartera-table ticker-lots">
        <thead>
          <tr>
            <th>Compra</th>
            {!compact && <th>Bróker</th>}
            {!tiny && <th className="al-right">{unit[0]!.toUpperCase() + unit.slice(1)}</th>}
            <th className="al-right">Coste</th>
            {!compact && <th className="al-right">Coste fiscal</th>}
            {!tiny && <th className="al-right">Precio medio</th>}
            {hasValue && (
              <th className="al-right" title="Lo que gana o pierde el lote si lo vendieras hoy">
                Latente
              </th>
            )}
          </tr>
        </thead>
        <tbody>
          {t.openLots.map((l) => (
            <tr key={l.id}>
              <td className="num">
                {shortDate(l.date)}
                <span className="sub" title={`Comprado hace ${heldFor(l.date)}`}>
                  {tiny && brokers && l.broker ? l.broker : heldFor(l.date)}
                  {!tiny && compact && brokers && l.broker && ` · ${l.broker}`}
                </span>
              </td>
              {!compact && <td>{l.broker ?? '–'}</td>}
              {!tiny && <td className="al-right num">{qty(l.shares)}</td>}
              <td className="al-right num" title={compact ? `Coste ${money(l.costEur, 'EUR', 2)} · fiscal ${money(l.taxCostEur, 'EUR', 2)}` : undefined}>
                {short(l.costEur)}
                {tiny && under(l.shares, averageNativePrice({ openLots: [l] }, cur, fxRate))}
              </td>
              {!compact && (
                <td className="al-right num" title={l.deferredLossEur ? `Incluye ${money(l.deferredLossEur, 'EUR', 2)} de pérdida aplazada` : undefined}>
                  {money(l.taxCostEur, 'EUR', 2)}
                </td>
              )}
              {!tiny && <td className="al-right num">{avgPrice(averageNativePrice({ openLots: [l] }, cur, fxRate), cur)}</td>}
              {hasValue && latentCell(l.shares, l.costEur)}
            </tr>
          ))}
        </tbody>
        {t.openLots.length > 1 && (
          <tfoot>
            <tr className="pf-total">
              <td>Total</td>
              {!compact && <td />}
              {!tiny && <td className="al-right num">{qty(t.shares)}</td>}
              <td className="al-right num">
                {short(t.costEur)}
                {tiny && under(t.shares, averageNativePrice(t, cur, fxRate))}
              </td>
              {!compact && <td className="al-right num">{money(t.taxCostEur, 'EUR', 2)}</td>}
              {!tiny && <td className="al-right num">{avgPrice(averageNativePrice(t, cur, fxRate), cur)}</td>}
              {hasValue && latentCell(t.shares, t.costEur)}
            </tr>
          </tfoot>
        )}
      </table>
    </div>
  );
}

/**
 * Operaciones del valor. `compact` quita precio y bróker; `tiny` (móvil) deja tres columnas y pone
 * las acciones bajo la operación y el resultado bajo el importe.
 */
export function OperationsTable({ ops, t, unit, curOf, onEdit, compact, tiny }: { ops: Operation[]; t: TickerLedger; unit: string; curOf: (o: Operation) => string; onEdit: (op: Operation) => void; compact?: boolean; tiny?: boolean }) {
  compact ||= tiny;
  return (
    <div className="table-wrap ticker-ops">
      <table className="wl-table cartera-table">
        <thead>
          <tr>
            <th>Fecha</th>
            <th>{tiny ? 'Operación' : 'Tipo'}</th>
            {!tiny && <th className="al-right">{unit[0]!.toUpperCase() + unit.slice(1)}</th>}
            {!compact && <th className="al-right">Precio</th>}
            <th className="al-right">Importe €</th>
            {!tiny && (
              <th className="al-right" title="Ganancia o pérdida de la venta">
                Resultado
              </th>
            )}
            {!compact && <th>Bróker</th>}
          </tr>
        </thead>
        <tbody>
          {ops.map((o) => {
            const sale = t.sales.find((s) => s.id === o.id);
            return (
              <tr key={o.id} className="row row--click" onClick={() => onEdit(o)} title={compact && o.price ? `${price(o.price, curOf(o))}${o.broker ? ` · ${o.broker}` : ''}` : undefined}>
                <td className="num">
                  <button
                    type="button"
                    className="cell-link"
                    aria-label={`Editar ${OPERATION_LABELS[o.type]} del ${shortDate(o.date)}`}
                    onClick={(e) => {
                      e.stopPropagation();
                      onEdit(o);
                    }}
                  >
                    {shortDate(o.date)}
                  </button>
                  {o.dayOrder != null && <span className="sub" title="Orden en el día"> ·{o.dayOrder}</span>}
                </td>
                <td>
                  {OPERATION_LABELS[o.type]}
                  {o.type === 'split' && <> <span className="sub">{ratioLabel(o.splitRatio)}</span></>}
                  {tiny && o.shares ? <span className="sub num">{qty(o.shares)} {unit}</span> : null}
                </td>
                {!tiny && <td className="al-right num">{o.shares ? qty(o.shares) : ''}</td>}
                {!compact && <td className="al-right num">{o.price ? price(o.price, curOf(o)) : ''}</td>}
                <td className="al-right num">
                  {o.amountEur ? money(o.amountEur, 'EUR', 2) : ''}
                  {tiny && sale && <span className={`sub delta ${signed(sale.gainEur)}`}>{money(sale.gainEur, 'EUR', 2)}</span>}
                </td>
                {!tiny && <td className={`al-right num delta ${signed(sale?.gainEur)}`}>{sale ? money(sale.gainEur, 'EUR', 2) : ''}</td>}
                {!compact && <td>{o.broker ?? ''}</td>}
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

/** Qué decide el tipo y de dónde sale el que se usa ahora, para el campo «Tipo». */
function kindHelp(kind: InstrumentKind, source: 'stored' | 'quote' | 'guess') {
  const from = source === 'stored' ? 'elegido' : source === 'quote' ? 'según la cotización' : 'deducido del nombre: confírmalo';
  return `Ahora: ${INSTRUMENT_KIND_NOUNS[kind]} (${from}). Decide la regla de recompra (dos meses; un año en fondos y BME Growth) y si se puede traspasar sin tributar (solo entre fondos).`;
}

/** Datos editables del valor: nombre, símbolo de cotización, sector, divisa, tipo y notas. */
export function InstrumentForm(props: { model: CarteraModel; ticker: string; compact?: boolean }) {
  // Descartar es volver a empezar con lo guardado.
  const [round, setRound] = useState(0);
  return <InstrumentFields key={round} {...props} onDiscard={() => setRound((n) => n + 1)} />;
}

function InstrumentFields({ model, ticker, compact, onDiscard }: { model: CarteraModel; ticker: string; compact?: boolean; onDiscard: () => void }) {
  const inst = model.view.instruments.find((i) => i.ticker === ticker);
  const { updateInstrument } = useOperationMutations();
  const [name, setName] = useState(inst?.name ?? '');
  const [symbol, setSymbol] = useState(inst?.symbol ?? '');
  const [sector, setSector] = useState(inst?.sector ?? '');
  const [currency, setCurrency] = useState(inst?.currency ?? 'EUR');
  const [notes, setNotes] = useState(inst?.notes ?? '');
  // '' = sin tipo guardado: se usa el de la cotización o, sin ella, el que se deduce del nombre.
  const [kind, setKind] = useState<InstrumentKind | ''>(inst?.kind ?? '');
  const effectiveKind = instrumentKindInfo({ ...(inst ?? { ticker }), kind: kind || null }, inst?.symbol ? model.view.quotes[inst.symbol]?.quoteType : null);
  const [msg, setMsg] = useState<string | null>(null);
  // Solo lo que escribe el usuario: el nombre y la divisa también los rellena la cotización.
  const [touched, setTouched] = useState(false);
  const form = [name, symbol, sector, currency, notes, kind];
  /** Lo que tiene la cuenta, y lo que tenía la última vez que se miró. */
  const now = storedFields(inst);
  const [was, setWas] = useState(now);
  const [attempts] = useState(() => new Attempts());
  useEffect(() => attempts.forget(), [attempts, was]);
  /** Lo guardado, con lo que rellena su cotización: dejarlo todo como estaba no es un cambio. */
  const [saved, setSaved] = useState(form);
  // Lo cambiado en otro dispositivo se ve aquí, salvo en el campo que se está escribiendo.
  if (inst && now.some((v, i) => v !== was[i])) {
    const next = rebaseFields(form, saved, was, now);
    setWas(now);
    setSaved(next.saved);
    [setName, setSymbol, setSector, setCurrency, setNotes, (v: string) => setKind(v as InstrumentKind | '')].forEach((set, i) => set(next.form[i]!));
  }
  const dirty = touched && form.some((v, i) => v !== saved[i]);
  useUnsaved(dirty);
  const fixed = fixedCurrency(model.view.operations, inst);
  const acceptQuote = useCallback((quote: Quote | null) => {
    if (!quote) return;
    const own = quote.currency && !inOther(fixed, quote.currency) ? quote.currency : null;
    setName((current) => current || quote.name || '');
    if (own) setCurrency(own);
    if (quote.symbol === inst?.symbol) setSaved(([n, s, sec, cur, ...rest]) => [n || quote.name || '', s!, sec!, own ?? cur!, ...rest]);
  }, [fixed, inst?.symbol]);
  const sectors = [...new Set(model.view.instruments.map((i) => i.sector).filter((s): s is string => !!s))].sort();
  const grid = compact ? 'form-pair' : 'grid-3';

  const save = async (e: FormEvent) => {
    e.preventDefault();
    setMsg(null);
    try {
      // Solo lo que cambia: con todo se deshacía lo cambiado en otro dispositivo, y con el tipo el servidor repasa el registro.
      const patch = attempts.changes(instrumentData(was), instrumentData(form));
      attempts.sent(patch);
      if (Object.keys(patch).length) await updateInstrument.mutateAsync({ ticker, patch });
      attempts.answered();
      // Solo lo escrito aquí: mientras se guardaba ha podido llegar lo de otro dispositivo.
      setSaved((now) => now.map((v, i) => (form[i] !== saved[i] ? form[i]! : v)));
      setMsg('Guardado.');
    } catch (err) {
      if (isUnanswered(err)) attempts.lost();
      setMsg(formError(err, 'No se pudo guardar.'));
    }
  };

  const currencyField = (
    <div className={compact ? 'field field--short' : 'field'}>
      <label htmlFor={`tk-cur-${ticker}`}>Divisa</label>
      <input id={`tk-cur-${ticker}`} value={currency} maxLength={3} onChange={(e) => setCurrency(e.target.value)} />
    </div>
  );
  const kindField = (
    <div className={compact ? 'field field--wide' : 'field'}>
      <div className="info-head"><label htmlFor={`tk-kind-${ticker}`}>Tipo</label><InfoTip label="Para qué sirve el tipo">{kindHelp(effectiveKind.kind, effectiveKind.source)}</InfoTip></div>
      <select id={`tk-kind-${ticker}`} className="select" value={kind}
        onChange={(e) => setKind(e.target.value as InstrumentKind | '')}>
        <option value="">Automático (según la cotización)</option>
        {INSTRUMENT_KINDS.map((k) => <option key={k} value={k}>{INSTRUMENT_KIND_LABELS[k]}</option>)}
      </select>
    </div>
  );

  // En el panel estrecho la ayuda de la cotización ocupa todo el ancho, y Sector y Divisa van juntos.
  const fields = (
    <>
      <div className={grid}>
        <div className={compact ? 'field field--wide' : 'field'}>
          <label htmlFor={`tk-name-${ticker}`}>Nombre</label>
          <input id={`tk-name-${ticker}`} maxLength={120} value={name} onChange={(e) => setName(e.target.value)} />
        </div>
        <div className={compact ? 'field field--wide' : 'field'}>
          <QuoteSymbolField inputId={`tk-symbol-${ticker}`} value={symbol} onChange={setSymbol} onPick={(r) => { setTouched(true); if (!name) setName(r.name); }} onQuote={acceptQuote} />
        </div>
        <div className="field">
          <label htmlFor={`tk-sector-${ticker}`}>Sector</label>
          <input id={`tk-sector-${ticker}`} list={`tk-sectors-${ticker}`} maxLength={80} value={sector} onChange={(e) => setSector(e.target.value)} />
          <datalist id={`tk-sectors-${ticker}`}>
            {sectors.map((s) => (
              <option key={s} value={s} />
            ))}
          </datalist>
        </div>
        {compact && currencyField}
        {compact && kindField}
      </div>
      <div className={grid}>
        {!compact && currencyField}
        {!compact && kindField}
        <div className={compact ? 'field field--wide' : 'field'}>
          <label htmlFor={`tk-notes-${ticker}`}>Notas</label>
          {compact ? (
            <textarea id={`tk-notes-${ticker}`} rows={3} maxLength={1000} value={notes} onChange={(e) => setNotes(e.target.value)} />
          ) : (
            <input id={`tk-notes-${ticker}`} maxLength={1000} value={notes} onChange={(e) => setNotes(e.target.value)} />
          )}
        </div>
      </div>
      <div className="row-actions" style={{ justifyContent: 'flex-start' }}>
        <button type="submit" className="btn btn--primary" disabled={updateInstrument.isPending}>
          Guardar datos
        </button>
        {msg && <span className="muted small">{msg}</span>}
      </div>
    </>
  );

  return (
    <form className="form" onSubmit={save} onChange={() => setTouched(true)} style={compact ? undefined : { marginTop: 10 }}>
      {dirty && <BackClose onBack={() => void askDiscard().then((ok) => { if (ok) onDiscard(); })} />}
      {compact ? (
        fields
      ) : (
        <fieldset className="form__section">
          <legend>Datos del valor</legend>
          {fields}
        </fieldset>
      )}
    </form>
  );
}
