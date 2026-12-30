import type { Listing, SymbolSearchResult } from '@/shared';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useId, useRef, useState } from 'react';
import { api, DEMO } from '../../api/client.ts';
import { price } from '../../lib/format.ts';
import { fromGoogle } from '../../lib/googleTicker.ts';
import { useDebounced } from '../../lib/useDebounced.ts';
import { groupResults, type Company } from './groupResults.ts';
import { companyOf, myMatches } from './myMatches.ts';
import { CompanyLogo } from '../../components/CompanyLogo.tsx';
import { resultsMatchTyped } from './searchEnter.ts';

const LISTINGS_STALE = 5 * 60_000;

interface Props {
  inputId?: string;
  value: string;
  onChange: (symbol: string) => void;
  onPick: (r: SymbolSearchResult) => void;
  autoFocus?: boolean;
  placeholder?: string;
  /** Clase extra del contenedor (p. ej. el buscador de la cabecera). */
  className?: string;
  /** Sin resultados, deja usar el ticker escrito tal cual. */
  typed?: boolean;
  /** Valores buscados antes: se ofrecen al entrar en el campo vacío. */
  recent?: SymbolSearchResult[];
  /** Los que ya tienes o sigues: salen los primeros, sin esperar a la búsqueda. */
  mine?: () => SymbolSearchResult[];
  /** Id del mensaje de error del campo, si lo hay: lo marca como no válido y lo lee como su descripción. */
  errorId?: string;
}

const TYPE_LABEL: Record<string, string> = {
  EQUITY: 'Acción', ETF: 'ETF', FUND: 'Fondo', MUTUALFUND: 'Fondo', INDEX: 'Índice', CURRENCY: 'Divisa', CRYPTOCURRENCY: 'Cripto',
};
/** Yahoo da a veces el tipo legible («Equity», «Fund»); onvista y los demás, en mayúsculas. */
const typeLabel = (t: string | null) => (t ? (TYPE_LABEL[t.toUpperCase()] ?? t) : null);

/** Una fila elegible: una empresa, uno de los buscados antes, una bolsa de la empresa abierta o «volver». */
type Option =
  | { kind: 'mine'; key: string; result: SymbolSearchResult; company?: Company; more: boolean }
  | { kind: 'company'; key: string; company: Company; more: boolean }
  | { kind: 'ticker'; key: string; result: SymbolSearchResult }
  | { kind: 'listing'; key: string; listing: Listing }
  | { kind: 'typed'; key: string; result: SymbolSearchResult }
  | { kind: 'back'; key: string };

const TICKER = /^[a-z0-9][a-z0-9.^=-]{0,14}$/i;

/**
 * Campo de símbolo, como en los brókers: se busca la empresa por nombre, ticker, ISIN o WKN (una fila por empresa) y,
 * solo si cotiza en más de una bolsa, se elige en cuál seguirla. Un ticker escrito tal cual se elige directamente.
 */
export function SymbolPicker({ value, onChange, onPick, autoFocus, inputId = 'symbol', placeholder, className, recent, mine, errorId, typed }: Props) {
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const [product, setProduct] = useState<Company | null>(null);
  const text = fromGoogle(value.trim());
  const q = useDebounced(text, 300);
  const listId = useId();
  const searching = open && !product && q.length >= 2;

  const tickers = useQuery({ queryKey: ['search', q], queryFn: () => api.search(q), enabled: searching, staleTime: 5 * 60_000 });
  const products = useQuery({
    queryKey: ['instruments', q],
    queryFn: () => api.instruments(q),
    enabled: searching && q.length >= 3,
    staleTime: 10 * 60_000,
  });
  const listings = useQuery({
    queryKey: ['listings', product?.product?.isin],
    queryFn: () => api.listings(product!.product!.isin),
    enabled: open && !!product?.product,
    staleTime: LISTINGS_STALE,
  });
  const queryClient = useQueryClient();

  const listed = (isin: string) => queryClient.getQueryData<Listing[]>(['listings', isin])?.map((l) => l.symbol) ?? [];
  /** Los tickers encontrados que no salen entre las bolsas del producto. */
  const extras = (c: Company, symbols: string[]) => c.tickers.filter((t) => !symbols.includes(t.symbol));
  /** Cuántas bolsas tiene, si ya se sabe. */
  const venues = (c: Company) => {
    const known = !c.product || !!queryClient.getQueryData(['listings', c.product.isin]);
    const symbols = c.product ? listed(c.product.isin) : [];
    return known ? symbols.length + extras(c, symbols).length : null;
  };

  const own = open && !product && mine ? myMatches(text, mine()) : [];
  const companies = product ? [] : groupResults(q, tickers.data ?? [], products.data ?? [], listed);
  /** Su empresa ya se sabe por el ISIN: «Más bolsas» sale con la fila y no aparece luego bajo el dedo. */
  const mineOf = (r: SymbolSearchResult): Company | undefined => (r.isin
    ? { key: r.symbol, name: r.name, type: r.type, product: { isin: r.isin, name: r.name, type: r.type }, tickers: [r], direct: r } : undefined);
  const ofMine = own.map((r) => companyOf(r, companies, listed));

  const showRecent = !product && !value.trim() && !!recent?.length;
  const found: Option[] = showRecent
    ? recent!.map((result) => ({ kind: 'ticker' as const, key: `r:${result.symbol}`, result }))
    : product
    ? [
        { kind: 'back', key: 'back' },
        ...(listings.data ?? []).map((listing) => ({ kind: 'listing' as const, key: `l:${listing.symbol}`, listing })),
        ...extras(product, (listings.data ?? []).map((l) => l.symbol)).map((t) => ({ kind: 'listing' as const, key: `x:${t.symbol}`, listing: { ...t, currency: null, price: null, priceOnly: false } })),
      ]
    : [
        ...own.map((result, i) => {
          const company = ofMine[i] ?? mineOf(result);
          return { kind: 'mine' as const, key: `m:${result.symbol}`, result, company, more: !!result.isin || (!!company && venues(company) !== 1) };
        }),
        ...companies.filter((c) => !ofMine.includes(c)).map((company) => ({ kind: 'company' as const, key: company.key, company, more: venues(company) !== 1 })),
      ];
  const fetching = product ? listings.isFetching : tickers.isFetching || products.isFetching;
  const noResults = searching && !fetching && (tickers.isFetched || tickers.isError) && found.length === 0;
  const failed = noResults && tickers.isError;
  // Un valor que no encuentra el buscador se puede apuntar igual con su ticker.
  const options: Option[] = noResults && typed && TICKER.test(q)
    ? [{ kind: 'typed', key: 'typed', result: { symbol: q.toUpperCase(), name: q.toUpperCase(), exchange: null, type: null } }]
    : found;
  // Las bolsas tardan un par de segundos en frío: se piden ya para la empresa resaltada (o la primera), antes de elegirla.
  // Al llegar se vuelve a pintar: sabiendo sus bolsas, los tickers con otro nombre se juntan con ella.
  const [, repaint] = useState(0);
  const isinOf = (o: Option | undefined) => (o?.kind === 'company' || o?.kind === 'mine' ? o.company?.product?.isin : undefined);
  const highlightedIsin = isinOf(options[active]) ?? isinOf(options.find((o) => isinOf(o)));
  useEffect(() => {
    if (!highlightedIsin) return;
    const t = setTimeout(() => void queryClient
      .prefetchQuery({ queryKey: ['listings', highlightedIsin], queryFn: () => api.listings(highlightedIsin), staleTime: LISTINGS_STALE })
      .then(() => repaint((n) => n + 1)), 150);
    return () => clearTimeout(t);
  }, [highlightedIsin, queryClient]);
  const showList = open && (options.length > 0 || noResults);
  // Enter solo elige si la lista es la de lo que está escrito (no la de la búsqueda anterior, aún en el retraso).
  const listIsCurrent = resultsMatchTyped(text, q, { product: !!product, recent: showRecent });
  const noListings = !!product && !listings.isFetching && options.length === 1;
  // Una sola bolsa: no hay nada que elegir.
  const only = product && !listings.isFetching && options.length === 2 ? options[1] : undefined;

  /** Acaba de elegirse uno: si no vale, la lista no vuelve a salir encima del motivo. */
  const picked = useRef(false);
  const closing = useRef(0);
  const pick = (r: SymbolSearchResult) => {
    picked.current = true;
    onPick(r);
    setProduct(null);
    setOpen(false);
  };
  /** Con las flechas, la elegida siempre a la vista. */
  const moveTo = (i: number) => {
    setActive(i);
    document.getElementById(`${listId}-${i}`)?.scrollIntoView({ block: 'nearest' });
  };
  const openVenues = (c: Company) => (setProduct(c), setActive(1));
  const choose = (o: Option) => {
    if (o.kind === 'back') return (setProduct(null), setActive(0));
    if (o.kind === 'mine' || o.kind === 'ticker' || o.kind === 'typed') return pick(o.result);
    if (o.kind === 'company') {
      const { direct, product: hit } = o.company;
      if (!direct) return openVenues(o.company);
      return pick(hit && listed(hit.isin).includes(direct.symbol) ? { ...direct, isin: direct.isin ?? hit.isin } : direct);
    }
    const l = o.listing;
    const fromProduct = !!listings.data?.some((x) => x.symbol === l.symbol);
    pick({ symbol: l.symbol, name: product!.name, exchange: l.exchange, type: l.type ?? product!.type, isin: (fromProduct ? product!.product?.isin : l.isin) ?? null });
  };
  // Se ha intentado guardar sin elegir: los resultados de lo escrito vuelven a salir.
  useEffect(() => {
    if (errorId && value.trim() && !picked.current) setOpen(true);
    picked.current = false;
  }, [errorId]); // eslint-disable-line react-hooks/exhaustive-deps
  const [entered, setEntered] = useState<string | null>(null);
  const first = entered != null && entered === value && listIsCurrent ? options[0] : undefined;
  useEffect(() => {
    if (!first) return;
    setEntered(null);
    choose(first);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [first?.key]);
  useEffect(() => {
    if (only) choose(only);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [only?.key]);

  return (
    <div className={`combo${className ? ` ${className}` : ''}`}>
      <input
        id={inputId}
        role="combobox"
        aria-expanded={showList}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-invalid={errorId ? true : undefined}
        aria-describedby={errorId}
        aria-activedescendant={showList && options[active] ? `${listId}-${active}` : undefined}
        autoComplete="off"
        data-autofocus={autoFocus || undefined}
        placeholder={placeholder ?? 'Nombre, ticker, ISIN o WKN'}
        value={value}
        onChange={(e) => {
          onChange(e.target.value);
          setProduct(null);
          setOpen(true);
          setActive(0);
        }}
        onFocus={() => {
          // De vuelta enseguida: el cierre pendiente se llevaba la lista de lo que se está escribiendo.
          clearTimeout(closing.current);
          if (recent?.length && !value.trim()) { setOpen(true); setActive(0); }
        }}
        onClick={() => recent?.length && !value.trim() && setOpen(true)}
        onBlur={() => { closing.current = window.setTimeout(() => (setOpen(false), setProduct(null)), 150); }}
        onKeyDown={(e) => {
          // Escape en las bolsas vuelve a los productos; en la lista de productos, la cierra.
          if (e.key === 'Escape' && product) {
            e.stopPropagation();
            e.preventDefault();
            setProduct(null);
            setActive(0);
            return;
          }
          // La lista se abre al escribir o con la flecha: al entrar en un campo ya relleno no hay nada que elegir.
          if (!open && e.key === 'ArrowDown') return (e.preventDefault(), setOpen(true));
          // Intro antes de que lleguen los resultados: se elige el primero en cuanto estén.
          if (e.key === 'Enter' && open && !product && options[active]?.kind !== 'mine' && value.trim().length >= 2 && (!listIsCurrent || (fetching && !options.length))) {
            e.preventDefault();
            return setEntered(value);
          }
          // Con la lista ya cerrada, otro Escape vacía el buscador de la cabecera.
          if (e.key === 'Escape' && !showList && value && className?.includes('topbar')) return (e.preventDefault(), onChange(''));
          if (!showList) return;
          if (e.key === 'ArrowDown') {
            e.preventDefault();
            moveTo(Math.min(active + 1, options.length - 1));
          } else if (e.key === 'ArrowUp') {
            e.preventDefault();
            moveTo(Math.max(active - 1, 0));
          } else if (e.key === 'ArrowRight' && e.currentTarget.selectionStart === value.length) {
            const o = options[active];
            if ((o?.kind === 'company' || o?.kind === 'mine') && o.more && o.company) openVenues(o.company);
          } else if (e.key === 'Enter' && options.length) {
            e.preventDefault();
            choose(options[Math.min(active, options.length - 1)]!);
          } else if (e.key === 'Escape') {
            e.stopPropagation();
            e.preventDefault();
            setOpen(false);
          }
        }}
      />
      {fetching && <span className="combo__spinner" aria-hidden />}
      {showList && (
        <ul className="combo__list" id={listId} role="listbox" aria-label={product ? `Bolsas de ${product.name}` : 'Resultados'}>
          {options.map((o, i) => {
            const title = showRecent && i === 0 ? 'Buscados recientemente' : null;
            const row = (
              <li
                key={o.key}
                id={`${listId}-${i}`}
                role="option"
                aria-selected={i === active}
                className={`combo__row--${o.kind}${i === active ? ' active' : ''}`}
                onMouseDown={(e) => (e.preventDefault(), choose(o))}
                // Al moverse la lista bajo el ratón quieto (con las flechas) no se cambia de fila.
                onMouseMove={(e) => { if (i !== active && (e.movementX || e.movementY)) setActive(i); }}
              >
                <OptionContent option={o} product={product} onMore={openVenues} />
              </li>
            );
            return title ? [<li key={`h:${o.key}`} role="presentation" className="combo__group">{title}</li>, row] : row;
          })}
          {noResults && (
            <li role="presentation" className="combo__empty">
              {failed ? <>No se pudo buscar. <button type="button" className="link" onMouseDown={(e) => { e.preventDefault(); void tickers.refetch(); void products.refetch(); }}>Reintentar</button></> : DEMO ? 'No está en la demo. Con tu cuenta puedes buscar cualquiera.' : 'Sin resultados'}
            </li>
          )}
          {noListings && <li role="presentation" className="combo__empty">Ninguna bolsa con precio.</li>}
        </ul>
      )}
    </div>
  );
}

const info = (...parts: (string | null | undefined)[]) => <span className="sub">{parts.filter(Boolean).join(' · ')}</span>;

/** Logo de una fila: solo si ya lo tenemos. Buscar no puede salir a por el de cada resultado. */
const RowLogo = ({ name, symbol, isin }: { name: string; symbol?: string; isin?: string | null }) =>
  <CompanyLogo isin={isin} symbol={symbol} name={name} size={30} savedOnly />;

function OptionContent({ option: o, product, onMore }: { option: Option; product: Company | null; onMore: (c: Company) => void }) {
  // La fila elige el ticker; esto abre las demás bolsas sin elegirlo.
  const otherVenues = (c: Company) => <span className="combo__more combo__more--tap" onMouseDown={(e) => (e.preventDefault(), e.stopPropagation(), onMore(c))}>Más bolsas ›</span>;
  switch (o.kind) {
    case 'mine':
      return (
        <>
          <RowLogo name={o.result.name} symbol={o.result.symbol} isin={o.result.isin} />
          <span className="combo__name">{o.result.name}</span>
          {info(o.result.symbol, o.result.exchange, typeLabel(o.result.type))}
          {o.more && o.company && otherVenues(o.company)}
        </>
      );
    case 'company': {
      const c = o.company;
      const t = c.direct ?? (c.tickers.length === 1 ? c.tickers[0] : null);
      return (
        <>
          <RowLogo name={c.name} symbol={t?.symbol} isin={c.product?.isin ?? t?.isin} />
          <span className="combo__name">{c.name}</span>
          {info(t?.symbol ?? c.product?.isin, t?.exchange, typeLabel(c.type))}
          {o.more && (c.direct ? otherVenues(c) : <span className="combo__more">Bolsas ›</span>)}
        </>
      );
    }
    case 'typed':
      return <span className="combo__name">Usar «{o.result.symbol}»</span>;
    case 'ticker':
      return (
        <>
          <RowLogo name={o.result.name} symbol={o.result.symbol} isin={o.result.isin} />
          <span className="combo__name">{o.result.name}</span>
          {info(o.result.symbol, o.result.exchange, typeLabel(o.result.type))}
        </>
      );
    case 'listing':
      return (
        <>
          <span className="combo__name">{o.listing.exchange ?? 'Bolsa sin nombre'}</span>
          {info(o.listing.symbol, o.listing.priceOnly ? 'solo precio, sin gráfico' : null)}
          {o.listing.price !== null ? <span className="combo__price">{price(o.listing.price, o.listing.currency)}</span>
            : o.key.startsWith('l:') && <span className="combo__more">sin precio</span>}
        </>
      );
    case 'back':
      return <span className="combo__name">‹ {product?.name}</span>;
  }
}
