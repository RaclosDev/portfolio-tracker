import {
  dueDividends, dueGross, forecastDividends, keepHidden, localToday, recordsDividends, shiftDate,
  type DividendHolding, type DueDividend, type ExpectedDividend, type Instrument,
} from '@/shared';
import { useQueries } from '@tanstack/react-query';
import { useEffect, useMemo, useRef, useState } from 'react';
import { api } from '../../api/client.ts';
import { usePortfolioDividends, usePortfolioSplits } from '../../api/hooks.ts';
import { CompanyLogo } from '../../components/CompanyLogo.tsx';
import { toast } from '../../components/feedback.tsx';
import { InfoTip } from '../../components/HoverInfo.tsx';
import { Icon } from '../../components/Icon.tsx';
import { TableSkeleton } from '../../components/Skeleton.tsx';
import { useAccountPref } from '../../lib/accountPrefs.ts';
import { money, qty, share, shortMoney } from '../../lib/format.ts';
import { LOCALE } from '../../lib/locale.ts';
import { isPrivate } from '../../lib/privacy.ts';
import { MOBILE, useMedia, usePrinting } from '../../lib/useMedia.ts';
import { useEur } from './useEur.ts';
import type { CarteraModel } from './model.ts';
import type { OperationDraft } from './OperationDialog.tsx';
import { DataBar, SortTable, type Column } from './SortTable.tsx';

const TAX = 0.19;
/** Meses del calendario a la vista; el resto, con un botón. */
const SHOWN_MONTHS = 4;
/** Dividendos por apuntar a la vista; el resto, con un botón. */
const SHOWN_DUE = 3;
const NOTHING: string[] = [];
const isList = (v: unknown) => Array.isArray(v) && v.every((k) => typeof k === 'string');
const monthName = (month: string, format: 'short' | 'long') =>
  new Date(`${month}-15T12:00:00`).toLocaleDateString(LOCALE, { month: format }).replace('.', '').replace(/^sept$/, 'sep');
const monthTitle = (month: string) => `${monthName(month, 'long')} de ${month.slice(0, 4)}`;
const dayLabel = (date: string) => new Date(`${date}T12:00:00`).toLocaleDateString(LOCALE, { day: 'numeric', month: 'short' }).replace('.', '').replace(/sept$/, 'sep');
const DEFAULT_SORT = { id: 'year', dir: 'desc' } as const;

function Figure({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <div className="hl-cell">
      <p className="hl-label">{label}</p>
      <p className="hl-figure num">{value} {sub && <small>{sub}</small>}</p>
    </div>
  );
}

function Payment({ e, inst, onOpen }: { e: ExpectedDividend; inst?: Instrument | null; onOpen: (ticker: string) => void }) {
  const eur = useEur();
  return (
    <li>
      <button type="button" className="dividend-row" onClick={() => onOpen(e.ticker)}>
        <span className="dividend-row__date num">{e.confirmed ? '' : '≈ '}{dayLabel(e.date)}</span>
        <span className="with-logo">
          <CompanyLogo isin={inst?.isin} symbol={inst?.symbol} name={e.name} />
          <span className="stack">
            <span className="name">{e.name}</span>
            <span className="sub">{qty(e.shares)} × {money(e.perShare, e.currency, 4)}</span>
          </span>
        </span>
        <span className="stack stack--right">
          <span className="num">{eur(e.eur)}</span>
          <span className={`sub${e.confirmed ? ' dividend-row__ok' : ''}`}>{e.confirmed ? 'Fecha anunciada' : 'Estimado'}</span>
        </span>
      </button>
    </li>
  );
}

/** Dividendos ya repartidos que faltan en el registro, sin los que se han ocultado y con su bruto en euros. */
function useDue(model: CarteraModel, full: CarteraModel, query: ReturnType<typeof usePortfolioDividends>, today: string) {
  const [hidden, setHidden] = useAccountPref<string[]>('cartera.dividendos.ocultos', NOTHING, isList);
  const all = useMemo(() => (query.data && recordsDividends(full.view.operations)
    ? dueDividends({ open: model.valuation.open, operations: model.view.operations, data: query.data, quotes: model.view.quotes, today, stale: query.isError })
    : []), [model, full.view.operations, query.data, query.isError, today]);
  const due = useMemo(() => all.filter((d) => !d.keys.some((k) => hidden.includes(k))), [all, hidden]);
  // Con un split sin apuntar (o sin saber si lo hay), las acciones y el importe pueden ir en escalas distintas.
  const splits = usePortfolioSplits(due.length > 0).data;
  // El cambio del día ex, no el de hoy. La misma consulta que hace el formulario de operaciones.
  const days = [...new Set(due.filter((d) => d.priced && d.currency !== 'EUR').map((d) => `${d.currency} ${d.date}`))].map((k) => k.split(' ') as [string, string]);
  const rates = useQueries({
    queries: days.map(([currency, date]) => ({ queryKey: ['fx', 'EUR', currency, date], queryFn: () => api.fx([currency], date, 'EUR'), staleTime: 60 * 60_000 })),
  });
  const rows = due.map((d) => {
    const rate = rates[days.findIndex(([c, date]) => c === d.currency && date === d.date)]?.data?.[d.currency];
    const members = model.ledger.byTicker.get(d.ticker)?.members ?? [d.ticker];
    return { ...d, gross: splits && !splits.some((s) => members.includes(s.ticker)) ? dueGross(d, rate) : null };
  });
  return { rows, setHidden };
}

function DueRow({ d, gross, inst, broker, index, onApply, onHide }: { d: DueDividend; gross: number | null; inst?: Instrument | null; /** El valor está en varios brókers: hay que decir cuál. */ broker: boolean; index: number; onApply: () => void; onHide: () => void }) {
  const eur = useEur();
  const what = `dividendo de ${d.name}, ${dayLabel(d.date)}${broker ? `, ${d.broker ?? 'sin bróker'}` : ''}`;
  return (
    <li className="dividend-due">
      <button type="button" className="dividend-row" data-due={index} aria-label={`Apuntar ${what}`} onClick={onApply}>
        <span className="dividend-row__date num">≈ {dayLabel(d.date)}</span>
        <span className="with-logo">
          <CompanyLogo isin={inst?.isin} symbol={inst?.symbol} name={d.name} />
          <span className="stack">
            <span className="name">{d.name}</span>
            <span className="sub">{qty(d.shares)} × {money(d.perShare, d.currency, 4)}{broker && ` · ${d.broker ?? 'Sin bróker'}`}</span>
          </span>
        </span>
        <span className="stack stack--right">
          <span className="num">{eur(gross)}</span>
          <span className="sub dividend-row__do">Apuntar</span>
        </span>
      </button>
      <button type="button" className="icon-btn" aria-label={`Ocultar ${what}`} title="Ocultar" onClick={onHide}><Icon name="close" size={16} /></button>
    </li>
  );
}

/** Lo que se espera cobrar en los próximos doce meses, por mes y por valor. */
export function DividendsView({ model, full, editing, onOpen, onApply }: {
  model: CarteraModel;
  /** Sin filtros: si se apuntan dividendos o no se mira en toda la cartera. */
  full: CarteraModel;
  /** El formulario de operaciones está abierto. */
  editing: boolean;
  onOpen: (ticker: string) => void;
  /** Abre el alta de un dividendo ya relleno. */
  onApply: (draft: OperationDraft) => void;
}) {
  const eur = useEur();
  const mobile = useMedia(MOBILE);
  const query = usePortfolioDividends();
  const today = localToday();
  const f = useMemo(() => forecastDividends(model.valuation.open, query.data ?? {}, today), [model.valuation.open, query.data, today]);
  const instOf = useMemo(() => new Map(model.valuation.open.map((r) => [r.ticker, r.instrument])), [model.valuation.open]);
  const [picked, setPicked] = useState<string | null>(null);
  const [all, setAll] = useState(false);
  const { rows: due, setHidden } = useDue(model, full, query, today);
  /** En el papel no hay «Ver más»: sale todo. */
  const printing = usePrinting();
  const [allDue, setAllDue] = useState(false);
  const dueKeys = due.map((d) => d.key).join();
  /** Fila tocada: al apuntarla u ocultarla desaparece, y el foco pasa a la que queda en su sitio o al título. */
  const touched = useRef<number | null>(null);
  useEffect(() => {
    if (touched.current == null || editing) return;
    // Dos fotogramas: al cerrarse, el formulario intenta antes devolver el foco a su fila.
    let frame = requestAnimationFrame(() => {
      frame = requestAnimationFrame(() => {
        const at = touched.current;
        if (at == null || document.activeElement !== document.body) return;
        touched.current = null;
        const list = [...document.querySelectorAll<HTMLElement>('[data-due]')];
        (list[Math.min(at, list.length - 1)] ?? document.getElementById('dividends-calendar') ?? document.getElementById('cartera-tab-dividendos'))?.focus({ preventScroll: true });
      });
    });
    return () => cancelAnimationFrame(frame);
  }, [dueKeys, allDue, editing]);
  /** Alta abierta antes de saberse el bruto: se le pasa en cuanto llegan los splits y el cambio. */
  const waiting = useRef<{ key: string; draft: OperationDraft } | null>(null);
  useEffect(() => {
    if (!editing) waiting.current = null;
    const gross = due.find((d) => d.key === waiting.current?.key)?.gross;
    if (!waiting.current || gross == null) return;
    const { draft } = waiting.current;
    waiting.current = null;
    onApply({ ...draft, gross });
  });
  // En bruto, como la previsión: así las dos cifras se pueden comparar.
  const income = useMemo(() => model.ledger.income.filter((i) => i.type === 'dividend' || i.type === 'attendance_premium'), [model.ledger]);
  const since = shiftDate(today, -365);
  const lastYear = income.reduce((s, i) => s + (i.date > since && i.date <= today ? i.grossEur : 0), 0);
  // El neto, sin comisiones ni retención en origen: es la cifra que usan el Resumen y la ficha.
  const lastYearNet = income.reduce((s, i) => s + (i.date > since && i.date <= today ? i.econEur : 0), 0);

  /** Lo cobrado se sabe por las operaciones, haya previsión o no. */
  const paid = lastYear > 0 && <section className="pcard"><div className="highlights"><Figure label="Cobrado en 12 meses, bruto" value={eur(lastYear)} sub={lastYear - lastYearNet > 0.005 ? `${eur(lastYearNet)} tras retención en origen` : undefined} /></div></section>;

  if (query.isError && !query.data)
    return (
      <div className="dividends">
        <div className="error-box" role="alert">
          No se ha podido cargar la previsión. {' '}
          <button type="button" className="btn" onClick={() => void query.refetch()}>Reintentar</button>
        </div>
        {paid}
      </div>
    );
  if (query.isPending) return <TableSkeleton />;
  const manyBrokers = (d: DueDividend) => due.some((o) => o.ticker === d.ticker && o.broker !== d.broker)
    || Object.values(model.ledger.byTicker.get(d.ticker)?.sharesByBroker ?? {}).filter((n) => n > 1e-6).length > 1;
  /** Primer grupo del calendario: lo ya repartido que falta por apuntar. Sin nada pendiente, no hay grupo. */
  const dueGroup = due.length > 0 && (
    <div>
      <h3>Por apuntar</h3>
      <ul>
        {(allDue || printing ? due : due.slice(0, SHOWN_DUE)).map((d, i) => (
          <DueRow key={d.key} d={d} gross={d.gross} inst={instOf.get(d.ticker)} broker={manyBrokers(d)} index={i}
            onApply={() => {
              touched.current = i;
              const draft: OperationDraft = { type: 'dividend', ticker: d.opTicker, broker: d.broker, date: '', gross: d.gross ?? undefined };
              waiting.current = d.gross == null ? { key: d.key, draft } : null;
              onApply(draft);
            }}
            onHide={() => {
              touched.current = i;
              setHidden((h) => [...keepHidden(h, today), ...d.keys]);
              toast(`Dividendo de ${d.name} oculto.`, {
                action: { label: 'Deshacer', group: { key: 'dividend-due', text: (n) => `${n} dividendos ocultos.` }, onClick: () => setHidden((h) => h.filter((k) => !d.keys.includes(k))) },
              });
            }} />
        ))}
      </ul>
      {!allDue && due.length > SHOWN_DUE && <button type="button" className="btn dividend-more" onClick={() => { touched.current = SHOWN_DUE; setAllDue(true); }}>Ver más</button>}
    </div>
  );
  const stale = query.isError || Object.values(query.data).some((d) => d.stale);
  if (!f.expected.length)
    return (
      <div className="dividends">
        {dueGroup && (
          <section className="pcard" aria-labelledby="dividends-calendar">
            <div className="pcard__head"><h2 id="dividends-calendar" tabIndex={-1}>Calendario</h2></div>
            <div className="dividend-calendar">{dueGroup}</div>
          </section>
        )}
        <p className="empty">{stale ? 'Ahora mismo no se pueden consultar los dividendos. Prueba dentro de un rato.' : paid ? 'No hay dividendos previstos.' : 'Ninguno de los valores que tienes ha repartido dividendo en el último año.'}</p>
        {paid}
      </div>
    );

  const { valueEur, missing } = model.valuation.summary;
  const max = Math.max(...f.months.map((m) => m.confirmedEur + m.estimatedEur), 1);
  // Trece cifras de cuatro dígitos no caben en el móvil: entonces, solo la del mes elegido.
  const crowded = mobile && max >= 1000;
  const month = f.months.find((m) => m.month === picked) ? picked : null;
  const shown = month ? f.expected.filter((e) => e.date.startsWith(month)) : f.expected;
  const groups = [...new Set(shown.map((e) => e.date.slice(0, 7)))];
  const maxYear = Math.max(...f.holdings.map((h) => h.yearEur));

  const columns: Column<DividendHolding>[] = [
    {
      id: 'name', label: 'Valor', sort: (h) => h.row.name.toLowerCase(),
      cell: (h) => (
        <span className="with-logo">
          <CompanyLogo isin={h.row.instrument?.isin ?? null} symbol={h.row.instrument?.symbol ?? null} name={h.row.name} />
          <span className="stack">
            <button type="button" className="name name-btn" onClick={(ev) => { ev.stopPropagation(); onOpen(h.row.ticker); }}>{h.row.name}</button>
            <span className="sub"><span className="ticker">{h.row.ticker}</span> · <span style={{ whiteSpace: 'nowrap' }}>{h.payments === 1 ? '1 pago' : `${h.payments} pagos`}{mobile ? '' : ' al año'}</span></span>
          </span>
        </span>
      ),
    },
    { id: 'next', label: 'Próximo', align: 'right', sort: (h) => h.next?.date ?? null, cell: (h) => <span className="num">{h.next ? `${h.next.confirmed ? '' : '≈ '}${dayLabel(h.next.date)}` : '–'}</span> },
    {
      id: 'year', label: '12 meses', align: 'right', sort: (h) => h.yearEur,
      cell: (h) => <DataBar value={h.yearEur} max={maxYear}><span className="num">{h.row.fxRate ? eur(h.yearEur) : '–'}</span></DataBar>,
      total: <span className="num">{eur(f.totalEur)}</span>,
    },
    { id: 'yield', label: 'Rentab.', align: 'right', title: 'Dividendo de doce meses sobre el valor de hoy', sort: (h) => h.yield, cell: (h) => <span className="num">{share(h.yield)}</span> },
    { id: 'cost', label: 'Sobre coste', align: 'right', title: 'Dividendo de doce meses sobre lo que te costaron las acciones', sort: (h) => h.yieldOnCost, cell: (h) => <span className="num">{share(h.yieldOnCost)}</span> },
  ];

  return (
    <div className="dividends">
      <section className="pcard" aria-labelledby="dividends-title">
        <div className="pcard__head">
          <h2 id="dividends-title">Lo que esperas cobrar</h2>
          <InfoTip label="Cómo se calcula la previsión">
            Repite un año después los dividendos del último año, con las acciones que tienes hoy y al cambio de hoy. Son importes brutos y
            la empresa puede subirlos, bajarlos o quitarlos. La fecha es la ex-dividendo: necesitas las acciones el día anterior y el dinero
            llega unos días o semanas después. En el Resumen, lo cobrado va sin comisiones ni retención en origen.
          </InfoTip>
        </div>
        <div className="highlights">
          <Figure label="Próximos 12 meses, bruto" value={eur(f.totalEur)} sub={`≈ ${mobile ? shortMoney(f.totalEur * (1 - TAX), { cents: 0 }) : money(f.totalEur * (1 - TAX), 'EUR', 0)} tras el 19 %`} />
          <Figure label="Media al mes" value={eur(f.totalEur / 12)} />
          <Figure label="Rentabilidad de la cartera" value={share(missing.length || !valueEur ? null : f.totalEur / valueEur, 2)} />
          <Figure label="Cobrado en 12 meses, bruto" value={eur(lastYear)} sub={lastYear - lastYearNet > 0.005 ? `${eur(lastYearNet)} tras retención en origen` : undefined} />
        </div>
        <div className="dividend-months" role="group" aria-label="Previsión por mes">
          {f.months.map((m) => {
            const total = m.confirmedEur + m.estimatedEur;
            return (
              <button key={m.month} type="button" disabled={!total} aria-pressed={month === m.month}
                aria-label={`${monthTitle(m.month)}: ${money(total, 'EUR', 2)}`} title={`${monthTitle(m.month)}: ${money(total, 'EUR', 2)}`}
                onClick={() => setPicked(month === m.month ? null : m.month)}>
                <span className="dividend-months__value num">{total && !isPrivate() && (!crowded || month === m.month) ? Math.round(total).toLocaleString(LOCALE) : ''}</span>
                <span className="dividend-months__bar" aria-hidden>
                  <i className="is-estimated" style={{ height: `${(m.estimatedEur / max) * 100}%` }} />
                  <i style={{ height: `${(m.confirmedEur / max) * 100}%` }} />
                </span>
                <span className="dividend-months__name">{monthName(m.month, 'short')[0]}<i>{monthName(m.month, 'short').slice(1)}</i></span>
              </button>
            );
          })}
        </div>
        <p className="dividend-legend muted small"><span><i /> Fecha anunciada</span><span><i className="is-estimated" /> Estimado</span></p>
        {f.missingFx.length > 0 && <p className="muted small">Falta el cambio de divisa de {f.missingFx.join(', ')}: no suman.</p>}
        {stale && <p className="muted small">Algunos dividendos no se han podido poner al día: la previsión puede estar incompleta.{query.isError && <> <button type="button" className="link-btn" onClick={() => void query.refetch()}>Reintentar</button></>}</p>}
      </section>

      <section className="pcard" aria-labelledby="dividends-calendar">
        <div className="pcard__head">
          <h2 id="dividends-calendar" tabIndex={-1}>Calendario</h2>
          {month && <button type="button" className="btn btn--ghost btn--small" onClick={() => setPicked(null)}>Ver todos los meses</button>}
        </div>
        <div className="dividend-calendar">
          {!month && dueGroup}
          {(all || printing ? groups : groups.slice(0, SHOWN_MONTHS)).map((g) => (
            <div key={g}>
              <h3>{monthTitle(g)}</h3>
              <ul>{shown.filter((e) => e.date.startsWith(g)).map((e) => <Payment key={`${e.ticker}-${e.date}`} e={e} inst={instOf.get(e.ticker)} onOpen={onOpen} />)}</ul>
            </div>
          ))}
        </div>
        {!all && groups.length > SHOWN_MONTHS && (
          <button type="button" className="btn dividend-more" onClick={() => setAll(true)}>Ver los 12 meses</button>
        )}
      </section>

      <section aria-label="Dividendos por valor">
        <h2 className="dividends__h">Por valor</h2>
        <SortTable rows={f.holdings} columns={columns} rowKey={(h) => h.row.ticker} storageKey="watchlist.cartera.orden.dividendos"
          defaultSort={DEFAULT_SORT} onRowClick={(h) => onOpen(h.row.ticker)} className="cartera-compact cartera-dividends" />
      </section>
    </div>
  );
}
