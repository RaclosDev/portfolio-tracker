import { computeExposure, instrumentKind, type ExposurePart, type ExposureRow, type FundComposition } from '@/shared';
import { useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { usePortfolioComposition } from '../../api/hooks.ts';
import { count, money, share } from '../../lib/format.ts';
import type { CarteraModel } from './model.ts';
import { useReportFilters, type ExtraFilters } from './extraFilters.ts';
import { DIRECT, exposureSources, filterExposure, NO_FILTER, type ExposureFilter } from './exposureFilter.ts';
import { fold } from '../../lib/fold.ts';
import { useEur } from './useEur.ts';
import { NoMatch } from './NoMatch.tsx';
import { DataBar, SortTable, type Column } from './SortTable.tsx';
import { SelectMenu } from '../../components/SelectMenu.tsx';
import { TableSkeleton } from '../../components/Skeleton.tsx';
import { InfoTip } from '../../components/HoverInfo.tsx';
import { CompanyLogo } from '../../components/CompanyLogo.tsx';

function Parts({ parts, onOpen }: { parts: ExposurePart[]; onOpen: (ticker: string) => void }) {
  return (
    <span className="exposure-parts">
      {parts.map((p) => (
        <button
          key={`${p.ticker}-${p.weight ?? 'directo'}`}
          type="button"
          className="exposure-part"
          title={`${p.name}: ${money(p.eur, 'EUR', 2)}${p.weight != null ? ` (${share(p.weight)} del fondo)` : ' en directo'}`}
          onClick={(e) => {
            e.stopPropagation();
            onOpen(p.ticker);
          }}
        >
          <span className="ticker">{p.ticker}</span> <span className="num sub">{money(p.eur, 'EUR', 0)}</span>
        </button>
      ))}
    </span>
  );
}

/** De dónde sale la composición de un fondo y de cuándo es: algunas fuentes la publican con meses de retraso. */
const origin = (c: FundComposition | null | undefined) =>
  c ? `${c.source}${c.asOf ? `, a ${c.asOf.split('-').reverse().join('/')}` : ''}` : '';

/** Lo que se tiene de cada empresa sumando las acciones directas y las que llevan dentro los fondos y ETF. */
export function ExposureView({ model, onOpen, mobile, search, filterSlot, onFilters }: {
  model: CarteraModel;
  onOpen: (ticker: string) => void;
  mobile: boolean;
  search: string;
  filterSlot: HTMLElement | null;
  onFilters?: (f: ExtraFilters | null) => void;
}) {
  const euros = useEur();
  /** En el móvil, de dónde sale cada empresa se ve al tocarla. */
  const [open, setOpen] = useState<string | null>(null);
  const eur = (v: number) => <span className="num">{v ? euros(v) : '–'}</span>;
  const compositions = usePortfolioComposition(model.valuation.open.length > 0);
  const exposure = useMemo(() => computeExposure(model.valuation.open, compositions.data ?? {}, model.valuation.transit), [model.valuation.open, model.valuation.transit, compositions.data]);
  const instOf = useMemo(() => new Map([...model.valuation.open, ...model.valuation.transit].map((r) => [r.ticker, r.instrument])), [model.valuation.open, model.valuation.transit]);
  const [filter, setFilter] = useState<ExposureFilter>(NO_FILTER);
  const sources = useMemo(() => exposureSources(exposure.rows), [exposure.rows]);
  const shown = useMemo(() => filterExposure(exposure.rows, exposure.totalEur, { ...filter, q: search }), [exposure, filter, search]);
  useReportFilters(onFilters, Number(filter.repeated) + Number(filter.minEur > 0) + filter.sources.length, () => setFilter(NO_FILTER));
  const set = (patch: Partial<ExposureFilter>) => setFilter((f) => ({ ...f, ...patch }));
  const toggleSource = (id: string) =>
    set({ sources: filter.sources.includes(id) ? filter.sources.filter((s) => s !== id) : [...filter.sources, id] });
  const max = Math.max(0, ...shown.map((r) => r.totalEur));
  const sum = (f: (r: ExposureRow) => number) => shown.reduce((s, r) => s + f(r), 0);

  const columns: Column<ExposureRow>[] = [
    {
      id: 'name',
      label: 'Empresa',
      sort: (r) => r.name.toLowerCase(),
      cell: (r) => (
        <span className="with-logo">
          <CompanyLogo isin={r.isin} symbol={r.symbol} name={r.name} />
          <span className="stack">
            {mobile ? <button type="button" className="name name-btn" aria-expanded={open === r.key}>{r.name}</button> : <span className="name">{r.name}</span>}
            {(r.ticker || r.isin) && (
              <span className="sub">
                {r.ticker && <span className="ticker">{r.ticker}</span>}
                {r.isin && <span className="muted">{r.ticker && ' · '}{r.isin}</span>}
              </span>
            )}
          </span>
        </span>
      ),
    },
    { id: 'direct', label: 'En directo', align: 'right', sort: (r) => r.directEur, cell: (r) => eur(r.directEur), total: eur(sum((r) => r.directEur)) },
    {
      id: 'funds',
      label: 'Vía fondos',
      align: 'right',
      title: 'Parte que te toca por los fondos y ETF que la llevan en cartera',
      sort: (r) => r.fundsEur,
      cell: (r) => eur(r.fundsEur),
      total: eur(sum((r) => r.fundsEur)),
    },
    {
      id: 'total',
      label: 'Total',
      align: 'right',
      sort: (r) => r.totalEur,
      cell: (r) => (
        <DataBar value={r.totalEur} max={max}>
          <span className="num">{euros(r.totalEur)}</span>
        </DataBar>
      ),
      total: eur(sum((r) => r.totalEur)),
    },
    {
      id: 'weight',
      label: '% cartera',
      align: 'right',
      sort: (r) => r.weight,
      cell: (r) => <span className="num">{share(r.weight)}</span>,
      total: <span className="num">{share(exposure.totalEur ? sum((r) => r.totalEur) / exposure.totalEur : 0)}</span>,
    },
    { id: 'parts', label: 'De dónde sale', cell: (r) => <Parts parts={r.parts} onOpen={onOpen} /> },
  ];

  // Con fondos se espera a saber qué llevan: la tabla crecía y cambiaba de orden delante de los ojos.
  if (compositions.isLoading && model.valuation.open.some((h) => ['ETF', 'FUND'].includes(instrumentKind(h.instrument ?? { ticker: h.ticker, name: h.name }, h.quote?.quoteType)))) return <TableSkeleton />;
  if (!exposure.rows.length && !exposure.rest.length) return <p className="empty">No hay posiciones abiertas con precio.</p>;
  // Lo que no se desglosa también se busca por nombre; con un filtro de empresas no pinta nada.
  const needle = fold(search.trim());
  const filtering = filter.repeated || filter.minEur > 0 || filter.sources.length > 0;
  const rest = filtering ? [] : exposure.rest.filter((p) => !needle || fold(`${p.name} ${p.ticker}`).includes(needle));
  const restEur = rest.reduce((s, p) => s + p.eur, 0);
  const ofPortfolio = (eur: number) => share(exposure.totalEur ? eur / exposure.totalEur : 0);
  const countText = shown.length === exposure.rows.length ? count(shown.length, 'empresa', 'empresas') : `${shown.length} de ${exposure.rows.length} empresas`;
  const loading = compositions.isLoading ? 'Cargando la composición de los fondos…' : compositions.isError ? `No se ha podido ${compositions.data ? 'poner al día' : 'cargar'} la composición de los fondos.` : '';
  const { missing } = model.valuation.summary;
  const info = (
    <InfoTip label="Cómo se calcula la exposición">
      Suma lo que tienes en directo y lo que llevan dentro tus fondos y ETF. De la mayoría se conoce la cartera completa; de los que solo
      se conocen sus mayores posiciones, la parte «vía fondos» es un mínimo. Lo que no se desglosa (liquidez, divisas o lo que falta) queda abajo.
    </InfoTip>
  );
  const sourceChips = sources.length > 1 && (
    <div className="exposure-parts exposure-filters__sources" role="group" aria-label="Filtrar por origen">
      {sources.map((s) => (
        <button
          key={s.id}
          type="button"
          className={`exposure-part${filter.sources.includes(s.id) ? ' on' : ''}`}
          aria-pressed={filter.sources.includes(s.id)}
          title={`${s.name}: ${money(s.eur, 'EUR', 2)}. Al marcarlo, los importes son solo lo que viene de aquí.`}
          onClick={() => toggleSource(s.id)}
        >
          <span className={s.id === DIRECT ? '' : 'ticker'}>{s.label}</span> <span className="num sub">{money(s.eur, 'EUR', 0)}</span>
        </button>
      ))}
    </div>
  );
  return (
    <div className="exposure">
      {filterSlot && createPortal(<>
        <label className="exposure-filters__check" title="Empresas que tienes por dos o más vías: en directo y en fondos, o en varios fondos">
          <input type="checkbox" checked={filter.repeated} onChange={(e) => set({ repeated: e.target.checked })} /> Solo repetidas
        </label>
        <SelectMenu
          label="Importe mínimo"
          value={filter.minEur}
          onChange={(minEur) => set({ minEur })}
          options={[0, 10, 50, 100, 500, 1000].map((v) => ({ value: v, label: v ? `Desde ${money(v, 'EUR', 0)}` : 'Cualquier importe' }))}
        />
        {sourceChips && <><span className="watchlist-filter-label">De dónde sale</span>{sourceChips}</>}
      </>, filterSlot)}
      {!shown.length && !rest.length && <NoMatch search={search} />}
      {(shown.length > 0 || loading || missing.length > 0) && (
        <div className="muted small exposure__count">
          {countText}{missing.length > 0 && ` · faltan precios de ${missing.join(', ')}`}{loading && ` · ${loading}`}
          {compositions.isError && <button type="button" className="btn btn--small" onClick={() => void compositions.refetch()}>Reintentar</button>}
          {info}
        </div>
      )}
      {shown.length > 0 && <SortTable
        rows={shown}
        columns={columns}
        rowKey={(r) => r.key}
        onRowClick={mobile ? (r) => setOpen((k) => (k === r.key ? null : r.key)) : undefined}
        expanded={mobile ? (r) => (r.key === open ? <div className="exposure-open"><Parts parts={r.parts} onOpen={onOpen} /></div> : null) : undefined}
        storageKey="watchlist.cartera.orden.exposicion"
        defaultSort={{ id: 'total', dir: 'desc' }}
        className="cartera-compact cartera-exposure"
      />}
      {rest.length > 0 && (
        <>
          <h2 className="renta__h">
            Sin desglosar · {money(restEur, 'EUR', 2)}
          </h2>
          <div className="table-wrap">
            <table className="wl-table cartera-table cartera-rest">
              <thead>
                <tr>
                  <th>Fondo</th>
                  <th className="al-right">Importe</th>
                  <th className="al-right">% cartera</th>
                </tr>
              </thead>
              <tbody>
                {rest.map((p) => (
                  <tr key={`${p.ticker}${p.inTransit ? '|camino' : ''}`} className="row row--click" onClick={() => onOpen(p.ticker)}>
                    <td>
                      <span className="with-logo">
                        <CompanyLogo isin={instOf.get(p.ticker)?.isin} symbol={instOf.get(p.ticker)?.symbol} name={p.name} />
                        <span className="stack">
                          {/* La fila entera se pulsa con el ratón; el nombre es el botón que llega con el teclado. */}
                          <button type="button" className="name name-btn" onClick={(event) => {
                            event.stopPropagation();
                            onOpen(p.ticker);
                          }}>{p.name}</button>
                          <span className="sub">
                            {p.inTransit ? 'Traspaso en camino' : p.weight == null
                              ? compositions.isLoading ? 'Cargando su composición…' : 'Sin composición conocida'
                              : `${share(p.weight)} del fondo · ${origin(compositions.data?.[p.ticker])}`}
                            </span>
                      </span>
                      </span>
                    </td>
                    <td className="al-right num">{euros(p.eur)}</td>
                    <td className="al-right num">{ofPortfolio(p.eur)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      )}
    </div>
  );
}
