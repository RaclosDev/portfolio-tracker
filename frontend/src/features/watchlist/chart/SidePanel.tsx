import type { Candle, ChartDrawing } from '@/shared';
import { Fragment, useEffect, useState, type MutableRefObject } from 'react';
import { DEFAULT_DRAWING_COLOR, type Step } from '../chartDrawing.ts';
import { ChartIcon, type IconName } from '../chartIcons.tsx';
import { tabKeys } from './keyNav.ts';
import {
  INDICATOR_DEFS,
  lineColor as indLineColor,
  indicatorLabel,
  fmtVolume,
  type Indicator,
  type Series,
} from '../indicators.ts';
import { type DrawTool, STEPS, STEP_LABEL, TOOL_INFO, fmtPct } from './constants.ts';

export interface SidePanelProps {
  tab: 'objects' | 'data';
  onTab: (t: 'objects' | 'data') => void;
  onClose: () => void;
  drawings: ChartDrawing[];
  selected: string | null;
  onSelect: (id: string | null) => void;
  onCommit: (next: ChartDrawing[]) => void;
  indicators: Indicator[];
  onIndicators: (next: Indicator[]) => void;
  bars: Candle[];
  indData: Map<string, Record<string, Series>>;
  precision: number;
  setter: MutableRefObject<((i: number | null) => void) | null>;
  step: Step;
  stepLabel?: string;
  tz?: string;
  ink: (color: string) => string;
}

export const ALL_STEPS = STEPS.map(([s]) => s);

export const isHiddenEverywhere = (d: ChartDrawing) => ALL_STEPS.every((s) => d.hideOn?.includes(s));

/** Panel de la derecha de TradingView: árbol de objetos (dibujos e indicadores) y ventana de datos. */
export function SidePanel({ tab, onTab, onClose, drawings, selected, onSelect, onCommit, indicators, onIndicators, bars, indData, precision, setter, step, stepLabel, tz, ink }: SidePanelProps) {
  const [hover, setHover] = useState<number | null>(null);
  useEffect(() => {
    setter.current = setHover;
    return () => { setter.current = null; };
  }, [setter]);
  const patch = (id: string, p: Partial<ChartDrawing>) => onCommit(drawings.map((d) => (d.id === id ? { ...d, ...p } : d)));
  const move = (id: string, dir: -1 | 1) => {
    const i = drawings.findIndex((d) => d.id === id);
    const j = i + dir;
    if (i < 0 || j < 0 || j >= drawings.length) return;
    const next = [...drawings];
    [next[i], next[j]] = [next[j]!, next[i]!];
    onCommit(next);
  };
  const i = hover != null && hover < bars.length ? hover : bars.length - 1;
  const bar = bars[i];
  const prev = bars[i - 1];
  const f = (v: number, d = precision) => v.toLocaleString('es-ES', { minimumFractionDigits: d, maximumFractionDigits: d });
  const icon = (n: IconName, title: string, run: () => void, on = false) => (
    <button type="button" title={title} aria-label={title} aria-pressed={on} onClick={run}><ChartIcon name={n} /></button>
  );
  return (
    <aside className="xp-candles__side" aria-label={tab === 'objects' ? 'Árbol de objetos' : 'Ventana de datos'}>
      <div className="xp-side__tabs" role="tablist" onKeyDown={tabKeys(['objects', 'data'] as const, tab, onTab)}>
        <button type="button" role="tab" aria-selected={tab === 'objects'} tabIndex={tab === 'objects' ? 0 : -1} className={tab === 'objects' ? 'on' : ''} onClick={() => onTab('objects')}>Objetos</button>
        <button type="button" role="tab" aria-selected={tab === 'data'} tabIndex={tab === 'data' ? 0 : -1} className={tab === 'data' ? 'on' : ''} onClick={() => onTab('data')}>Datos</button>
        <button type="button" className="xp-side__close" aria-label="Cerrar el panel" onClick={onClose}><ChartIcon name="close" /></button>
      </div>
      {tab === 'objects' ? (
        <div className="xp-side__list">
          <div className="xp-side__title">Dibujos ({drawings.length})</div>
          {[...drawings].reverse().map((d) => {
            const off = isHiddenEverywhere(d);
            return (
              <div key={d.id} className={`xp-side__row${d.id === selected ? ' on' : ''}${off ? ' is-off' : ''}`}>
                <button type="button" className="xp-side__name" onClick={() => onSelect(d.id)}>
                  <i style={{ background: d.color ?? DEFAULT_DRAWING_COLOR }} />
                  {TOOL_INFO[d.type as DrawTool]?.[0] ?? d.type}{d.text ? ` · ${d.text}` : ''}
                </button>
                <span className="xp-side__acts">
                  {icon(off ? 'eyeOff' : 'eye', off ? 'Mostrar' : 'Ocultar', () => patch(d.id, { hideOn: off ? undefined : ALL_STEPS }), !off)}
                  {icon('lock', d.locked ? 'Desbloquear' : 'Bloquear', () => patch(d.id, { locked: !d.locked || undefined }), !!d.locked)}
                  {icon('up', 'Subir (pintar encima)', () => move(d.id, 1))}
                  {icon('down', 'Bajar (pintar debajo)', () => move(d.id, -1))}
                  {icon('trash', 'Eliminar', () => { onCommit(drawings.filter((x) => x.id !== d.id)); if (selected === d.id) onSelect(null); })}
                </span>
              </div>
            );
          })}
          {!drawings.length && <p className="muted small xp-side__empty">Sin dibujos en este valor.</p>}
          <div className="xp-side__title">Indicadores ({indicators.length})</div>
          {indicators.map((ind) => (
            <div key={ind.id} className={`xp-side__row${ind.hidden ? ' is-off' : ''}`}>
              <span className="xp-side__name"><i style={{ background: ind.color }} />{INDICATOR_DEFS[ind.kind].name} <small className="muted">{indicatorLabel(ind)}</small></span>
              <span className="xp-side__acts">
                {icon(ind.hidden ? 'eyeOff' : 'eye', ind.hidden ? 'Mostrar' : 'Ocultar', () => onIndicators(indicators.map((x) => (x.id === ind.id ? { ...x, hidden: !x.hidden } : x))), !ind.hidden)}
                {icon('trash', 'Quitar', () => onIndicators(indicators.filter((x) => x.id !== ind.id)))}
              </span>
            </div>
          ))}
        </div>
      ) : bar ? (
        <dl className="xp-side__data">
          <dt>Fecha</dt><dd>{bar.t.length > 10 ? new Date(bar.t).toLocaleString('es-ES', { dateStyle: 'medium', timeStyle: 'short', timeZone: tz }) : new Date(`${bar.t}T12:00:00Z`).toLocaleDateString('es-ES', { dateStyle: 'medium' })} · {stepLabel ?? STEP_LABEL[step]}</dd>
          <dt>Apertura</dt><dd>{f(bar.o)}</dd>
          <dt>Máximo</dt><dd>{f(bar.h)}</dd>
          <dt>Mínimo</dt><dd>{f(bar.l)}</dd>
          <dt>Cierre</dt><dd>{f(bar.c)}</dd>
          {prev && <><dt>Cambio</dt><dd className={bar.c >= prev.c ? 'up' : 'down'}>{bar.c >= prev.c ? '+' : ''}{f(bar.c - prev.c)} ({fmtPct(bar.c / prev.c - 1)})</dd></>}
          {bar.v != null && <><dt>Volumen</dt><dd>{fmtVolume(bar.v)}</dd></>}
          {indicators.filter((ind) => !ind.hidden).map((ind) => {
            const def = INDICATOR_DEFS[ind.kind];
            const values = indData.get(ind.id);
            return def.lines.map((l) => {
              const v = values?.[l.key]?.[i];
              return (
                <Fragment key={`${ind.id}-${l.key}`}>
                  <dt style={{ color: ink(indLineColor(ind, l)) }}>{indicatorLabel(ind)}{def.lines.length > 1 ? ` · ${l.label}` : ''}</dt>
                  <dd>{v == null ? '—' : def.format === 'volume' ? fmtVolume(v) : f(v, def.precision ?? precision)}</dd>
                </Fragment>
              );
            });
          })}
        </dl>
      ) : null}
    </aside>
  );
}
