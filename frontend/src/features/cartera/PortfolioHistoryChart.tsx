import { axisEnds, dateLabel, NO_HISTORY, PAPER_WIDTH, rangeLabel } from './historyRange.ts';
import { compactLabels, niceTicks } from './niceTicks.ts';
import { type PortfolioHistoryPoint } from '@/shared';
import { createPortal } from 'react-dom';
import { useLayoutEffect, useMemo, useRef, useState, type PointerEvent } from 'react';
import { useMedia, usePrinting } from '../../lib/useMedia.ts';
import { isPrivate } from '../../lib/privacy.ts';
import { composeImage, shareImage, svgToCanvas } from '../../lib/shareImage.ts';
import { toast } from '../../components/feedback.tsx';
import { DateField } from '../../components/DateField.tsx';
import { ShareImageButton } from './ShareImageButton.tsx';
import { money } from '../../lib/format.ts';
import { signed } from './model.ts';

const M = { left: 62, right: 12, top: 12, bottom: 26 };
// En modo privado el eje no lleva cifras: con ellas se deduciría el total.
const tickLabel = (label: string) => (isPrivate() ? '' : `${label} €`);

export type HistoryMode = 'result' | 'value' | 'fx';

export function PortfolioHistoryChart({ points, mode, shareSlot, dateSlot }: {
  points: PortfolioHistoryPoint[]; mode: HistoryMode;
  /** Hueco de la cabecera para el botón de la imagen, y el de «Consultar fecha» cuando se han pedido las fechas. */
  shareSlot: HTMLElement | null; dateSlot: HTMLElement | null;
}) {
  const printing = usePrinting();
  const wide = useMedia('(min-width: 1024px)') && !printing;
  const compare = mode === 'fx';
  // En escritorio la tarjeta no cambia de alto entre pestañas: sin el desglose del resultado, la gráfica lo llena.
  const H = mode === 'result' || !wide ? 180 : compare ? 250 : 280;
  const field = mode === 'result' ? 'resultEur' : 'valueEur';
  const container = useRef<HTMLDivElement>(null);
  const svgRef = useRef<SVGSVGElement>(null);
  const [measured, setWidth] = useState(720);
  const width = printing ? PAPER_WIDTH : measured;
  useLayoutEffect(() => {
    const element = container.current;
    if (!element) return;
    // La medida, antes del primer pintado: con el ancho supuesto, la gráfica cambiaba de alto y todo saltaba.
    setWidth(Math.max(260, element.clientWidth));
    const observer = new ResizeObserver(([entry]) => {
      if (entry) setWidth(Math.max(260, entry.contentRect.width));
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  // La fecha fijada (campo «Consultar fecha» o clic en la gráfica) manda; pasar el ratón solo la previsualiza.
  const [pinnedDate, setPinnedDate] = useState<string | null>(null);
  const [hoverDate, setHoverDate] = useState<string | null>(null);
  const indexOf = (date: string | null) => (date == null ? -1 : points.findIndex((p) => p.date === date));
  const pinnedAt = indexOf(pinnedDate);
  const pinnedIndex = pinnedAt < 0 ? points.length - 1 : pinnedAt;
  const hoverAt = indexOf(hoverDate);
  const index = hoverAt < 0 ? pinnedIndex : hoverAt;
  const selected = points[index];
  // Las etiquetas del eje usan --fs-xs (0,857 rem): su ancho depende del tamaño de letra elegido en Ajustes.
  const labelPx = parseFloat(getComputedStyle(document.documentElement).fontSize) * 0.857;
  const geo = useMemo(() => {
    const values = points.flatMap((p) => compare ? [p.valueEur, p.constantFxEur] : [p[field]])
      .filter((n): n is number => n != null);
    const minValue = values.length ? Math.min(...values, ...(mode === 'result' ? [0] : [])) : 0;
    const maxValue = values.length ? Math.max(...values, ...(mode === 'result' ? [0] : [])) : 1;
    const pad = (maxValue - minValue || Math.abs(maxValue) * 0.1 || 1) * 0.12;
    const min = mode === 'result' ? minValue - pad : Math.max(0, minValue - pad);
    const max = maxValue + pad;
    const ticks = niceTicks(min, max);
    const labels = compactLabels(ticks);
    // Margen izquierdo: lo que ocupa la etiqueta más larga (≈0,56 em por carácter) más el hueco hasta la gráfica.
    const left = Math.max(M.left, Math.ceil(Math.max(...labels.map((label) => tickLabel(label).length)) * labelPx * 0.56) + 14);
    const x = (i: number) => left + i / Math.max(1, points.length - 1) * (width - left - M.right);
    const y = (v: number) => M.top + (max - v) / (max - min) * (H - M.top - M.bottom);
    const path = (field: 'valueEur' | 'constantFxEur' | 'resultEur') => {
      let connected = false;
      return points.map((p, i) => {
        if (p[field] == null) { connected = false; return ''; }
        const command = connected ? 'L' : 'M';
        connected = true;
        return `${command}${x(i).toFixed(2)},${y(p[field]).toFixed(2)}`;
      }).join(' ');
    };
    return { x, y, left, ticks, labels, actual: path(field), fixed: path('constantFxEur'), hasValues: values.length > 0 };
  }, [points, compare, field, mode, width, labelPx, H]);

  if (!selected) return <p className="chart-empty muted">No hay fechas en este periodo.</p>;
  const first = points[0]!;
  const middle = Math.floor((points.length - 1) / 2);
  const dateAt = (event: PointerEvent<SVGSVGElement>) => {
    const matrix = event.currentTarget.getScreenCTM();
    if (!matrix) return null;
    const x = new DOMPoint(event.clientX, event.clientY).matrixTransform(matrix.inverse()).x;
    const next = Math.round((x - geo.left) / (width - geo.left - M.right) * (points.length - 1));
    return points[Math.max(0, Math.min(points.length - 1, next))]!.date;
  };
  const hover = (event: PointerEvent<SVGSVGElement>) => setHoverDate(dateAt(event));
  const title = mode === 'result' ? 'Ganancia / pérdida' : compare ? 'Valor con y sin efecto divisa' : 'Valor de la cartera';
  /** Imagen de la gráfica con su título y el periodo. Con el modo privado puesto, sin cifras (las da `money()`). */
  const share = async () => {
    const svg = svgRef.current;
    if (!svg) return;
    const scale = Math.max(2, window.devicePixelRatio || 1);
    const body = await svgToCanvas(svg, scale);
    if (!body) return void toast('No se ha podido hacer la imagen', { kind: 'error' });
    const css = getComputedStyle(container.current ?? document.documentElement);
    const color = (v: string, fb: string) => css.getPropertyValue(v).trim() || fb;
    const last = points[points.length - 1]!;
    const canvas = composeImage({
      body,
      scale,
      background: color('--surface', '#fff'),
      font: css.fontFamily,
      title: [
        { text: `${title}: ${money(last[field], 'EUR', 2)}`, color: color('--text', '#000'), weight: 650 },
        { text: rangeLabel(first.date, last.date).replace(/^./, (c) => c.toUpperCase()), color: color('--text-2', '#666') },
      ],
      rows: compare ? [[{ text: '— Con efecto divisa', color: color('--accent', '#000') }, { text: '- - Sin efecto divisa', color: color('--chart-3', '#000') }]] : [],
      footer: { text: 'Cálculo propio con precios de cierre', color: color('--text-2', '#666') },
    });
    if (!canvas) return;
    const how = await shareImage(canvas, `cartera-${last.date}.png`, title);
    if (how === 'downloaded') toast('Imagen descargada');
  };
  const pin = (event: PointerEvent<SVGSVGElement>) => {
    const date = dateAt(event);
    if (date) setPinnedDate(date);
    setHoverDate(null);
  };

  return <div className="portfolio-history" ref={container}>
    <div className="portfolio-history__readout">
      <div>{mode !== 'result' && <span className="muted small">{compare ? 'Con efecto divisa' : 'Valor de las acciones'}</span>}
        <strong className={`num${mode === 'result' ? ` delta ${signed(selected.resultEur)}` : ''}`}>{money(selected[field], 'EUR', 2)}</strong></div>
      {compare ? <>
        <div><span className="muted small">Sin efecto divisa</span><strong className="num">{money(selected.constantFxEur, 'EUR', 2)}</strong></div>
        <div><span className="muted small">Efecto divisa</span><strong className={`num delta ${signed(selected.fxEffectEur)}`}>{money(selected.fxEffectEur, 'EUR', 2)}</strong></div>
      </> : selected !== points[points.length - 1] && <div className="portfolio-history__asof"><span className="muted small">{dateLabel(selected.date)}</span></div>}
    </div>
    {geo.hasValues && <ShareImageButton slot={shareSlot} onClick={() => void share()} />}
    {geo.hasValues ? <svg ref={svgRef} className="portfolio-history__svg" viewBox={`0 0 ${width} ${H}`} role="img"
      aria-label={`${mode === 'result' ? 'Resultado económico' : 'Valor de cartera'} ${rangeLabel(first.date, points[points.length - 1]!.date)}${compare ? ', con y sin efecto divisa' : ''}. Con «Elegir fechas» se consulta cada día.`}
      onPointerMove={hover} onPointerDown={pin} onPointerLeave={() => setHoverDate(null)} onPointerCancel={() => setHoverDate(null)}>
      {geo.ticks.map((v, k) => <g key={v}>
        <line x1={geo.left} x2={width - M.right} y1={geo.y(v)} y2={geo.y(v)} stroke="var(--border)" />
        <text x={geo.left - 10} y={geo.y(v) + 4} textAnchor="end">{tickLabel(geo.labels[k]!)}</text>
      </g>)}
      {mode === 'result' && <line x1={geo.left} x2={width - M.right} y1={geo.y(0)} y2={geo.y(0)} stroke="var(--text-2)" strokeDasharray="3 4" />}
      {axisEnds(first.date, points[points.length - 1]!.date, geo.x(0), geo.x(points.length - 1), labelPx).map((d) => <text key={d.anchor} x={d.x} y={H - 5} textAnchor={d.anchor}>{d.text}</text>)}
      {width >= 480 && points.length > 2 && <text x={geo.x(middle)} y={H - 5} textAnchor="middle">{dateLabel(points[middle]!.date)}</text>}
      {compare && <path d={geo.fixed} className="portfolio-history__line portfolio-history__line--fixed" />}
      <path d={geo.actual} className="portfolio-history__line" />
      <line x1={geo.x(index)} x2={geo.x(index)} y1={M.top} y2={H - M.bottom} stroke="var(--text-2)" strokeDasharray="3 4" />
      {compare && selected.constantFxEur != null && <circle cx={geo.x(index)} cy={geo.y(selected.constantFxEur)} r={4} fill="var(--chart-3)" />}
      {selected[field] != null && <circle cx={geo.x(index)} cy={geo.y(selected[field])} r={4} fill="var(--accent)" />}
    </svg> : <p className="chart-empty muted">{NO_HISTORY}</p>}
    {compare && <div className="portfolio-history__legend" aria-label="Leyenda"><span>Con efecto divisa</span><span>Sin efecto divisa</span></div>}
    {dateSlot && createPortal(
      <label>Ver el día <DateField min={first.date} max={points[points.length - 1]!.date} value={points[pinnedIndex]!.date}
        allowed={(d) => points.some((p) => p.date === d)} onChange={(d) => { setPinnedDate(d); setHoverDate(null); }} /></label>, dateSlot)}
    {mode === 'result' && <dl className="portfolio-history__bridge" aria-label="Desglose del resultado del periodo">
      <div><dt>Valor inicial</dt><dd>{money(selected.startingValueEur, 'EUR', 2)}</dd></div>
      <div><dt>Valor final</dt><dd>{money(selected.valueEur, 'EUR', 2)}</dd></div>
      <div><dt>Compras</dt><dd>{money(selected.purchasesEur, 'EUR', 2)}</dd></div>
      <div><dt>Ventas</dt><dd>{money(selected.salesEur, 'EUR', 2)}</dd></div>
      <div><dt>Cobros</dt><dd>{money(selected.incomeEur, 'EUR', 2)}</dd></div>
    </dl>}
    {selected.missing.length > 0 && <p className="small" role="status">Datos incompletos el {dateLabel(selected.date)}: {selected.missing.join(', ')}.</p>}
  </div>;
}
