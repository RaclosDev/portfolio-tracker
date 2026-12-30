import { DEFAULT_STATUS_NAMES, STATUS_DEFS, type Bands, type Colors, type StatusKey, type StatusNames } from '@/shared';
import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent, type PointerEvent } from 'react';
import { parseDecimal } from '../../lib/format.ts';

type Edge = keyof Bands;
const EDGES: Edge[] = ['veryNear', 'near', 'far'];
const STEP = 0.5;

const fmt = (v: number) => v.toLocaleString('es-ES', { maximumFractionDigits: 1 });
const snap = (v: number) => Math.round(v / STEP) * STEP;

/** Cada límite queda entre el anterior y el siguiente (muy cerca ≤ cerca ≤ lejos). */
function clampEdge(b: Bands, edge: Edge, v: number, max: number): number {
  const lo = edge === 'veryNear' ? STEP : edge === 'near' ? b.veryNear : b.near;
  const hi = edge === 'veryNear' ? b.near : edge === 'near' ? b.far : max;
  return Math.min(hi, Math.max(lo, snap(v)));
}

/** Campo de % con coma decimal: se puede escribir libremente y se ajusta al salir. */
function PctField({ value, onChange, onTyping, label }: { value: number; onChange: (v: number) => void; onTyping: (typing: boolean) => void; label: string }) {
  const [text, setText] = useState(fmt(value));
  const focused = useRef(false);
  useEffect(() => {
    if (!focused.current) setText(fmt(value));
  }, [value]);
  const commit = () => {
    focused.current = false;
    onTyping(false);
    const n = parseDecimal(text);
    const next = n != null && n > 0 && n <= 100 ? Math.max(0.1, Math.round(n * 10) / 10) : value;
    setText(fmt(next));
    // Al salir y no con cada tecla: a medias, «1» de «12» movería los otros límites.
    if (next !== value) onChange(next);
  };
  // «Atrás» quita el campo sin que pierda el foco.
  const leave = useRef(commit);
  useEffect(() => { leave.current = commit; });
  useEffect(() => () => { if (focused.current) leave.current(); }, []);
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
        onChange={(e) => { setText(e.target.value); onTyping(e.target.value !== fmt(value)); }}
        onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); }}
        onBlur={commit}
      />
      <span aria-hidden>%</span>
    </span>
  );
}

interface Props {
  bands: Bands;
  names: StatusNames;
  onBands: (b: Bands) => void;
  /** Hay un límite a medio escribir. */
  onTyping: (typing: boolean) => void;
  onNames: (n: StatusNames) => void;
  colors: Colors;
  onColor: (key: StatusKey | 'sell', value: string) => void;
}

/**
 * Arriba, la regla con los cinco estados y los límites arrastrables (también con el teclado: flechas ±0,5 %,
 * Re Pág/Av Pág ±5 %). Debajo, cada estado con su color,
 * su nombre y su tramo.
 */
export function BandsEditor({ bands, names, onBands, onTyping, onNames, colors, onColor }: Props) {
  // Escala fija mientras se edita, para que la barra no se mueva bajo el dedo; crece si hace falta.
  const [scaleBase] = useState(() => Math.max(30, Math.ceil((bands.far * 1.5) / 5) * 5));
  const max = Math.max(scaleBase, Math.ceil((bands.far * 1.15) / 5) * 5);
  const track = useRef<HTMLDivElement>(null);
  const dragging = useRef<Edge | null>(null);
  const [active, setActive] = useState<Edge | null>(null);
  /** El último límite tocado: si su etiqueta choca con otra, se ve la suya. */
  const [last, setLast] = useState<Edge>('veryNear');
  const [shown, setShown] = useState<string[]>([...EDGES, 'zero']);

  const name = (key: StatusKey) => names[key].trim() || DEFAULT_STATUS_NAMES[key];
  /** Lo escrito manda: la regla crece hasta donde haga falta y los otros límites se apartan para seguir en orden. */
  const type = (edge: Edge, v: number) => {
    const at = EDGES.indexOf(edge);
    onBands(Object.fromEntries(EDGES.map((e, i) => [e, i < at ? Math.min(bands[e], v) : i > at ? Math.max(bands[e], v) : v])) as unknown as Bands);
  };
  const set = (edge: Edge, v: number) => {
    const next = { ...bands, [edge]: clampEdge(bands, edge, v, max) };
    if (next[edge] !== bands[edge]) onBands(next);
  };
  const at = (v: number) => `${(Math.min(v, max) / max) * 100}%`;

  // Etiquetas que se tocan (límites juntos, letra grande, pantalla estrecha): solo la del límite activo.
  useLayoutEffect(() => {
    const el = track.current;
    if (!el) return;
    const measure = () => {
      const boxes = new Map([...el.querySelectorAll<HTMLElement>('[data-label]')].map((x) => [x.dataset.label!, x.getBoundingClientRect()]));
      const next: string[] = [];
      for (const k of [last, ...EDGES.filter((e) => e !== last), 'zero']) {
        const b = boxes.get(k);
        if (b && next.every((o) => boxes.get(o)!.right + 2 <= b.left || boxes.get(o)!.left - 2 >= b.right)) next.push(k);
      }
      setShown((prev) => (prev.length === next.length && next.every((k) => prev.includes(k)) ? prev : next));
    };
    measure();
    const ro = new ResizeObserver(measure);
    el.querySelectorAll('[data-label]').forEach((x) => ro.observe(x));
    ro.observe(el);
    return () => ro.disconnect();
  }, [bands, max, last]);
  const clash = (k: string) => (shown.includes(k) ? '' : ' is-hidden');

  /** Con los límites juntos, el de encima tapa al otro: manda el más cercano al dedo y, si coinciden, hacia dónde se tira. */
  const grab = (edge: Edge) => {
    dragging.current = edge;
    setActive(edge);
    setLast(edge);
    track.current?.querySelector<HTMLElement>(`[data-edge="${edge}"]`)?.focus();
  };
  const moved = useRef(false);
  const onPointerDown = (edge: Edge) => (e: PointerEvent<HTMLDivElement>) => {
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    moved.current = false;
    const rect = track.current!.getBoundingClientRect();
    const v = ((e.clientX - rect.left) / rect.width) * max;
    const far = (x: Edge) => Math.abs(bands[x] - v);
    grab(EDGES.reduce((a, x) => (far(x) < far(a) ? x : a), edge));
  };
  const onPointerMove = (e: PointerEvent<HTMLDivElement>) => {
    let edge = dragging.current;
    const rect = track.current?.getBoundingClientRect();
    if (!edge || !rect) return;
    const v = ((e.clientX - rect.left) / rect.width) * max;
    if (!moved.current) {
      const way = Math.sign(snap(v) - bands[edge]);
      if (!way) return;
      moved.current = true;
      const joined = EDGES.filter((x) => bands[x] === bands[edge!]);
      edge = way < 0 ? joined[0]! : joined.at(-1)!;
      if (edge !== dragging.current) grab(edge);
    }
    set(edge, v);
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
        return <span className="bands__range-text">Le falta más de un {fmt(bands.far)}{'\u00a0'}%</span>;
      default: {
        const from = key === 'veryNear' ? 0 : key === 'near' ? bands.veryNear : bands.near;
        return (
          <>
            <span className="bands__range-text">Le falta de {fmt(from)}{'\u00a0'}%{'\u00a0'}a</span>
            <PctField label={`Hasta qué % es «${name(key)}»`} value={bands[key]} onTyping={onTyping} onChange={(v) => type(key, v)} />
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

  return (
    <div className="bands">
      <div className="bands__card">
        <div className="bands__scale">
          <div className="bands__zone">
            <span className="bands__seg bands__seg--reached" />
          </div>
          <div className="bands__track" ref={track} onPointerMove={onPointerMove} onPointerUp={onPointerUp} onPointerCancel={onPointerUp}>
            {segments.map((s) => (
              <span key={s.key} className="bands__part" style={{ left: at(s.from), width: `calc(${at(s.to)} - ${at(s.from)})` }}>
                <span className={`bands__seg bands__seg--${s.key}`} />
              </span>
            ))}
            <span className={`bands__tick${clash('zero')}`} data-label="zero" style={{ left: 0 }}>0 %</span>
            {EDGES.map((edge) => (
              <div
                key={edge}
                className={`bands__handle${active === edge ? ' is-active' : ''}${last === edge ? ' is-last' : ''}`}
                data-edge={edge}
                style={{ left: at(bands[edge]) }}
                role="slider"
                tabIndex={0}
                aria-label={`Límite entre «${name(edge)}» y el siguiente`}
                aria-valuemin={0}
                aria-valuemax={max}
                aria-valuenow={bands[edge]}
                aria-valuetext={`${fmt(bands[edge])} %`}
                onPointerDown={onPointerDown(edge)}
                onFocus={() => setLast(edge)}
                onKeyDown={onKey(edge)}
              >
                <span className={`bands__value${clash(edge)}`} data-label={edge}>{fmt(bands[edge])} %</span>
                <span className="bands__knob" />
              </div>
            ))}
          </div>
        </div>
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
