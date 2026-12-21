import { useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ChartIcon } from '../chartIcons.tsx';
import { chartModalHost, useModalFocus } from './useModalFocus.ts';
import { tabKeys } from './keyNav.ts';
import { type ScaleMode, SCALES } from './constants.ts';
import { isDarkTheme, type ChartSettings, CROSS_STYLES } from './theme.ts';

export const SETTINGS_TABS = [['symbol', 'Símbolo'], ['status', 'Línea de estado'], ['scales', 'Escalas'], ['canvas', 'Lienzo'], ['events', 'Eventos']] as const;

export interface SettingsPanelProps {
  cfg: ChartSettings;
  onPatch: (patch: Partial<ChartSettings>) => void;
  onReset: () => void;
  onClose: () => void;
  extra: {
    countdown: boolean; setCountdown: (v: boolean) => void;
    indLabels: boolean; setIndLabels: (v: boolean) => void;
    inverted: boolean; setInverted: (v: boolean) => void;
    side: 'right' | 'left'; setSide: (v: 'right' | 'left') => void;
    scale: ScaleMode; setScale: (v: ScaleMode) => void;
  };
}

/** Ajustes del gráfico, con las pestañas de la ventana de TradingView. */
export function SettingsPanel({ cfg, onPatch, onReset, onClose, extra }: SettingsPanelProps) {
  const [tab, setTab] = useState<(typeof SETTINGS_TABS)[number][0]>('symbol');
  const boxRef = useRef<HTMLDivElement>(null);
  useModalFocus(boxRef, onClose);
  const check = (label: string, on: boolean, set: (v: boolean) => void) => (
    <label className="xp-set__row"><input type="checkbox" checked={on} onChange={(e) => set(e.target.checked)} /> {label}</label>
  );
  const flag = (key: keyof ChartSettings, label: string) => check(label, cfg[key] as boolean, (v) => onPatch({ [key]: v }));
  /** Color con su vuelta al del tema (vacío). */
  const color = (key: 'bg' | 'gridColor', label: string, theme: string) => (
    <div className="xp-set__row">
      {label}
      <span className="xp-set__color">
        {cfg[key] && <button type="button" className="xp-set__reset" title="Volver al del tema" onClick={() => onPatch({ [key]: '' })}>Tema</button>}
        <input type="color" value={cfg[key] || theme} onChange={(e) => onPatch({ [key]: e.target.value })} aria-label={label} />
      </span>
    </div>
  );
  // Ventana centrada como la de TradingView (antes, un panel encajado en el gráfico).
  return createPortal(
    <div className="xp-indmodal__backdrop" onPointerDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
    <div className="xp-set" ref={boxRef} tabIndex={-1} role="dialog" aria-modal="true" aria-label="Ajustes del gráfico" onKeyDown={(e) => { if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); onClose(); } }}>
      <div className="xp-set__head">
        <strong>Ajustes del gráfico</strong>
        <button type="button" className="xp-cmp__close" aria-label="Cerrar" onClick={onClose}><ChartIcon name="close" /></button>
      </div>
      <div className="xp-set__body">
        <div className="xp-set__tabs" role="tablist" aria-label="Secciones" onKeyDown={tabKeys(SETTINGS_TABS.map(([id]) => id), tab, setTab)}>
          {SETTINGS_TABS.map(([id, label]) => (
            <button key={id} type="button" role="tab" aria-selected={tab === id} tabIndex={tab === id ? 0 : -1} className={tab === id ? 'on' : ''} onClick={() => setTab(id)}>{label}</button>
          ))}
        </div>
        <div className="xp-set__page" role="tabpanel">
          {tab === 'symbol' && (
            <>
              <div className="xp-set__title">Velas</div>
              <label className="xp-set__row">Alcista <input type="color" value={cfg.up} onChange={(e) => onPatch({ up: e.target.value })} aria-label="Color alcista" /></label>
              <label className="xp-set__row">Bajista <input type="color" value={cfg.down} onChange={(e) => onPatch({ down: e.target.value })} aria-label="Color bajista" /></label>
              {flag('borders', 'Bordes')}
              {flag('wicks', 'Mechas')}
            </>
          )}
          {tab === 'status' && (
            <>
              <div className="xp-set__title">Símbolo</div>
              {flag('statusOhlc', 'Valores de la vela (A, M, m, C)')}
              {flag('statusChange', 'Cambio de la vela')}
              {flag('statusVolume', 'Volumen')}
              <div className="xp-set__title">Indicadores</div>
              {flag('indValues', 'Valores de los indicadores')}
            </>
          )}
          {tab === 'scales' && (
            <>
              <div className="xp-set__title">Escala de precios</div>
              <label className="xp-set__row">Modo
                <select value={extra.scale} onChange={(e) => extra.setScale(e.target.value as ScaleMode)}>
                  {SCALES.map(([m, , title]) => <option key={m} value={m}>{title.replace('Escala ', '')}</option>)}
                </select>
              </label>
              {check('Invertir escala', extra.inverted, extra.setInverted)}
              <label className="xp-set__row">Posición
                <select value={extra.side} onChange={(e) => extra.setSide(e.target.value as 'right' | 'left')}>
                  <option value="right">Derecha</option>
                  <option value="left">Izquierda</option>
                </select>
              </label>
              <div className="xp-set__title">Etiquetas</div>
              {check('Últimos valores de los indicadores', extra.indLabels, extra.setIndLabels)}
              {check('Cuenta atrás hasta el cierre de la vela', extra.countdown, extra.setCountdown)}
              {flag('highLow', 'Máximo y mínimo de lo visible')}
              {flag('prevClose', 'Cierre anterior')}
            </>
          )}
          {tab === 'canvas' && (
            <>
              <div className="xp-set__title">Fondo</div>
              {color('bg', 'Color de fondo', isDarkTheme() ? '#131722' : '#ffffff')}
              <div className="xp-set__title">Rejilla</div>
              {flag('vertGrid', 'Líneas verticales')}
              {flag('horzGrid', 'Líneas horizontales')}
              {color('gridColor', 'Color de la rejilla', isDarkTheme() ? '#2a2e39' : '#f0f3fa')}
              <div className="xp-set__title">Cruz del cursor</div>
              <label className="xp-set__row">Trazo
                <select value={cfg.crossStyle} onChange={(e) => onPatch({ crossStyle: e.target.value })}>
                  {CROSS_STYLES.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
                </select>
              </label>
              <div className="xp-set__title">Marca de agua</div>
              {flag('watermark', 'Símbolo de fondo')}
            </>
          )}
          {tab === 'events' && (
            <>
              {flag('dividends', 'Dividendos (D en la base de la vela)')}
              {flag('sessionBreaks', 'Separadores de sesión (en intradía)')}
            </>
          )}
        </div>
      </div>
      <div className="xp-set__foot">
        <button type="button" className="btn btn--small" onClick={onReset}>Restablecer</button>
        <button type="button" className="btn btn--small btn--primary" onClick={onClose}>Aceptar</button>
      </div>
    </div>
    </div>,
    chartModalHost(),
  );
}
