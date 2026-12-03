import type { PortfolioHistoryPoint } from '@/shared';
import { useQuery } from '@tanstack/react-query';
import { useEffect, useMemo, useRef, useState, type PointerEvent } from 'react';
import { api } from '../../api/client.ts';
import { toast } from '../../components/feedback.tsx';
import { canShareFiles, composeImage, shareImage, svgToCanvas } from '../../lib/shareImage.ts';
import { BENCHMARKS } from '../watchlist/benchmarks.ts';
import { candlesQuery } from '../watchlist/candlesQueries.ts';
import { adjustForDividends } from '../watchlist/dividendAdjust.ts';
import { timeWeighted } from './twr.ts';

const H = 200;
const M = { left: 52, right: 12, top: 12, bottom: 26 };
const KEY = 'watchlist.evolucion.indice';
const dateLabel = (date: string) => new Date(`${date}T12:00:00Z`).toLocaleDateString('es-ES');
const pct = (v: number | null | undefined) =>
  v == null ? '—' : `${v >= 0 ? '+' : ''}${(v * 100).toLocaleString('es-ES', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} %`;
const NO_DIVIDENDS: { date: string; amount: number }[] = [];

/**
 * Tu cartera frente a un índice, en % desde el primer día del periodo. La cartera va con rentabilidad ponderada por
 * tiempo (no la mueven tus compras ni ventas) y el índice, con dividendos: así se pueden comparar.
 */
export function TwrChart({ points }: { points: PortfolioHistoryPoint[] }) {
  const [symbol, setSymbol] = useState(() => {
    const saved = localStorage.getItem(KEY);
    return BENCHMARKS.some((b) => b.symbol === saved) ? saved! : BENCHMARKS[0]!.symbol;
  });
  const pick = (s: string) => {
    localStorage.setItem(KEY, s);
    setSymbol(s);
  };
  const bench = BENCHMARKS.find((b) => b.symbol === symbol)!;
  const candles = useQuery({ ...candlesQuery(symbol), refetchInterval: false });
  const dividends = useQuery({ queryKey: ['dividends', symbol], queryFn: () => api.dividends(symbol), staleTime: 6 * 3_600_000, retry: false });

  const mine = useMemo(() => timeWeighted(points), [points]);
  const index = useMemo(() => {
    const raw = candles.data?.candles;
    if (!raw?.length || !points.length) return points.map(() => null);
    const adj = adjustForDividends(raw, dividends.data?.dividends ?? NO_DIVIDENDS);
    // Cierre del índice en cada fecha (el último hasta ese día) y base el día anterior al periodo.
    let j = 0;
    const closeOn = (date: string) => {
      while (j + 1 < adj.length && adj[j + 1]!.t.slice(0, 10) <= date) j++;
      return adj[j]!.t.slice(0, 10) <= date ? adj[j]!.c : null;
    };
    const firstDay = points[0]!.date;
    const baseIdx = adj.findIndex((c) => c.t.slice(0, 10) >= firstDay);
    const base = baseIdx > 0 ? adj[baseIdx - 1]!.c : adj[0]!.c;
    return points.map((p) => {
      const c = closeOn(p.date);
      return c == null ? null : c / base - 1;
    });
  }, [candles.data, dividends.data, points]);

  const box = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(720);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    const ro = new ResizeObserver(([e]) => e && setWidth(Math.max(260, e.contentRect.width)));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const [hover, setHover] = useState<number | null>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const [shareable] = useState(canShareFiles);

  const values = [...mine, ...index].filter((v): v is number => v != null);
  const min = Math.min(0, ...values);
  const max = Math.max(0, ...values);
  const pad = (max - min || 0.1) * 0.1;
  const lo = min - pad;
  const hi = max + pad;
  const x = (i: number) => M.left + (i / Math.max(1, points.length - 1)) * (width - M.left - M.right);
  const y = (v: number) => M.top + ((hi - v) / (hi - lo)) * (H - M.top - M.bottom);
  const path = (s: (number | null)[]) => {
    let on = false;
    return s.map((v, i) => {
      if (v == null) { on = false; return ''; }
      const cmd = on ? 'L' : 'M';
      on = true;
      return `${cmd}${x(i).toFixed(1)},${y(v).toFixed(1)}`;
    }).join(' ');
  };
  const ticks = [0, 1, 2, 3].map((n) => lo + ((hi - lo) * n) / 3);
  const i = hover ?? points.length - 1;
  const at = (e: PointerEvent<SVGSVGElement>) => {
    const m = e.currentTarget.getScreenCTM();
    if (!m) return null;
    const px = new DOMPoint(e.clientX, e.clientY).matrixTransform(m.inverse()).x;
    return Math.max(0, Math.min(points.length - 1, Math.round(((px - M.left) / (width - M.left - M.right)) * (points.length - 1))));
  };
  /** Diferencia con el índice, en puntos porcentuales: lo que se gana o se pierde frente a él. */
  const gap = (k: number) => (mine[k] != null && index[k] != null ? mine[k]! - index[k]! : null);
  const pp = (v: number | null) =>
    v == null ? '—' : `${v >= 0 ? '+' : ''}${(v * 100).toLocaleString('es-ES', { minimumFractionDigits: 2, maximumFractionDigits: 2 })} p.p.`;
  /** Imagen de la comparación con su título y el periodo (sin importes: solo porcentajes). */
  const share = async () => {
    const svg = svgRef.current;
    if (!svg) return;
    const scale = Math.max(2, window.devicePixelRatio || 1);
    const body = await svgToCanvas(svg, scale);
    if (!body) return void toast('No se ha podido hacer la imagen', { kind: 'error' });
    const css = getComputedStyle(box.current ?? document.documentElement);
    const color = (v: string, fb: string) => css.getPropertyValue(v).trim() || fb;
    const last = points.length - 1;
    const canvas = composeImage({
      body,
      scale,
      background: color('--surface', '#fff'),
      font: css.fontFamily,
      title: [
        { text: `Tu cartera ${pct(mine[last])} · ${bench.name} ${pct(index[last])} (${pp(gap(last))})`, color: color('--text', '#000'), weight: 650 },
        { text: `Del ${dateLabel(points[0]!.date)} al ${dateLabel(points[last]!.date)}`, color: color('--text-2', '#666') },
      ],
      footer: { text: `Cartera ponderada por tiempo; ${bench.name} con dividendos`, color: color('--text-2', '#666') },
    });
    if (!canvas) return;
    const how = await shareImage(canvas, `cartera-vs-indice-${points[last]!.date}.png`, 'Mi cartera frente al índice');
    if (how === 'downloaded') toast('Imagen descargada');
  };
  if (!points.length) return <p className="chart-empty muted">No hay fechas en este periodo.</p>;

  return (
    <div className="portfolio-history twr" ref={box}>
      <div className="twr__pick segmented segmented--small" role="group" aria-label="Índice con el que comparar">
        {BENCHMARKS.map((b) => (
          <button key={b.symbol} type="button" className={b.symbol === symbol ? 'on' : undefined} aria-pressed={b.symbol === symbol} title={b.hint} onClick={() => pick(b.symbol)}>
            {b.name}
          </button>
        ))}
      </div>
      <div className="portfolio-history__readout">
        <div><span className="muted small">Tu cartera</span><strong className={`num delta ${(mine[i] ?? 0) >= 0 ? 'up' : 'down'}`}>{pct(mine[i])}</strong></div>
        <div><span className="muted small">{bench.name}</span><strong className="num twr__bench">{candles.isPending ? '…' : pct(index[i])}</strong></div>
        <div><span className="muted small">Diferencia</span><strong className={`num delta ${(gap(i) ?? 0) >= 0 ? 'up' : 'down'}`}>{candles.isPending ? '…' : pp(gap(i))}</strong></div>
        <div className="portfolio-history__asof"><span className="muted small">Hasta el {dateLabel(points[i]!.date)}</span></div>
      </div>
      <button type="button" className="btn btn--ghost btn--small portfolio-history__share" onClick={() => void share()}>
        {shareable ? 'Compartir' : 'Descargar imagen'}
      </button>
      <svg ref={svgRef} className="portfolio-history__svg" viewBox={`0 0 ${width} ${H}`} role="img"
        aria-label={`Tu cartera ${pct(mine.at(-1))} frente a ${bench.name} ${pct(index.at(-1))} del ${dateLabel(points[0]!.date)} al ${dateLabel(points.at(-1)!.date)}`}
        onPointerMove={(e) => setHover(at(e))} onPointerDown={(e) => setHover(at(e))} onPointerLeave={() => setHover(null)}>
        {ticks.map((v) => (
          <g key={v}>
            <line x1={M.left} x2={width - M.right} y1={y(v)} y2={y(v)} stroke="var(--border)" />
            <text x={M.left - 8} y={y(v) + 4} textAnchor="end">{`${(v * 100).toLocaleString('es-ES', { maximumFractionDigits: 0 })} %`}</text>
          </g>
        ))}
        <line x1={M.left} x2={width - M.right} y1={y(0)} y2={y(0)} stroke="var(--text-2)" strokeDasharray="3 4" />
        <text x={x(0)} y={H - 5} textAnchor="start">{dateLabel(points[0]!.date)}</text>
        <text x={x(points.length - 1)} y={H - 5} textAnchor="end">{dateLabel(points.at(-1)!.date)}</text>
        <path d={path(index)} className="portfolio-history__line twr__line--bench" />
        <path d={path(mine)} className="portfolio-history__line" />
        <line x1={x(i)} x2={x(i)} y1={M.top} y2={H - M.bottom} stroke="var(--text-2)" strokeDasharray="3 4" />
      </svg>
      <div className="portfolio-history__legend twr__legend" aria-label="Leyenda">
        <span>Tu cartera (ponderada por tiempo)</span>
        <span>{bench.name} con dividendos</span>
      </div>
      {candles.isError && <p className="small muted">No se han podido cargar los precios de {bench.name}.</p>}
    </div>
  );
}
