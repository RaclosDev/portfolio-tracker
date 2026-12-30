import { useQuery } from '@tanstack/react-query';
import { useCallback, useEffect, useMemo, useState, type ComponentProps } from 'react';
import { createPortal } from 'react-dom';
import { api } from '../../api/client.ts';
import { useAccountPref } from '../../lib/accountPrefs.ts';
import { fromGoogle } from '../../lib/googleTicker.ts';
import { useDebounced } from '../../lib/useDebounced.ts';
import { MOBILE, useMedia } from '../../lib/useMedia.ts';
import { BENCHMARKS, type CompareWith } from './benchmarks.ts';
import { CandleChart } from './CandleChart.tsx';
import { CHART_LAYOUTS, type ChartLayout } from './chart/constants.ts';
import { ChartIcon } from './chartIcons.tsx';
import { createChartSync } from './chartSync.ts';
// Los estilos del gráfico viajan con este trozo diferido, no en la hoja inicial.
import './chart/chart.css';

const CELLS: Record<ChartLayout, number> = { '1': 1, '2': 2, '2v': 2, '3': 3, '4': 4 };
const validLayout = (v: unknown) => CHART_LAYOUTS.some((l) => l.id === v);
const validOthers = (v: unknown) =>
  Array.isArray(v) && v.length <= 3 && v.every((c) => typeof c === 'object' && c !== null && typeof c.symbol === 'string' && typeof c.name === 'string');
const DEFAULT_OTHERS: CompareWith[] = BENCHMARKS.map(({ symbol, name }) => ({ symbol, name }));

type Props = ComponentProps<typeof CandleChart>;

/**
 * Varios gráficos a la vez, como las disposiciones de TradingView. El primero es el del valor abierto; los demás
 * llevan los símbolos que se elijan en cada uno (se recuerdan en la cuenta). Comparten intervalo, tipo e indicadores
 * (como TradingView con «sincronizar intervalo») y el cursor. Con más de uno ocupa toda la ventana; en el móvil, uno.
 */
export function ChartGrid(props: Props) {
  const phone = useMedia(MOBILE);
  const [layout, setLayout] = useAccountPref<ChartLayout>('watchlist.velas.disposicion', '1', validLayout);
  const [others, setOthers] = useAccountPref<CompareWith[]>('watchlist.velas.cuadricula', DEFAULT_OTHERS, validOthers);
  const [active, setActive] = useState(0);
  const [picking, setPicking] = useState<number | null>(null);
  const sync = useMemo(() => createChartSync(), []);
  const n = phone ? 1 : CELLS[layout];
  const ctl = phone ? undefined : { value: layout, set: setLayout };

  // La página de detrás no se desplaza mientras la cuadrícula ocupa la ventana.
  useEffect(() => {
    if (n === 1) return;
    const html = document.documentElement;
    const before = html.style.overflow;
    html.style.overflow = 'hidden';
    return () => { html.style.overflow = before; };
  }, [n]);

  // Fuera de la ficha, donde quedaría por debajo de la cabecera; pero si la ficha es un diálogo, dentro de él: va en la
  // capa superior y taparía lo montado en la página.
  const [host, setHost] = useState<HTMLElement | null>(null);
  const place = useCallback((el: HTMLElement | null) => { if (el) setHost(el.closest('dialog') ?? document.body); }, []);

  if (n === 1) return <CandleChart {...props} layout={ctl} />;

  const cellSymbol = (k: number): CompareWith => others[k - 1] ?? DEFAULT_OTHERS[(k - 1) % DEFAULT_OTHERS.length]!;
  const pick = (k: number, c: CompareWith) => {
    const next = Array.from({ length: Math.max(others.length, k) }, (_, i) => others[i] ?? cellSymbol(i + 1));
    next[k - 1] = { symbol: c.symbol, name: c.name };
    setOthers(next.slice(0, 3));
    setPicking(null);
  };

  return <><span hidden ref={place} />{host && createPortal(
    <div className={`xp-grid xp-grid--l${layout}`} role="group" aria-label={`Disposición de ${n} gráficos`}>
      {Array.from({ length: n }, (_, k) => {
        const c = k === 0 ? null : cellSymbol(k);
        return (
          <div
            key={k}
            className={`xp-grid__cell${active === k ? ' is-active' : ''}`}
            onPointerDownCapture={() => setActive(k)}
            onFocusCapture={() => setActive(k)}
          >
            {c ? (
              <CandleChart key={c.symbol} symbol={c.symbol} name={c.name} lines={[]} tvSymbol={null} layout={ctl} sync={sync} onPickSymbol={() => setPicking(k)} />
            ) : (
              <CandleChart {...props} layout={ctl} sync={sync} />
            )}
            {picking === k && <SymbolPicker onPick={(s) => pick(k, s)} onClose={() => setPicking(null)} />}
          </div>
        );
      })}
    </div>,
    host,
  )}</>;
}

/** El buscador de símbolo de una celda: los índices de referencia y cualquier otro valor. */
function SymbolPicker({ onPick, onClose }: { onPick: (c: CompareWith) => void; onClose: () => void }) {
  const [q, setQ] = useState('');
  // Al cerrar, el foco vuelve al botón que lo abrió.
  const [opener] = useState(() => document.activeElement);
  useEffect(() => () => {
    if (opener instanceof HTMLElement && opener.isConnected && document.activeElement === document.body) opener.focus();
  }, [opener]);
  const typed = useDebounced(fromGoogle(q.trim()), 300);
  const searchQ = useQuery({
    queryKey: ['market-search', typed],
    queryFn: () => api.search(typed),
    enabled: typed.length >= 2,
    staleTime: 60_000,
  });
  return (
    <div className="xp-candles__panel xp-cmp xp-grid__picker" role="dialog" aria-label="Cambiar el símbolo de este gráfico" onKeyDown={(e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); onClose(); } }}>
      <div className="xp-cmp__head">
        <strong>Símbolo de este gráfico</strong>
        <button type="button" className="xp-cmp__close" aria-label="Cerrar" onClick={onClose}><ChartIcon name="close" /></button>
      </div>
      <input
        type="search"
        className="xp-ind__search"
        placeholder="Buscar valor…"
        aria-label="Buscar valor"
        autoFocus
        value={q}
        onChange={(e) => setQ(e.target.value)}
      />
      {(q.trim().length >= 2 ? (searchQ.data ?? []).slice(0, 8) : BENCHMARKS).map((r) => (
        <button key={r.symbol} type="button" className="xp-cmp__opt" onClick={() => onPick({ symbol: r.symbol, name: r.name })}>
          <span>{r.name}</span>
          <small>{r.symbol}</small>
        </button>
      ))}
    </div>
  );
}
