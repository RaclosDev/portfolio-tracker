import { useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { ChartIcon } from '../chartIcons.tsx';
import { chartModalHost, useModalFocus } from './useModalFocus.ts';
import {
  INDICATOR_DEFS,
  indicatorLabel,
  TEMPLATES,
  type Indicator,
  type IndicatorDef,
  type IndKind,
} from '../indicators.ts';

/** Un indicador puesto: color, nombre, sus parámetros, ocultar y quitar. */
export type CatalogGroup = { g: string; label: string; items: IndicatorDef[] };

/**
 * Ventana de indicadores como la de TradingView: centrada, con el buscador arriba, las categorías a la izquierda y la
 * lista a la derecha. Un clic añade el indicador (y la ventana sigue abierta para añadir más); los ajustes de cada uno
 * se cambian con su engranaje, aquí en «En el gráfico» o en la leyenda.
 */
export function IndicatorsModal({ query, onQuery, indicators, catalog, onAdd, onTemplate, onSettings, onToggle, onRemove, onRemoveAll, onClose }: {
  query: string;
  onQuery: (q: string) => void;
  indicators: Indicator[];
  catalog: CatalogGroup[];
  onAdd: (kind: IndKind) => void;
  onTemplate: (items: (typeof TEMPLATES)[number]['items']) => void;
  onSettings: (id: string) => void;
  onToggle: (ind: Indicator) => void;
  onRemove: (id: string) => void;
  onRemoveAll: () => void;
  onClose: () => void;
}) {
  const [nav, setNav] = useState<string>('all');
  const boxRef = useRef<HTMLDivElement>(null);
  useModalFocus(boxRef, onClose);
  const searching = query.trim().length > 0;
  const view = searching ? 'all' : nav;
  const groups = view === 'all' ? catalog : catalog.filter((c) => c.g === view);
  const onChart = (kind: IndKind) => indicators.filter((i) => i.kind === kind).length;
  const navBtn = (id: string, label: string, count?: number) => (
    <button key={id} type="button" className={view === id ? 'on' : ''} aria-pressed={view === id} onClick={() => { setNav(id); onQuery(''); }}>
      <span>{label}</span>
      {count != null && <small>{count}</small>}
    </button>
  );
  return createPortal(
    <div className="xp-indmodal__backdrop" onPointerDown={(e) => { if (e.target === e.currentTarget) onClose(); }}>
      <div
        className="xp-indmodal"
        ref={boxRef}
        tabIndex={-1}
        role="dialog"
        aria-modal="true"
        aria-label="Indicadores"
        onKeyDown={(e) => {
          if (e.key !== 'Escape') return;
          e.preventDefault(); // dentro de la ficha (un <dialog>), que no la cierre también
          e.stopPropagation();
          // Primero se borra lo escrito; con el buscador vacío, Escape cierra.
          if (query) onQuery('');
          else onClose();
        }}
      >
        <header className="xp-indmodal__head">
          <strong>Indicadores</strong>
          <button type="button" className="xp-indmodal__x" aria-label="Cerrar indicadores" title="Cerrar" onClick={onClose}>
            <ChartIcon name="close" />
          </button>
        </header>
        <div className="xp-indmodal__search">
          <ChartIcon name="search" />
          <input
            type="search"
            placeholder="Buscar"
            aria-label="Buscar indicador"
            value={query}
            // En el móvil no: sacaría el teclado antes de ver la lista.
            autoFocus={!matchMedia('(pointer: coarse)').matches}
            onChange={(e) => onQuery(e.target.value)}
          />
        </div>
        <div className="xp-indmodal__body">
          <nav className="xp-indmodal__nav" aria-label="Categorías">
            {indicators.length > 0 && navBtn('chart', 'En el gráfico', indicators.length)}
            {navBtn('templates', 'Plantillas')}
            <span className="xp-indmodal__navtitle">Integrados</span>
            {navBtn('all', 'Todos')}
            {catalog.map((c) => navBtn(c.g, c.label))}
          </nav>
          <div className="xp-indmodal__list">
            {view === 'chart' ? (
              <>
                <div className="xp-indmodal__listhead">
                  <span>En el gráfico</span>
                  <button type="button" className="xp-indmodal__link" onClick={onRemoveAll}>Quitar todos</button>
                </div>
                {indicators.map((ind) => {
                  const label = indicatorLabel(ind);
                  return (
                    <div key={ind.id} className={`xp-indmodal__row is-chart${ind.hidden ? ' is-off' : ''}`}>
                      <i className="xp-indmodal__dot" style={{ background: ind.color }} aria-hidden="true" />
                      <span className="xp-indmodal__name">{INDICATOR_DEFS[ind.kind].name}</span>
                      <small className="xp-indmodal__short">{label}</small>
                      <span className="xp-indmodal__actions">
                        <button type="button" title="Ajustes" aria-label={`Ajustes de ${label}`} onClick={() => onSettings(ind.id)}><ChartIcon name="settings" /></button>
                        <button type="button" title={ind.hidden ? 'Mostrar' : 'Ocultar'} aria-label={`${ind.hidden ? 'Mostrar' : 'Ocultar'} ${label}`} aria-pressed={!ind.hidden} onClick={() => onToggle(ind)}><ChartIcon name={ind.hidden ? 'eyeOff' : 'eye'} /></button>
                        <button type="button" title="Quitar" aria-label={`Quitar ${label}`} onClick={() => onRemove(ind.id)}><ChartIcon name="trash" /></button>
                      </span>
                    </div>
                  );
                })}
              </>
            ) : view === 'templates' ? (
              <>
                <div className="xp-indmodal__listhead"><span>Plantillas</span></div>
                {TEMPLATES.map((t) => (
                  <button key={t.id} type="button" className="xp-indmodal__row" onClick={() => onTemplate(t.items)}>
                    <span className="xp-indmodal__name">{t.label}</span>
                    <small className="xp-indmodal__short">{t.title}</small>
                  </button>
                ))}
              </>
            ) : (
              <>
                {groups.map(({ g, label, items }) => (
                  <section key={g} aria-label={label}>
                    <div className="xp-indmodal__listhead"><span>{label}</span></div>
                    {items.map((d) => {
                      const n = onChart(d.kind);
                      return (
                        <button key={d.kind} type="button" className="xp-indmodal__row" onClick={() => onAdd(d.kind)}>
                          <span className="xp-indmodal__name">{d.name}</span>
                          {n > 0 && <small className="xp-indmodal__count" title="En el gráfico">{n > 1 ? `✓ ${n}` : '✓'}</small>}
                          <small className="xp-indmodal__short">{d.short}</small>
                        </button>
                      );
                    })}
                  </section>
                ))}
                {groups.length === 0 && <p className="xp-indmodal__empty">Ningún indicador con «{query.trim()}».</p>}
              </>
            )}
          </div>
        </div>
      </div>
    </div>,
    chartModalHost(),
  );
}
