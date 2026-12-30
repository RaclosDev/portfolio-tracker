import type { SymbolSearchResult } from '@/shared';
import { useQuery } from '@tanstack/react-query';
import { Fragment, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { api } from '../../api/client.ts';
import { CompanyLogo } from '../../components/CompanyLogo.tsx';
import { useDebounced } from '../../lib/useDebounced.ts';
import { fromGoogle } from '../../lib/googleTicker.ts';
import { useRecentSymbols } from '../../lib/recentSymbols.ts';
import { Icon } from '../../components/Icon.tsx';
import { ChartIcon } from './chartIcons.tsx';
import { BarMenu, MenuRow } from './chart/controls.tsx';
import { useModalFocus } from './chart/useModalFocus.ts';
import { tabKeys } from './chart/keyNav.ts';

/** Tipos de la búsqueda con su nombre, como las pestañas de TradingView. */
const TYPES: [string, string, string[]][] = [
  ['all', 'Todos', []],
  ['stock', 'Acciones', ['EQUITY']],
  ['fund', 'Fondos', ['FUND', 'MUTUALFUND']],
  ['etf', 'ETF', ['ETF']],
  ['index', 'Índices', ['INDEX']],
];
const TYPE_NAME: Record<string, string> = {
  EQUITY: 'Acción', ETF: 'ETF', FUND: 'Fondo', MUTUALFUND: 'Fondo', INDEX: 'Índice', CURRENCY: 'Divisa', CRYPTOCURRENCY: 'Cripto',
};

export interface SearchExtra {
  /** Fila fija (los índices de referencia para comparar) que sale con el buscador vacío. */
  symbol: string;
  name: string;
  note?: string;
}

interface Props {
  title: string;
  /** Al elegir una fila; `alt` es la opción del «⋯» del modo comparar («Nueva escala» o «Escala en %»). */
  onPick: (r: SymbolSearchResult, alt?: boolean) => void;
  onClose: () => void;
  /** Comparar: cada fila trae su «⋯» con la escala, y la ventana sigue abierta. */
  compare?: boolean;
  /** Grupos de filas que salen con el buscador vacío, antes de los recientes. */
  groups?: { title: string; items: SearchExtra[] }[];
  /** Símbolos ya añadidos (se marcan). */
  added?: string[];
  /** Comparar: los añadidos que van con su propia escala (su opción pasa a «Escala en %»). */
  overlaid?: string[];
  /** Símbolo que no se ofrece (el del propio gráfico al comparar). */
  exclude?: string;
  initial?: string;
}

/**
 * Búsqueda de símbolos como la de TradingView: ventana centrada con el buscador, pestañas por tipo y la lista con
 * logo, símbolo, nombre y bolsa. Sirve para cambiar de valor y para comparar.
 */
export function SymbolSearchModal({ title, onPick, onClose, compare, groups = [], added = [], overlaid = [], exclude, initial = '' }: Props) {
  const [q, setQ] = useState(initial);
  const [type, setType] = useState('all');
  const boxRef = useRef<HTMLDivElement>(null);
  const host = useModalFocus(boxRef, onClose);
  const typed = useDebounced(fromGoogle(q.trim()), 250);
  const search = useQuery({
    queryKey: ['market-search', typed],
    queryFn: () => api.search(typed),
    enabled: typed.length >= 2,
    staleTime: 60_000,
  });
  const recent = useRecentSymbols();
  const types = TYPES.find(([id]) => id === type)![2];
  const fits = (r: SymbolSearchResult) => r.symbol !== exclude && (!types.length || (r.type != null && types.includes(r.type.toUpperCase())));
  const results = typed.length >= 2 ? (search.data ?? []).filter(fits) : [];
  const empty = typed.length < 2;
  const row = (r: SymbolSearchResult, key: string) => {
    const on = added.includes(r.symbol);
    return (
      <div key={key} className="xp-sym__row" role="option" aria-selected={on}>
        <button type="button" className="xp-sym__main" onClick={() => onPick(r)} title={compare && on ? 'Quitar de la comparación' : undefined}>
          <CompanyLogo isin={r.isin} symbol={r.symbol} name={r.name} size={24} />
          <b className="xp-sym__code">{r.symbol}</b>
          <span className="xp-sym__name">{r.name}</span>
          <small className="xp-sym__meta">{[r.type ? TYPE_NAME[r.type.toUpperCase()] ?? r.type : null, r.exchange].filter(Boolean).join(' · ')}</small>
          {on && <small className="xp-sym__on">✓</small>}
        </button>
        {compare && (
          <BarMenu label={`Más opciones de ${r.name}`} className="xp-sym__alt" minWidth={160} trigger={<Icon name="more" size={20} />}>
            {(pick) => <MenuRow label={overlaid.includes(r.symbol) ? 'Escala en %' : 'Nueva escala'} onClick={() => pick(() => onPick(r, true))} />}
          </BarMenu>
        )}
      </div>
    );
  };
  return createPortal(
    <div className="xp-indmodal__backdrop" onPointerDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div
        className="xp-indmodal xp-sym"
        ref={boxRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-label={title}
        onKeyDown={(e) => {
          if (e.key !== 'Escape') return;
          e.preventDefault(); // dentro de la ficha (un <dialog>), que no la cierre también
          e.stopPropagation();
          if (q) setQ('');
          else onClose();
        }}
      >
        <header className="xp-indmodal__head">
          <strong>{title}</strong>
          <button type="button" className="xp-indmodal__x" aria-label="Cerrar" title="Cerrar" onClick={onClose}><ChartIcon name="close" /></button>
        </header>
        <div className="xp-indmodal__search">
          <ChartIcon name="search" />
          <input
            type="search"
            placeholder="Símbolo, nombre o ISIN"
            aria-label="Buscar símbolo"
            value={q}
            autoFocus={!matchMedia('(pointer: coarse)').matches}
            onChange={(e) => setQ(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter' && results[0]) onPick(results[0]);
            }}
          />
        </div>
        <div className="xp-sym__types" role="tablist" aria-label="Tipo" onKeyDown={tabKeys(TYPES.map(([id]) => id), type, setType)}>
          {TYPES.map(([id, label]) => (
            <button key={id} type="button" role="tab" aria-selected={type === id} tabIndex={type === id ? 0 : -1} className={type === id ? 'on' : ''} onClick={() => setType(id)}>{label}</button>
          ))}
        </div>
        <div className="xp-indmodal__list" role="listbox" aria-label="Resultados">
          {empty ? (
            <>
              {groups.filter((g) => g.items.length).map((g) => (
                <Fragment key={g.title}>
                  <div className="xp-indmodal__listhead"><span>{g.title}</span></div>
                  {g.items.map((s) => row({ symbol: s.symbol, name: s.note ? `${s.name} · ${s.note}` : s.name, exchange: null, type: null }, `${g.title}:${s.symbol}`))}
                </Fragment>
              ))}
              {recent.filter(fits).length > 0 && <div className="xp-indmodal__listhead"><span>Buscados recientemente</span></div>}
              {recent.filter(fits).map((r) => row(r, `r:${r.symbol}`))}
              {!groups.some((g) => g.items.length) && !recent.length && <p className="xp-indmodal__empty">Escribe al menos dos letras.</p>}
            </>
          ) : search.isLoading ? (
            <p className="xp-indmodal__empty">Buscando…</p>
          ) : results.length ? (
            results.map((r) => row(r, `q:${r.symbol}`))
          ) : (
            <p className="xp-indmodal__empty">{search.isError ? 'No se ha podido buscar. Prueba otra vez.' : `Nada con «${typed}».`}</p>
          )}
        </div>
      </div>
    </div>,
    host,
  );
}
