import { DEFAULT_STATUS_NAMES, levelStatus, STATUS_DEFS, type Bands, type Colors, type StatusKey, type StatusNames } from '@/shared';
import { useEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { parseDecimal } from '../../lib/format.ts';

type Edge = keyof Bands;
const EDGES: Edge[] = ['veryNear', 'near', 'far'];
const STEP = 0.5;

const fmt = (v: number) => v.toLocaleString('es-ES', { maximumFractionDigits: 1 });
const money = (v: number) => v.toLocaleString('es-ES', { maximumFractionDigits: 2 });
const snap = (v: number) => Math.round(v / STEP) * STEP;

/** Cada límite queda entre el anterior y el siguiente (muy cerca ≤ cerca ≤ lejos). */
function clampEdge(b: Bands, edge: Edge, v: number, max: number): number {
  const lo = edge === 'veryNear' ? STEP : edge === 'near' ? b.veryNear : b.near;
  const hi = edge === 'veryNear' ? b.near : edge === 'near' ? b.far : max;
  return Math.min(hi, Math.max(lo, snap(v)));
}

/** Campo de % con coma decimal: se puede escribir libremente y se ajusta al salir. */
function PctField({ value, onChange, label }: { value: number; onChange: (v: number) => void; label: string }) {
  const [text, setText] = useState(fmt(value));
  const focused = useRef(false);
  useEffect(() => {
    if (!focused.current) setText(fmt(value));
  }, [value]);
  return (
    <span className="bands__pct">
      <input
        type="text"
        inputMode="decimal"
        aria-label={label}
        value={text}
        onFocus={(e) => {
          focused.current = true;
          e.currentTarget.select();
        }}
        onChange={(e) => {
          setText(e.target.value);
          const n = parseDecimal(e.target.value);
          if (n != null && n > 0 && n <= 100) onChange(n);
        }}
        onBlur={() => {
          focused.current = false;
          setText(fmt(value));
        }}
      />
      <span aria-hidden>%</span>
    </span>
  );
}

interface Props {
  bands: Bands;
  names: StatusNames;
  onBands: (b: Bands) => void;
  onNames: (n: StatusNames) => void;
  colors: Colors;
  onColor: (key: StatusKey | 'sell', value: string) => void;
}

/**
 * Arriba, la regla con los cinco estados y los límites arrastrables (también con el teclado: flechas ±0,5 %,
 * Re Pág/Av Pág ±5 %) y un ejemplo con números que cambia al moverlos. Debajo, cada estado con su color,
 * su nombre y su tramo.
 */
export function BandsEditor({ bands, names, onBands, onNames, colors, onColor }: Props) {
  // Escala fija mientras se edita, para que la barra no se mueva bajo el dedo; crece si hace falta.
  const [scaleBase] = useState(() => Math.max(30, Math.ceil((bands.far * 1.5) / 5) * 5));
  const max = Math.max(scaleBase, Math.ceil((bands.far * 1.15) / 5) * 5);
  const track = useRef<HTMLDivElement>(null);
  const dragging = useRef<Edge | null>(null);
  const [active, setActive] = useState<Edge | null>(null);

  const name = (key: StatusKey) => names[key].trim() || DEFAULT_STATUS_NAMES[key];
  const set = (edge: Edge, v: number) => {
    const next = { ...bands, [edge]: clampEdge(bands, edge, v, max) };
    if (next[edge] !== bands[edge]) onBands(next);
  };
  const at = (v: number) => `${(Math.min(v, max) / max) * 100}%`;

  const onPointerDown = (edge: Edge) => (e: PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    e.currentTarget.focus();
    dragging.current = edge;
    setActive(edge);
  };
  const onPointerMove = (e: PointerEvent<HTMLDivElement>) => {
    const edge = dragging.current;
    const rect = track.current?.getBoundingClientRect();
    if (!edge || !rect) return;
    set(edge, ((e.clientX - rect.left) / rect.width) * max);
  };
  const onPointerUp = () => {
    dragging.current = null;
    setActive(null);
  };

  const onKey = (edge: Edge) => (e: KeyboardEvent<HTMLDivElement>) => {
    const delta = { ArrowRight: STEP, ArrowUp: STEP, ArrowLeft: -STEP, ArrowDown: -STEP, PageUp: 5, PageDown: -5 }[e.key];
    if (delta != null) set(edge, bands[edge] + delta);
    else if (e.key === 'Home') set(edge, 0);
    else if (e.key === 'End') set(edge, max);
    else return;
    e.preventDefault();
  };

  const range = (key: StatusKey) => {
    switch (key) {
      case 'reached':
        return <span className="bands__range-text">El precio ya ha llegado al tuyo</span>;
      case 'veryFar':
        return <span className="bands__range-text">Le falta más de un {fmt(bands.far)} %</span>;
      default: {
        const from = key === 'veryNear' ? 0 : key === 'near' ? bands.veryNear : bands.near;
        return (
          <>
            <span className="bands__range-text">Le falta de {fmt(from)} % a</span>
            <PctField label={`Hasta qué % es «${name(key)}»`} value={bands[key]} onChange={(v) => set(key, v)} />
          </>
        );
      }
    }
  };

  const segments: { key: StatusKey; from: number; to: number }[] = [
    { key: 'veryNear', from: 0, to: bands.veryNear },
    { key: 'near', from: bands.veryNear, to: bands.near },
    { key: 'far', from: bands.near, to: bands.far },
    { key: 'veryFar', from: bands.far, to: max },
  ];

  // Ejemplo con un precio de 100: el % que falta coincide con los euros, y se entiende a la primera.
  const sampleDist = snap((bands.veryNear + bands.near) / 2) || bands.near;
  const sampleLevel = 100 - sampleDist;
  const sampleStatus = levelStatus(sampleLevel, 100, bands) as StatusKey;

  return (
    <div className="bands">
      <div className="bands__card">
        <div className="bands__scale">
          <div className="bands__zone">
            <span className="bands__seg bands__seg--reached" />
            <span className="bands__label bands__label--zone">{name('reached')}</span>
          </div>
          <div className="bands__track" ref={track} onPointerMove={onPointerMove} onPointerUp={onPointerUp} onPointerCancel={onPointerUp}>
            {segments.map((s) => (
              <span key={s.key} className="bands__part" style={{ left: at(s.from), width: `calc(${at(s.to)} - ${at(s.from)})` }}>
                <span className={`bands__seg bands__seg--${s.key}`} />
                <span className="bands__label">{name(s.key)}</span>
              </span>
            ))}
            <span className="bands__tick" style={{ left: 0 }}>0 %</span>
            {EDGES.map((edge) => (
              <div
                key={edge}
                className={`bands__handle${active === edge ? ' is-active' : ''}`}
                style={{ left: at(bands[edge]) }}
                role="slider"
                tabIndex={0}
                aria-label={`Límite entre «${name(edge)}» y el siguiente`}
                aria-valuemin={0}
                aria-valuemax={max}
                aria-valuenow={bands[edge]}
                aria-valuetext={`${fmt(bands[edge])} %`}
                onPointerDown={onPointerDown(edge)}
                onKeyDown={onKey(edge)}
              >
                <span className="bands__value">{fmt(bands[edge])} %</span>
                <span className="bands__knob" />
              </div>
            ))}
          </div>
        </div>
        <p className="bands__hint">Arrastra los círculos o escribe los % abajo. El % es lo que le falta al precio para llegar al tuyo: caer hasta el de compra o subir hasta el de venta.</p>
        <p className="bands__example">
          <strong>Ejemplo.</strong> Cotiza a 100 € y tu precio de compra es {money(sampleLevel)} €: le falta caer un {fmt(sampleDist)} %, así que se
          marca como <span className={`bands__chip bands__chip--${sampleStatus}`}>{name(sampleStatus)}</span>.
        </p>
      </div>

      <ul className="bands__list" aria-label="Estados">
        {STATUS_DEFS.map(({ key }) => (
          <li key={key} className="bands__row">
            <label className={`bands__swatch bands__swatch--${key}`} title="Cambiar el color">
              <input type="color" aria-label={`Color de «${name(key)}»`} value={colors[key]} onChange={(e) => onColor(key, e.target.value)} />
            </label>
            <input
              type="text"
              className="bands__name"
              aria-label={`Nombre del estado «${DEFAULT_STATUS_NAMES[key]}»`}
              title="Escribe para renombrarlo"
              maxLength={24}
              value={names[key]}
              placeholder={DEFAULT_STATUS_NAMES[key]}
              onChange={(e) => onNames({ ...names, [key]: e.target.value })}
            />
            <span className="bands__range">{range(key)}</span>
          </li>
        ))}
        <li className="bands__row">
          <label className="bands__swatch bands__swatch--sell" title="Cambiar el color">
            <input type="color" aria-label="Color de «En zona de venta»" value={colors.sell} onChange={(e) => onColor('sell', e.target.value)} />
          </label>
          <span className="bands__name bands__name--fixed">En zona de venta</span>
          <span className="bands__range"><span className="bands__range-text">El precio ha subido hasta el tuyo de venta</span></span>
        </li>
      </ul>
    </div>
  );
}
