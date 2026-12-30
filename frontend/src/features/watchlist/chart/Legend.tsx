import type { Candle } from '@/shared';
import { Fragment, useEffect, useLayoutEffect, useRef, useState, type MutableRefObject, type ReactNode } from 'react';
import { SessionIcon } from '../../../components/SessionMark.tsx';
import { type Step } from '../chartDrawing.ts';
import { ChartIcon } from '../chartIcons.tsx';
import {
  INDICATOR_DEFS,
  lineColor as indLineColor,
  MAIN_PANE,
  paneOf,
  indicatorLabel,
  listedLines,
  fmtVolume,
  type Indicator,
  type Series,
} from '../indicators.ts';
import { STEP_LABEL, esFixed, fmtPct } from './constants.ts';
import { type ChartSettings } from './theme.ts';

export interface LegendProps {
  name: string;
  /** Logo de la empresa junto al nombre, como en TradingView. */
  logo?: ReactNode;
  step: Step;
  /** Intervalo personalizado (2h, 3m…), si lo es. */
  stepLabel?: string;
  bars: Candle[];
  flat: boolean;
  indicators: Indicator[];
  indData: Map<string, Record<string, Series>>;
  precision: number;
  setter: MutableRefObject<((i: number | null) => void) | null>;
  onToggle: (ind: Indicator) => void;
  onSettings: (ind: Indicator) => void;
  onRemove: (ind: Indicator) => void;
  /** Panel propio de cada oscilador visible: su fila de la leyenda va arriba a la izquierda de ese panel. */
  subPanes: Map<string, HTMLElement>;
  paneGen: number;
  /** La comparación puesta (o nada): su fila en la leyenda, con la ✕ para quitarla. */
  compare: {
    symbol: string;
    label: string;
    color: string;
    overlay: boolean;
    /** Su vela en cada vela propia, o `null` si ese día no cotizó. */
    aligned: (Candle | null)[];
    note: string;
    onRemove: () => void;
    onToggleOverlay: () => void;
  }[];
  /** Opciones de «Mover a» de un indicador (panel de arriba, de abajo, nuevo…), como en TradingView. */
  moves: (ind: Indicator) => [label: string, run: () => void][];
  /** Arrastre del nombre del indicador hacia otro panel: mientras se mueve y al soltar. */
  onDrag: (ind: Indicator, clientY: number, drop: boolean) => void;
  /** Panel maximizado: solo se ve su leyenda. */
  maxPane: string | null;
  /** Paneles plegados: en su franja cabe una fila, la del primero. */
  folds: string[];
  /** Bolsa (de TradingView: «NASDAQ») y si cotiza ahora (el punto de la línea del símbolo). */
  exchange: string | null;
  marketState: string | null;
  /** Preapertura o después del cierre: precio fuera de horario para el título del sol o la luna. */
  extTitle?: string | null;
  /** Serie principal oculta (el ojo de la línea del símbolo). */
  mainHidden: boolean;
  onToggleMain: () => void;
  /** Qué enseña la línea de estado (ajustes del gráfico). */
  cfg: ChartSettings;
  /** Color de un texto que se lee sobre el fondo del gráfico (el de cada indicador puede no llegar a 4,5:1). */
  ink: (color: string) => string;
}

/**
 * Leyenda de arriba a la izquierda: la vela bajo el cursor (o la última) y el valor de cada indicador. Al pasar por
 * un indicador (o tocarlo, en el móvil) aparecen sus acciones, como en TradingView: ocultar o mostrar, ajustes y
 * quitar. Los ocultos siguen en la leyenda, atenuados, para poder volver a mostrarlos.
 */
export function Legend({ name, logo, step, stepLabel, bars, flat, indicators, indData, precision, setter, onToggle, onSettings, onRemove, compare, subPanes, paneGen, moves, onDrag, maxPane, folds, exchange, marketState, extTitle, mainHidden, onToggleMain, cfg, ink }: LegendProps) {
  // La flecha de TradingView que pliega las filas de los indicadores del panel del precio.
  const [folded, setFolded] = useState(false);
  const [hover, setHover] = useState<number | null>(null);
  const [menu, setMenu] = useState<string | null>(null);
  // El menú «Mover a» se cierra al pulsar fuera o con Escape (antes obligaba a elegir un panel).
  useEffect(() => {
    if (!menu) return;
    const onDown = (e: PointerEvent) => {
      if (!(e.target as Element).closest?.('.xp-candles__legend-menu, .xp-candles__legend-actions')) setMenu(null);
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') { e.stopPropagation(); setMenu(null); }
    };
    document.addEventListener('pointerdown', onDown, true);
    document.addEventListener('keydown', onKey, true);
    return () => {
      document.removeEventListener('pointerdown', onDown, true);
      document.removeEventListener('keydown', onKey, true);
    };
  }, [menu]);
  // Arrastrar el nombre de un indicador lo lleva a otro panel (o encima del precio); un toque sin mover abre sus acciones.
  const drag = useRef<{ id: string; y0: number; moved: boolean } | null>(null);
  const dragProps = (ind: Indicator) => ({
    onPointerDown: (e: React.PointerEvent) => {
      if (e.button !== 0) return;
      drag.current = { id: ind.id, y0: e.clientY, moved: false };
      (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    },
    onPointerMove: (e: React.PointerEvent) => {
      const d = drag.current;
      if (!d || d.id !== ind.id) return;
      if (!d.moved && Math.abs(e.clientY - d.y0) < 6) return;
      d.moved = true;
      onDrag(ind, e.clientY, false);
    },
    onPointerUp: (e: React.PointerEvent) => {
      const d = drag.current;
      drag.current = null;
      if (d?.moved) {
        onDrag(ind, e.clientY, true);
        e.preventDefault();
        // El clic que sigue al soltar no abre las acciones.
        (e.currentTarget as HTMLElement).dataset.dragged = '1';
      }
    },
    onPointerCancel: () => {
      if (drag.current?.moved) onDrag(ind, -1, true);
      drag.current = null;
    },
  });
  // Indicador con las acciones abiertas por un toque: Safari no enfoca los botones al tocarlos, así que el foco
  // no basta en el móvil.
  const [open, setOpen] = useState<string | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const [tops, setTops] = useState<Map<string, number>>(() => new Map());
  useLayoutEffect(() => {
    const root = rootRef.current;
    if (!root) return;
    const base = root.getBoundingClientRect().top;
    const next = new Map<string, number>();
    // Varios indicadores en un mismo panel: sus filas, una debajo de otra desde arriba del panel.
    const used = new Map<HTMLElement, number>();
    for (const [id, el] of subPanes) {
      if (!el.isConnected) continue;
      const k = used.get(el) ?? 0;
      used.set(el, k + 1);
      next.set(id, Math.round(el.getBoundingClientRect().top - base) + 2 + k * 20);
    }
    setTops((prev) => (prev.size === next.size && [...next].every(([id, t]) => prev.get(id) === t) ? prev : next));
  }, [subPanes, paneGen]);
  useEffect(() => {
    setter.current = setHover;
    return () => { setter.current = null; };
  }, [setter]);
  const i = hover != null && hover < bars.length ? hover : bars.length - 1;
  const bar = bars[i];
  if (!bar) return null;
  const prev = bars[i - 1];
  const change = prev ? bar.c - prev.c : null;
  const f = (v: number) => esFixed(v, precision);
  const tone = change == null ? '' : change >= 0 ? 'up' : 'down';
  return (
    <div className="xp-candles__legend" ref={rootRef}>
      <div className="xp-candles__legend-sym" hidden={!!maxPane && maxPane !== MAIN_PANE}>
        <span className="xp-candles__legend-symactions">
          <button type="button" title={mainHidden ? 'Mostrar' : 'Ocultar'} aria-label={`${mainHidden ? 'Mostrar' : 'Ocultar'} ${name}`} aria-pressed={!mainHidden} onClick={onToggleMain}>
            <ChartIcon name={mainHidden ? 'eyeOff' : 'eye'} />
          </button>
        </span>
      <div aria-hidden="true" className={`xp-candles__ohlc${mainHidden ? ' is-hidden' : ''}${hover == null ? ' is-last' : ''}`}>
        <span className="xp-candles__id">
          {logo}<strong>{name}</strong> · {stepLabel ?? STEP_LABEL[step]}{exchange ? ` · ${exchange}` : ''}
          {(marketState === 'PRE' || marketState === 'POST') && <> <SessionIcon phase={marketState} size={12} title={extTitle ?? undefined} /></>}
          {marketState && marketState !== 'PRE' && marketState !== 'POST' && (
            <i
              className={`xp-candles__mkt is-${marketState === 'REGULAR' ? 'open' : 'closed'}`}
              title={marketState === 'REGULAR' ? 'Mercado abierto' : 'Mercado cerrado'}
            />
          )}
          {' '}
        </span>
        {/* Cada letra va con su cifra: al partirse la línea no se separan. */}
        {cfg.statusOhlc && !flat && ([['A', bar.o], ['M', bar.h], ['m', bar.l]] as const).map(([k, v]) => <Fragment key={k}><span className="xp-candles__ov">{k} <b className={tone}>{f(v)}</b></span>{' '}</Fragment>)}
        {cfg.statusOhlc && <span className="xp-candles__ov">C <b className={tone}>{f(bar.c)}</b></span>}
        {cfg.statusVolume && bar.v != null && <>{' '}<span className="xp-candles__ov">Vol <b className={tone}>{fmtVolume(bar.v)}</b></span></>}
        {cfg.statusChange && change != null && prev && <b className={`${tone} xp-candles__chg`}><span className="xp-candles__abs"> {change >= 0 ? '+' : ''}{f(change)}</span> ({fmtPct(change / prev.c)})</b>}
      </div>
      </div>
      {compare.map((c) => {
        // El cierre del comparado en la vela que señala el cursor (o la última anterior, si ese día no cotizó).
        const before = (from: number) => { let k = from; while (k >= 0 && !c.aligned[k]) k--; return k; };
        const k = before(i);
        const cb = c.aligned[k];
        const cp = c.aligned[before(k - 1)];
        const cchg = cb && cp ? (cb.c - cp.c) / cp.c : null;
        return (
          <div key={c.symbol} className="xp-candles__legend-ind xp-candles__legend-cmp" style={{ color: ink(c.color) }} hidden={!!maxPane && maxPane !== MAIN_PANE}>
            <span className="xp-candles__legend-head">
              <span className="xp-candles__legend-name">{c.label}</span>
              <button type="button" className="xp-candles__legend-x" title={c.overlay ? 'Pasar a la escala en %' : 'Superponer con su propia escala'} aria-label={`${c.label}: ${c.overlay ? 'pasar a la escala en %' : 'superponer con su propia escala'}`} onClick={c.onToggleOverlay}>
                <ChartIcon name={c.overlay ? 'percent' : 'layers'} />
              </button>
              <button type="button" className="xp-candles__legend-x" title="Quitar la comparación" aria-label={`Quitar la comparación con ${c.label}`} onClick={c.onRemove}>
                <ChartIcon name="close" />
              </button>
            </span>
            {cb && <b>{esFixed(cb.c, 2)}</b>}
            {cchg != null && <b className={cchg >= 0 ? 'up' : 'down'}>{fmtPct(cchg)}</b>}
            {c.note && <small>{c.note}</small>}
          </div>
        );
      })}
      {indicators.map((ind) => {
        const def = INDICATOR_DEFS[ind.kind];
        const fold = folds.includes(paneOf(ind)) && tops.has(ind.id);
        const under = fold && [...subPanes.keys()].find((id) => subPanes.get(id) === subPanes.get(ind.id)) !== ind.id;
        const values = indData.get(ind.id);
        const d = def.precision ?? precision;
        const label = indicatorLabel(ind);
        return (
          <div
            key={ind.id}
            hidden={(!!maxPane && paneOf(ind) !== maxPane && !(ind.hidden && maxPane === MAIN_PANE)) || (folded && !tops.has(ind.id)) || under}
            className={`xp-candles__legend-ind${ind.hidden ? ' is-hidden' : ''}${open === ind.id ? ' is-open' : ''}${tops.has(ind.id) ? ' is-sub' : ''}${fold ? ' is-fold' : ''}`}
            // Los osciladores, dentro de su panel (como en TradingView): arriba no se sabía qué cifra era de qué panel.
            style={{ color: ink(ind.color), top: tops.get(ind.id) }}
          >
            {/* Solo el nombre y sus acciones reciben el puntero (y van juntos, como en TradingView): las cifras dejan
                pasar el toque al gráfico, que si no se perdía al dibujar o mover la cruz por arriba. */}
            <span className="xp-candles__legend-head">
              {/* El nombre es un botón para que, en el móvil, tocarlo enseñe las acciones. */}
              <button
                type="button"
                className="xp-candles__legend-name"
                aria-label={`${label}: acciones`}
                aria-expanded={open === ind.id}
                title="Arrastra para llevarlo a otro panel"
                {...dragProps(ind)}
                onClick={(e) => {
                  const el = e.currentTarget as HTMLElement;
                  if (el.dataset.dragged) return void delete el.dataset.dragged;
                  setOpen(open === ind.id ? null : ind.id);
                }}
              >
                {label}
              </button>
              <span className="xp-candles__legend-actions">
                <button type="button" title={ind.hidden ? 'Mostrar' : 'Ocultar'} aria-label={`${ind.hidden ? 'Mostrar' : 'Ocultar'} ${label}`} aria-pressed={!ind.hidden} onClick={() => onToggle(ind)}>
                  <ChartIcon name={ind.hidden ? 'eyeOff' : 'eye'} />
                </button>
                <button type="button" title="Ajustes" aria-label={`Ajustes de ${label}`} onClick={() => onSettings(ind)}>
                  <ChartIcon name="settings" />
                </button>
                <button type="button" title="Quitar" aria-label={`Quitar ${label}`} onClick={() => onRemove(ind)}>
                  <ChartIcon name="close" />
                </button>
                <button type="button" title="Más" aria-label={`Más opciones de ${label}`} aria-expanded={menu === ind.id} onClick={() => setMenu(menu === ind.id ? null : ind.id)}>
                  <ChartIcon name="more" />
                </button>
              </span>
              {menu === ind.id && (
                <span className="xp-candles__legend-menu" role="menu" aria-label={`Mover ${label}`}>
                  <span className="xp-candles__legend-menu-title">Mover a</span>
                  {moves(ind).map(([text, run]) => (
                    <button key={text} type="button" role="menuitem" onClick={() => { setMenu(null); setOpen(null); run(); }}>{text}</button>
                  ))}
                  <button type="button" role="menuitem" className="xp-candles__legend-menu-cancel" onClick={() => { setMenu(null); setOpen(null); }}>Cancelar</button>
                </span>
              )}
            </span>
            {cfg.indValues && !ind.hidden && listedLines(ind).map((l) => {
              const v = values?.[l.key]?.[i];
              return (
                <b key={l.key} style={{ color: ink(indLineColor(ind, l)) }}>
                  {v == null ? '—' : def.format === 'volume' ? fmtVolume(v) : esFixed(v, d)}
                </b>
              );
            })}
          </div>
        );
      })}
      {indicators.some((i) => !tops.has(i.id)) && !maxPane && (
        <button type="button" className="xp-candles__legend-fold" title={folded ? 'Mostrar los indicadores' : 'Ocultar los indicadores'} aria-label={folded ? 'Mostrar los indicadores de la leyenda' : 'Ocultar los indicadores de la leyenda'} aria-expanded={!folded} onClick={() => setFolded(!folded)}>
          <ChartIcon name={folded ? 'down' : 'up'} />
        </button>
      )}
    </div>
  );
}
