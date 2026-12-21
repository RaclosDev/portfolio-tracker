import type { ChartDrawing } from '@/shared';
import { useState } from 'react';
import {
  DEFAULT_DRAWING_COLOR,
  DRAWING_COLORS,
  newDrawingId,
  TEXT_TYPES,
  parseLevels,
  FIB_EXT_LEVELS,
  FIB_LEVELS,
} from '../chartDrawing.ts';
import { ChartIcon } from '../chartIcons.tsx';
import { STEPS, STYLES } from './constants.ts';

/** Plantilla de estilo de un tipo de dibujo (5.7 de TradingView): color, grosor, trazo y niveles. */
export interface DrawTpl {
  id: string;
  name: string;
  type: ChartDrawing['type'];
  color?: string;
  width?: number;
  style?: ChartDrawing['style'];
  levels?: number[];
  /** Se aplica sola a los dibujos nuevos de ese tipo. */
  def?: boolean;
}

export const isDrawTpl = (v: unknown): v is DrawTpl => {
  const t = v as DrawTpl;
  return !!t && typeof t.id === 'string' && typeof t.name === 'string' && typeof t.type === 'string';
};

export const tplStyle = (t: DrawTpl): Partial<ChartDrawing> => ({ color: t.color, width: t.width, style: t.style, levels: t.levels });

export interface EditBarProps {
  drawing: ChartDrawing;
  /** Todos los dibujos bloqueados. */
  locked: boolean;
  onPatch: (patch: Partial<ChartDrawing>) => void;
  onRemove: () => void;
  /** Clonar el dibujo y llevarlo al frente o al fondo (el orden en que se pintan). */
  onClone: () => void;
  onOrder: (where: 'front' | 'back') => void;
  /** Aviso al cruzar la línea (las de tendencia, rayos y horizontales). */
  onAlert?: () => void;
  /** Plantillas de estilo de este tipo de dibujo. */
  templates: DrawTpl[];
  onTemplates: (next: (all: DrawTpl[]) => DrawTpl[]) => void;
  /** Dibujos seleccionados (con Ctrl + clic), para decirlo en la barra. */
  count: number;
}

export const FIB_DEFAULTS: Partial<Record<ChartDrawing['type'], readonly number[]>> = { fib: FIB_LEVELS, fibext: FIB_EXT_LEVELS, fibchannel: [0, 0.382, 0.5, 0.618, 1, 1.618, 2.618] };

/** Barra flotante del dibujo seleccionado: color, grosor, estilo, texto, bloqueo y borrar. */
export function EditBar({ drawing: d, locked, onPatch, onRemove, onClone, onOrder, onAlert, templates, onTemplates, count }: EditBarProps) {
  const [text, setText] = useState(d.text ?? '');
  const [tplName, setTplName] = useState('');
  const saveTpl = () => {
    const name = tplName.trim();
    if (!name) return;
    const t: DrawTpl = { id: newDrawingId(), name: name.slice(0, 40), type: d.type, color: d.color, width: d.width, style: d.style, levels: d.levels };
    onTemplates((all) => [...all.filter((x) => !(x.type === d.type && x.name === t.name)), t].slice(-60));
    setTplName('');
  };
  const fibDefault = FIB_DEFAULTS[d.type];
  const levelsText = (l: readonly number[]) => l.map((x) => x.toLocaleString('es-ES')).join('; ');
  const [levels, setLevels] = useState(() => (fibDefault ? levelsText(d.levels ?? fibDefault) : ''));
  const color = d.color ?? DEFAULT_DRAWING_COLOR;
  const lineLike = !TEXT_TYPES.has(d.type) && !['long', 'short', 'pricelabel', 'flag'].includes(d.type);
  const off = locked || !!d.locked;
  return (
    <div className="xp-candles__edit" role="toolbar" aria-label="Dibujo seleccionado">
      {count > 1 && <span className="xp-candles__count" title="Ctrl + clic suma o quita dibujos de la selección">{count} dibujos</span>}
      {d.type !== 'long' && d.type !== 'short' && DRAWING_COLORS.map((c) => (
        <button
          key={c}
          type="button"
          className={`xp-candles__swatch${color === c ? ' on' : ''}`}
          style={{ background: c }}
          aria-label={`Color ${c}`}
          aria-pressed={color === c}
          disabled={off}
          onClick={() => onPatch({ color: c })}
        />
      ))}
      {lineLike && (
        <>
          <select aria-label="Grosor" value={d.width ?? 2} disabled={off} onChange={(e) => onPatch({ width: Number(e.target.value) })}>
            {[1, 2, 3, 4].map((w) => <option key={w} value={w}>{w} px</option>)}
          </select>
          <select aria-label="Estilo de línea" value={d.style ?? 'solid'} disabled={off} onChange={(e) => onPatch({ style: e.target.value as ChartDrawing['style'] })}>
            {STYLES.map(([s, label]) => <option key={s} value={s}>{label}</option>)}
          </select>
        </>
      )}
      {TEXT_TYPES.has(d.type) && (
        <input
          aria-label="Texto"
          value={text}
          maxLength={200}
          disabled={off}
          autoFocus={!off}
          onFocus={(e) => e.target.select()}
          onChange={(e) => setText(e.target.value)}
          onBlur={() => { if (text !== (d.text ?? '')) onPatch({ text }); }}
          onKeyDown={(e) => { if (e.key === 'Enter' || e.key === 'Escape') e.currentTarget.blur(); }}
        />
      )}
      {fibDefault && (
        <input
          className="xp-candles__levels"
          aria-label="Niveles de Fibonacci"
          title="Niveles separados por punto y coma (vacío: los de serie)"
          value={levels}
          disabled={off}
          onChange={(e) => setLevels(e.target.value)}
          onBlur={() => {
            if (!levels.trim()) { setLevels(levelsText(fibDefault)); onPatch({ levels: undefined }); return; }
            const next = parseLevels(levels);
            if (next) { setLevels(levelsText(next)); onPatch({ levels: next }); } else setLevels(levelsText(d.levels ?? fibDefault));
          }}
          onKeyDown={(e) => { if (e.key === 'Enter' || e.key === 'Escape') e.currentTarget.blur(); }}
        />
      )}
      {/* Visibilidad por intervalo, como en TradingView: en qué intervalos se ve el dibujo. */}
      <details className="xp-candles__vis">
        <summary title="Visibilidad por intervalo" aria-label="Visibilidad por intervalo"><ChartIcon name="eye" /></summary>
        <div>
          {STEPS.map(([s, , title]) => {
            const on = !d.hideOn?.includes(s);
            return (
              <label key={s}>
                <input
                  type="checkbox"
                  checked={on}
                  disabled={off}
                  onChange={() => {
                    const next = on ? [...(d.hideOn ?? []), s] : (d.hideOn ?? []).filter((x) => x !== s);
                    onPatch({ hideOn: next.length ? next : undefined });
                  }}
                />
                {title}
              </label>
            );
          })}
        </div>
      </details>
      {/* Plantillas de estilo: guardar el de este dibujo y aplicarlo a otros del mismo tipo. */}
      <details className="xp-candles__vis xp-candles__tpl">
        <summary title="Plantillas de estilo" aria-label="Plantillas de estilo"><ChartIcon name="templates" /></summary>
        <div>
          {templates.length === 0 && <p className="muted small">Sin plantillas de este dibujo.</p>}
          {templates.map((t) => (
            <div key={t.id} className="xp-candles__tplrow">
              <button type="button" disabled={off} title="Aplicar" onClick={() => onPatch(tplStyle(t))}>
                {t.color && <span className="xp-candles__swatch" style={{ background: t.color }} aria-hidden="true" />}
                <span>{t.name}</span>
              </button>
              <button
                type="button"
                className={t.def ? 'on' : ''}
                aria-pressed={!!t.def}
                title={t.def ? 'Ya no usar en los dibujos nuevos' : 'Usar en los dibujos nuevos de este tipo'}
                aria-label={`Predeterminada: ${t.name}`}
                onClick={() => onTemplates((all) => all.map((x) => (x.type === t.type ? { ...x, def: x.id === t.id ? !t.def : false } : x)))}
              >
                <ChartIcon name={t.def ? 'starOn' : 'star'} />
              </button>
              <button type="button" title="Borrar la plantilla" aria-label={`Borrar la plantilla ${t.name}`} onClick={() => onTemplates((all) => all.filter((x) => x.id !== t.id))}>
                <ChartIcon name="close" />
              </button>
            </div>
          ))}
          <form className="xp-candles__tplsave" onSubmit={(e) => { e.preventDefault(); saveTpl(); }}>
            <input aria-label="Nombre de la plantilla" placeholder="Guardar estilo como…" maxLength={40} value={tplName} onChange={(e) => setTplName(e.target.value)} />
            <button type="submit" className="icon-btn" disabled={!tplName.trim()} title="Guardar la plantilla" aria-label="Guardar la plantilla"><ChartIcon name="plus" /></button>
          </form>
        </div>
      </details>
      {onAlert && (
        <button type="button" className="icon-btn" title="Crear un aviso al cruzar esta línea" aria-label="Aviso al cruzar la línea" onClick={onAlert}>
          <ChartIcon name="bell" />
        </button>
      )}
      <button type="button" className="icon-btn" title="Clonar (Ctrl+arrastrar)" aria-label="Clonar" disabled={off} onClick={onClone}>
        <ChartIcon name="copy" />
      </button>
      <button type="button" className="icon-btn" title="Traer al frente" aria-label="Traer al frente" onClick={() => onOrder('front')}>
        <ChartIcon name="up" />
      </button>
      <button type="button" className="icon-btn" title="Enviar al fondo" aria-label="Enviar al fondo" onClick={() => onOrder('back')}>
        <ChartIcon name="down" />
      </button>
      <button
        type="button"
        className={`icon-btn${d.locked ? ' on' : ''}`}
        aria-pressed={!!d.locked}
        title={d.locked ? 'Desbloquear' : 'Bloquear'}
        aria-label={d.locked ? 'Desbloquear' : 'Bloquear'}
        disabled={locked}
        onClick={() => onPatch({ locked: !d.locked })}
      >
        <ChartIcon name="lock" />
      </button>
      <button type="button" className="icon-btn" title="Eliminar" aria-label="Eliminar" disabled={off} onClick={onRemove}>
        <ChartIcon name="trash" />
      </button>
    </div>
  );
}
