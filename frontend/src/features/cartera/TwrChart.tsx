import type { PortfolioHistoryPoint } from '@/shared';
import { useQuery } from '@tanstack/react-query';
import { useLayoutEffect, useMemo, useRef, useState, type PointerEvent } from 'react';
import { api } from '../../api/client.ts';
import { toast } from '../../components/feedback.tsx';
import { usePrinting } from '../../lib/useMedia.ts';
import { composeImage, shareImage, svgToCanvas } from '../../lib/shareImage.ts';
import { BENCHMARKS } from '../watchlist/benchmarks.ts';
import { useAccountPref } from '../../lib/accountPrefs.ts';
import { allCandlesQuery, candlesQuery } from '../watchlist/candlesQueries.ts';
import { prependOlder } from '../watchlist/chart/bars.ts';
import { adjustForDividends } from '../watchlist/dividendAdjust.ts';
import { pct as percent } from '../../lib/format.ts';
import { signed } from './model.ts';
import { niceTicks, percentLabels } from './niceTicks.ts';
import { ShareImageButton } from './ShareImageButton.tsx';
import { versusIndex } from './twr.ts';
import { axisEnds, dateLabel, NO_HISTORY, PAPER_WIDTH, rangeLabel } from './historyRange.ts';

const H = 200;
const M = { left: 52, right: 12, top: 12, bottom: 26 };
const KEY = 'watchlist.evolucion.indice';
const isBenchmark = (v: unknown) => BENCHMARKS.some((b) => b.symbol === v);
const pct = (v: number | null | undefined) => percent(v, 2);
/** El color, sobre la cifra que se ve: un 0,00 % no es ganancia ni pérdida. */
const tone = (v: number | null | undefined) => signed(v && v * 100);
/** Con la cartera en directo, el índice también se renueva: parado, la diferencia crecía sola. Como las velas del gráfico. */
const REFRESH_MS = 60_000;
const NO_DIVIDENDS: { date: string; amount: number }[] = [];

/**
 * Tu cartera frente a un índice, en % desde el primer día del periodo. La cartera va con rentabilidad ponderada por
 * tiempo (no la mueven tus compras ni ventas) y el índice, con dividendos: así se pueden comparar.
 */
export function TwrChart({ points, live, shareSlot }: {
  points: PortfolioHistoryPoint[];
  /** El último punto lleva el precio en directo. */
  live: boolean;
  shareSlot: HTMLElement | null;
}) {
  const [symbol, pick] = useAccountPref<string>(KEY, BENCHMARKS[0]!.symbol, isBenchmark);
  const bench = BENCHMARKS.find((b) => b.symbol === symbol)!;
  const candles = useQuery({ ...candlesQuery(symbol), refetchInterval: live && REFRESH_MS });
  const dividends = useQuery({ queryKey: ['dividends', symbol], queryFn: () => api.dividends(symbol), staleTime: 6 * 3_600_000, retry: false });

  const recent = candles.data?.candles;
  // Las recientes son cinco años: si el periodo empieza antes, hacen falta las de toda la historia del índice.
  const first = recent?.[0]?.t.slice(0, 10);
  const needsOlder = first != null && points.length > 0 && points[0]!.date <= first;
  const older = useQuery({ ...allCandlesQuery(symbol), enabled: needsOlder });
  const loading = candles.isPending || older.isLoading;
  const failed = !loading && (!recent?.length || (needsOlder && !older.data));
  const { mine, index } = useMemo(() => {
    const raw = prependOlder(older.data?.candles, recent ?? []);
    return versusIndex(points, raw.length ? adjustForDividends(raw, dividends.data?.dividends ?? NO_DIVIDENDS) : raw);
  }, [recent, older.data, dividends.data, points]);

  const box = useRef<HTMLDivElement>(null);
  const [measured, setWidth] = useState(720);
  const width = usePrinting() ? PAPER_WIDTH : measured;
  useLayoutEffect(() => {
    const el = box.current;
    if (!el) return;
    setWidth(Math.max(260, el.clientWidth));
    const ro = new ResizeObserver(([e]) => e && setWidth(Math.max(260, e.contentRect.width)));
    ro.observe(el);
    return () => ro.disconnect();
  }, []);
  const [hover, setHover] = useState<number | null>(null);
  const svgRef = useRef<SVGSVGElement>(null);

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
  // Como en Resultado: las etiquetas del eje usan --fs-xs.
  const labelPx = parseFloat(getComputedStyle(document.documentElement).fontSize) * 0.857;
  const ticks = niceTicks(lo, hi);
  const labels = percentLabels(ticks);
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
    v == null ? '–' : `${(v * 100).toLocaleString('es-ES', { minimumFractionDigits: 2, maximumFractionDigits: 2, signDisplay: 'exceptZero' })} p.p.`;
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
        { text: rangeLabel(points[0]!.date, points[last]!.date).replace(/^./, (c) => c.toUpperCase()), color: color('--text-2', '#666') },
      ],
      rows: [[{ text: '— Tu cartera', color: color('--accent', '#000') }, { text: `- - ${bench.name}`, color: color('--chart-3', '#000') }]],
      footer: { text: `Cartera ponderada por tiempo; ${bench.name} con dividendos`, color: color('--text-2', '#666') },
    });
    if (!canvas) return;
    const how = await shareImage(canvas, `cartera-vs-indice-${points[last]!.date}.png`, 'Mi cartera frente al índice');
    if (how === 'downloaded') toast('Imagen descargada');
  };
  const hasValues = mine.some((v) => v != null);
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
        <div><span className="muted small">Tu cartera</span><strong className={`num delta ${tone(mine[i])}`}>{pct(mine[i])}</strong></div>
        <div><span className="muted small">{bench.name}</span><strong className="num twr__bench">{loading ? '…' : pct(index[i])}</strong></div>
        <div><span className="muted small">Diferencia</span><strong className={`num delta ${tone(gap(i))}`}>{loading ? '…' : pp(gap(i))}</strong></div>
        {hover != null && <div className="portfolio-history__asof"><span className="muted small">{dateLabel(points[i]!.date)}</span></div>}
      </div>
      {hasValues && <ShareImageButton slot={shareSlot} onClick={() => void share()} />}
      {hasValues ? <svg ref={svgRef} className="portfolio-history__svg" viewBox={`0 0 ${width} ${H}`} role="img"
        aria-label={`Tu cartera ${pct(mine.at(-1))} frente a ${bench.name} ${pct(index.at(-1))} ${rangeLabel(points[0]!.date, points.at(-1)!.date)}`}
        onPointerMove={(e) => setHover(at(e))} onPointerDown={(e) => setHover(at(e))} onPointerLeave={() => setHover(null)}>
        {ticks.map((v, k) => (
          <g key={v}>
            <line x1={M.left} x2={width - M.right} y1={y(v)} y2={y(v)} stroke="var(--border)" />
            <text x={M.left - 8} y={y(v) + 4} textAnchor="end">{labels[k]}</text>
          </g>
        ))}
        <line x1={M.left} x2={width - M.right} y1={y(0)} y2={y(0)} stroke="var(--text-2)" strokeDasharray="3 4" />
        {axisEnds(points[0]!.date, points.at(-1)!.date, x(0), x(points.length - 1), labelPx).map((d) => <text key={d.anchor} x={d.x} y={H - 5} textAnchor={d.anchor}>{d.text}</text>)}
        <path d={path(index)} className="portfolio-history__line twr__line--bench" />
        <path d={path(mine)} className="portfolio-history__line" />
        <line x1={x(i)} x2={x(i)} y1={M.top} y2={H - M.bottom} stroke="var(--text-2)" strokeDasharray="3 4" />
        {index[i] != null && <circle cx={x(i)} cy={y(index[i])} r={4} fill="var(--chart-3)" />}
        {mine[i] != null && <circle cx={x(i)} cy={y(mine[i])} r={4} fill="var(--accent)" />}
      </svg> : <p className="chart-empty muted">{NO_HISTORY}</p>}
      <div className="portfolio-history__legend twr__legend" aria-label="Leyenda">
        <span>Tu cartera (ponderada por tiempo)</span>
        <span>{bench.name} con dividendos</span>
      </div>
      {failed && <p className="small muted">No se han podido cargar los precios de {bench.name}.</p>}
    </div>
  );
}
