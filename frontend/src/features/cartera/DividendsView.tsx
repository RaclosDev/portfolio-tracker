import { forecastDividends, localToday, shiftDate, type DividendHolding, type ExpectedDividend } from '@/shared';
import { useMemo, useState } from 'react';
import { usePortfolioDividends } from '../../api/hooks.ts';
import { CompanyLogo } from '../../components/CompanyLogo.tsx';
import { errorText } from '../../components/feedback.tsx';
import { InfoTip } from '../../components/HoverInfo.tsx';
import { TableSkeleton } from '../../components/Skeleton.tsx';
import { money, qty, share } from '../../lib/format.ts';
import { LOCALE } from '../../lib/locale.ts';
import type { CarteraModel } from './model.ts';
import { DataBar, SortTable, type Column } from './SortTable.tsx';

const TAX = 0.19;
/** Meses del calendario a la vista; el resto, con un botón. */
const SHOWN_MONTHS = 4;
const monthName = (month: string, format: 'short' | 'long') =>
  new Date(`${month}-15T12:00:00`).toLocaleDateString(LOCALE, { month: format }).replace('.', '');
const monthTitle = (month: string) => `${monthName(month, 'long')} de ${month.slice(0, 4)}`;
const dayLabel = (date: string) => new Date(`${date}T12:00:00`).toLocaleDateString(LOCALE, { day: 'numeric', month: 'short' }).replace('.', '');
const DEFAULT_SORT = { id: 'year', dir: 'desc' } as const;

function Figure({ label, value, sub }: { label: string; value: string; sub?: string }) {
  return (
    <div className="hl-cell">
      <p className="hl-label">{label}</p>
      <p className="hl-figure num">{value} {sub && <small>{sub}</small>}</p>
    </div>
  );
}

function Payment({ e, onOpen }: { e: ExpectedDividend; onOpen: (ticker: string) => void }) {
  return (
    <li>
      <button type="button" className="dividend-row" onClick={() => onOpen(e.ticker)}>
        <span className="dividend-row__date num">{e.confirmed ? '' : '≈ '}{dayLabel(e.date)}</span>
        <span className="stack">
          <span className="name">{e.name}</span>
          <span className="sub">{qty(e.shares)} × {money(e.perShare, e.currency, 4)}</span>
        </span>
        <span className="stack stack--right">
          <span className="num">{money(e.eur, 'EUR', 2)}</span>
          <span className={`sub${e.confirmed ? ' dividend-row__ok' : ''}`}>{e.confirmed ? 'Fecha anunciada' : 'Estimado'}</span>
        </span>
      </button>
    </li>
  );
}

/** Lo que se espera cobrar en los próximos doce meses, por mes y por valor. */
export function DividendsView({ model, onOpen }: { model: CarteraModel; onOpen: (ticker: string) => void }) {
  const query = usePortfolioDividends();
  const today = localToday();
  const f = useMemo(() => forecastDividends(model.valuation.open, query.data ?? {}, today), [model.valuation.open, query.data, today]);
  const [picked, setPicked] = useState<string | null>(null);
  const [all, setAll] = useState(false);
  const year = today.slice(0, 4);
  // En bruto, como la previsión: así las dos cifras se pueden comparar.
  const income = useMemo(() => model.ledger.income.filter((i) => i.type === 'dividend' || i.type === 'attendance_premium'), [model.ledger]);
  const since = shiftDate(today, -365);
  const lastYear = income.reduce((s, i) => s + (i.date > since && i.date <= today ? i.grossEur : 0), 0);
  const thisYear = income.reduce((s, i) => s + (i.date.startsWith(year) ? i.grossEur : 0), 0);
  const restOfYear = f.expected.reduce((s, e) => s + (e.date.startsWith(year) ? (e.eur ?? 0) : 0), 0);

  if (query.isError && !query.data)
    return (
      <div className="error-box" role="alert">
        No se han podido cargar los dividendos. {errorText(query.error, 'Vuelve a intentarlo en un momento.')}{' '}
        <button type="button" className="btn" onClick={() => void query.refetch()}>Reintentar</button>
      </div>
    );
  if (query.isPending) return <TableSkeleton />;
  const stale = Object.values(query.data).some((d) => d.stale);
  if (!f.expected.length)
    return <p className="empty">{stale ? 'Ahora mismo no se pueden consultar los dividendos. Prueba dentro de un rato.' : 'Ninguno de los valores que tienes ha repartido dividendo en el último año.'}</p>;

  const { valueEur, missing } = model.valuation.summary;
  const max = Math.max(...f.months.map((m) => m.confirmedEur + m.estimatedEur), 1);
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
            <span className="sub"><span className="ticker">{h.row.ticker}</span> {h.payments === 1 ? '1 pago' : `${h.payments} pagos`} al año</span>
          </span>
        </span>
      ),
    },
    { id: 'next', label: 'Próximo', align: 'right', sort: (h) => h.next?.date ?? null, cell: (h) => <span className="num">{h.next ? `${h.next.confirmed ? '' : '≈ '}${dayLabel(h.next.date)}` : '–'}</span> },
    {
      id: 'year', label: '12 meses', align: 'right', sort: (h) => h.yearEur,
      cell: (h) => <DataBar value={h.yearEur} max={maxYear}><span className="num">{h.row.fxRate ? money(h.yearEur, 'EUR', 2) : '–'}</span></DataBar>,
      total: <span className="num">{money(f.totalEur, 'EUR', 2)}</span>,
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
            llega unos días o semanas después.
          </InfoTip>
        </div>
        <div className="highlights">
          <Figure label="Próximos 12 meses, bruto" value={money(f.totalEur, 'EUR', 2)} sub={`≈ ${money(f.totalEur * (1 - TAX), 'EUR', 0)} tras el 19 %`} />
          <Figure label="Media al mes" value={money(f.totalEur / 12, 'EUR', 2)} />
          <Figure label="Rentabilidad de la cartera" value={share(missing.length || !valueEur ? null : f.totalEur / valueEur, 2)} />
          <Figure label="Cobrado en 12 meses, bruto" value={money(lastYear, 'EUR', 2)} />
        </div>
        <p className="muted small">
          En {year} llevas cobrados {money(thisYear, 'EUR', 2)}{restOfYear > 0 ? ` y quedan por llegar unos ${money(restOfYear, 'EUR', 2)}` : ''}.
        </p>
        <div className="dividend-months" role="group" aria-label="Previsión por mes">
          {f.months.map((m) => {
            const total = m.confirmedEur + m.estimatedEur;
            return (
              <button key={m.month} type="button" disabled={!total} aria-pressed={month === m.month}
                aria-label={`${monthTitle(m.month)}: ${money(total, 'EUR', 2)}`} title={`${monthTitle(m.month)}: ${money(total, 'EUR', 2)}`}
                onClick={() => setPicked(month === m.month ? null : m.month)}>
                <span className="dividend-months__value num">{total ? Math.round(total).toLocaleString(LOCALE) : ''}</span>
                <span className="dividend-months__bar" aria-hidden>
                  <i className="is-estimated" style={{ height: `${(m.estimatedEur / max) * 100}%` }} />
                  <i style={{ height: `${(m.confirmedEur / max) * 100}%` }} />
                </span>
                <span className="dividend-months__name">{monthName(m.month, 'short')}</span>
              </button>
            );
          })}
        </div>
        <p className="dividend-legend muted small"><i /> Fecha anunciada <i className="is-estimated" /> Estimado. Importes en euros; pulsa un mes para ver sus pagos.</p>
        {f.missingFx.length > 0 && <p className="muted small">Falta el cambio de divisa de {f.missingFx.join(', ')}: no suman.</p>}
        {stale && <p className="muted small">Algunos dividendos no se han podido poner al día: la previsión puede estar incompleta.</p>}
      </section>

      <section className="pcard" aria-labelledby="dividends-calendar">
        <div className="pcard__head">
          <h2 id="dividends-calendar">Calendario</h2>
          {month && <button type="button" className="btn btn--ghost btn--small" onClick={() => setPicked(null)}>Ver todos los meses</button>}
        </div>
        <div className="dividend-calendar">
          {(all ? groups : groups.slice(0, SHOWN_MONTHS)).map((g) => (
            <div key={g}>
              <h3>{monthTitle(g)}</h3>
              <ul>{shown.filter((e) => e.date.startsWith(g)).map((e) => <Payment key={`${e.ticker}-${e.date}`} e={e} onOpen={onOpen} />)}</ul>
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
