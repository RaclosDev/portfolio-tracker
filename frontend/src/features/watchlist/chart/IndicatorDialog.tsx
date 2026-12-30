import { useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ALERT_INDICATORS } from '../../alerts/indicatorAlert.ts';
import { IndicatorAlertForm, type AlertPeer } from '../../alerts/PriceAlerts.tsx';
import { ChartIcon } from '../chartIcons.tsx';
import { useModalFocus } from './useModalFocus.ts';
import { tabKeys } from './keyNav.ts';
import {
  cleanParam,
  defaultParams,
  INDICATOR_DEFS,
  lineColor as indLineColor,
  lineOff,
  paneOf,
  indicatorLabel,
  type Indicator,
} from '../indicators.ts';

/**
 * Ajustes de un indicador como el diálogo de TradingView: «Entradas» (los parámetros con su nombre, la fuente y sobre
 * qué se calcula) y «Estilo» (color, grosor y visibilidad de cada línea). Nada cambia hasta «Aceptar».
 */
export function IndicatorDialog({ ind, bases, peers, symbol, name, current, currency, onApply, onClose }: { ind: Indicator; bases: Indicator[]; peers: AlertPeer[]; symbol: string; name: string; current: number | null; currency?: string | null; onApply: (next: Indicator) => void; onClose: () => void }) {
  const def = INDICATOR_DEFS[ind.kind];
  const [tab, setTab] = useState<'inputs' | 'style' | 'alert'>('inputs');
  const boxRef = useRef<HTMLDivElement>(null);
  const host = useModalFocus(boxRef, onClose);
  // Avisos solo de los indicadores que vigila el servidor, sobre el cierre y no sobre otro indicador.
  const [draft, setDraft] = useState<Indicator>(ind);
  // Corrido a la izquierda no tiene cifra de hoy que vigilar.
  const alertable = !!ALERT_INDICATORS[ind.kind] && !draft.on && !draft.params.src && (draft.params.off ?? 0) >= 0;
  /** Sube al volver a los valores de serie: las casillas ya tocadas se pintan de nuevo. */
  const [resets, setResets] = useState(0);
  const setParam = (key: string, v: number) => setDraft((d) => ({ ...d, params: { ...d.params, [key]: v } }));
  const setLine = (key: string, patch: { color?: string; width?: number; off?: boolean }) =>
    setDraft((d) => ({ ...d, style: { ...d.style, [key]: { ...d.style?.[key], ...patch } } }));
  // En el cuerpo de la página: dentro del gráfico el fondo oscuro solo taparía el gráfico.
  return createPortal(
    <div className="xp-inddlg__backdrop" onPointerDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div className="xp-inddlg" ref={boxRef} tabIndex={-1} role="dialog" aria-modal="true" aria-label={`Ajustes de ${def.name}`} onKeyDown={(e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); onClose(); } }}>
        <header className="xp-inddlg__head">
          <strong>{def.short}</strong>
          <span className="xp-inddlg__full">{def.name}</span>
          <button type="button" className="xp-cmp__close" aria-label="Cerrar" onClick={onClose}><ChartIcon name="close" /></button>
        </header>
        <div className="xp-inddlg__tabs" role="tablist" onKeyDown={tabKeys(alertable ? (['inputs', 'style', 'alert'] as const) : (['inputs', 'style'] as const), tab, setTab)}>
          <button type="button" role="tab" aria-selected={tab === 'inputs'} tabIndex={tab === 'inputs' ? 0 : -1} className={tab === 'inputs' ? 'on' : ''} onClick={() => setTab('inputs')}>Entradas</button>
          <button type="button" role="tab" aria-selected={tab === 'style'} tabIndex={tab === 'style' ? 0 : -1} className={tab === 'style' ? 'on' : ''} onClick={() => setTab('style')}>Estilo</button>
          {alertable && <button type="button" role="tab" aria-selected={tab === 'alert'} tabIndex={tab === 'alert' ? 0 : -1} className={tab === 'alert' ? 'on' : ''} onClick={() => setTab('alert')}>Aviso</button>}
        </div>
        <div className="xp-inddlg__body">
          {tab === 'alert' ? (
            <IndicatorAlertForm symbol={symbol} name={name} current={current} currency={currency} kind={ind.kind} params={draft.params} label={indicatorLabel(draft)} peers={peers} onDone={() => onApply(draft)} />
          ) : tab === 'inputs' ? (
            <>
              {bases.length > 0 && (
                <label className="xp-inddlg__row">Sobre
                  <select value={draft.on ?? ''} onChange={(e) => {
                    const base = bases.find((b) => b.id === e.target.value);
                    setDraft((d) => ({ ...d, on: base?.id, pane: base ? paneOf(base) : undefined }));
                  }}>
                    <option value="">Precio</option>
                    {bases.map((b) => <option key={b.id} value={b.id}>{indicatorLabel(b)}</option>)}
                  </select>
                </label>
              )}
              {def.params.map((p) => (
                <label key={p.key} className="xp-inddlg__row">{p.label}
                  {p.options ? (
                    <select value={draft.params[p.key]} onChange={(e) => setParam(p.key, Number(e.target.value))}>
                      {p.options.map((o, i) => <option key={o} value={i}>{o}</option>)}
                    </select>
                  ) : (
                    <input
                      key={resets}
                      type="number"
                      min={p.min}
                      max={p.max}
                      step={p.step}
                      placeholder={p.auto ? 'Automático' : undefined}
                      defaultValue={p.auto && draft.params[p.key] === p.def ? '' : draft.params[p.key]}
                      onChange={(e) => {
                        const n = Number(e.target.value);
                        if (p.auto && e.target.value === '') setParam(p.key, p.def);
                        else if (e.target.value !== '' && n >= p.min && n <= p.max) setParam(p.key, cleanParam(p, n));
                      }}
                      // Lo que no vale se corrige a la vista: antes seguía escrito y se aplicaba otro.
                      onBlur={(e) => {
                        const n = e.target.value === '' ? draft.params[p.key]! : cleanParam(p, Number(e.target.value));
                        e.target.value = p.auto && n === p.def ? '' : String(n);
                        setParam(p.key, n);
                      }}
                    />
                  )}
                </label>
              ))}
              {!def.params.length && !bases.length && <p className="muted small">Este indicador no tiene parámetros.</p>}
            </>
          ) : (
            <>
              {def.lines.map((l) => {
                const st = draft.style?.[l.key];
                return (
                  <div key={l.key} className="xp-inddlg__row">
                    <label className="xp-inddlg__check">
                      <input type="checkbox" checked={!lineOff(draft, l)} onChange={(e) => setLine(l.key, { off: !e.target.checked })} /> {l.label}
                    </label>
                    <span className="xp-inddlg__style">
                      <input type="color" aria-label={`Color de ${l.label}`} value={indLineColor(draft, l)} onChange={(e) => (def.lines.filter((x) => !x.off).length === 1 && !l.color ? setDraft((d) => ({ ...d, color: e.target.value })) : setLine(l.key, { color: e.target.value }))} />
                      {l.style !== 'histogram' && (
                        <select aria-label={`Grosor de ${l.label}`} value={st?.width ?? l.width ?? 1} onChange={(e) => setLine(l.key, { width: Number(e.target.value) })}>
                          {[1, 2, 3, 4].map((w) => <option key={w} value={w}>{w} px</option>)}
                        </select>
                      )}
                    </span>
                  </div>
                );
              })}
              {!def.lines.length && (
                <label className="xp-inddlg__row">Color
                  <input type="color" value={draft.color} onChange={(e) => setDraft((d) => ({ ...d, color: e.target.value }))} />
                </label>
              )}
            </>
          )}
        </div>
        <footer className="xp-inddlg__foot">
          <button type="button" className="btn btn--small" onClick={() => { setResets(resets + 1); setDraft({ ...draft, params: defaultParams(ind.kind), style: undefined, on: undefined, pane: ind.on ? undefined : draft.pane }); }}>Valores predeterminados</button>
          <span className="xp-inddlg__ok">
            <button type="button" className="btn btn--small" onClick={onClose}>Cancelar</button>
            <button type="button" className="btn btn--small btn--primary" onClick={() => onApply(draft)}>Aceptar</button>
          </span>
        </footer>
      </div>
    </div>,
    host,
  );
}
