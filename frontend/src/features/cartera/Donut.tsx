import type { MouseEvent } from 'react';
import { money, pct } from '../../lib/format.ts';

/** Porciones con color propio (--chart-1…9 en styles.css, por orden de peso). El resto se agrupa en «Otros». */
const MAX_SLICES = 9;
const sliceColor = (s: Slice, i: number) => (s.rest ? 'var(--chart-rest)' : `var(--chart-${i + 1})`);

/** Ancho libre del agujero en px: con letra grande, el total encoge hasta caber (cada carácter ocupa unos 0,55 em). */
const HOLE = 98;

export interface Slice {
  label: string;
  value: number;
  /** La porción es un valor: al tocarla se abre su ficha. */
  ticker?: string;
  /** Sale siempre con su nombre, nunca dentro de «Otros». */
  always?: boolean;
  /** Las que no caben, juntas: por su marca y no por el nombre, que un bróker o un sector pueden llamarse «Otros». */
  rest?: boolean;
}

/** Anillo con el total en el centro y leyenda en columnas (nombre, importe y peso): reparto de la cartera. */
export function Donut({ title, slices, onOpen }: { title: string; slices: Slice[]; onOpen?: (ticker: string) => void }) {
  const sorted = slices.filter((s) => s.value > 0).sort((a, b) => b.value - a.value);
  const room = MAX_SLICES - sorted.filter((s) => s.always).length;
  const named = new Set(sorted.filter((s) => !s.always).slice(0, room));
  const shown = sorted.filter((s) => s.always || named.has(s));
  const rest = sorted.reduce((s, x) => (shown.includes(x) ? s : s + x.value), 0);
  if (rest > 0) shown.push({ label: `Otros ${sorted.length - MAX_SLICES}`, value: rest, rest: true });
  const total = shown.reduce((s, x) => s + x.value, 0);
  if (total <= 0) return <p className="muted small">No hay posiciones abiertas con valoración.</p>;
  const R = 60;
  const C = 2 * Math.PI * R;
  // Los pesos pequeños llevan un decimal para que no salgan varios «1 %» iguales.
  const share = (v: number) => pct(v / total, 1).replace('+', '');
  const center = money(total, 'EUR', 0);
  const keyOf = (s: Slice) => (s.rest ? 'rest' : `${s.ticker ?? ''}|${s.label}`);
  let offset = 0;
  return (
    <figure className="donut">
      <div className="donut__ring">
        <svg viewBox="0 0 160 160" role="img" aria-label={title}>
          <circle cx={80} cy={80} r={R} fill="none" stroke="var(--surface-2)" strokeWidth={18} />
          {shown.map((s, i) => {
            const len = (s.value / total) * C;
            const el = (
              <circle
                key={keyOf(s)}
                cx={80}
                cy={80}
                r={R}
                fill="none"
                stroke={sliceColor(s, i)}
                strokeWidth={18}
                strokeDasharray={`${Math.max(0, len - 1.5)} ${C}`}
                strokeDashoffset={-offset}
                transform="rotate(-90 80 80)"
                data-tip={`${s.label}: ${money(s.value, 'EUR', 2)} (${share(s.value)})`}
              />
            );
            offset += len;
            return el;
          })}
        </svg>
        <div className="donut__center" aria-hidden>
          <span className="num" style={{ fontSize: `min(var(--fs-lg), ${(HOLE / (center.length * 0.55)).toFixed(1)}px)` }}>{center}</span>
        </div>
      </div>
      <table className="donut__legend">
        <caption className="sr-only">{title}</caption>
        <tbody>
          {shown.map((s, i) => {
            const { ticker } = s;
            const open = ticker && onOpen
              ? (e: MouseEvent<HTMLTableRowElement>) => {
                // También al tocar las cifras, y en Safari, que no enfoca los botones al pulsarlos: al cerrar la ficha se vuelve aquí.
                e.currentTarget.querySelector('button')?.focus({ preventScroll: true });
                onOpen(ticker);
              }
              : undefined;
            const name = (
              <>
                <i style={{ background: sliceColor(s, i) }} aria-hidden />
                <span className="donut__label" title={s.label}>
                  {s.label}
                </span>
              </>
            );
            return (
              <tr key={keyOf(s)} className={open && 'row--click donut__open'} onClick={open}>
                <th scope="row">
                  {open ? <button type="button" className="name-btn donut__name">{name}</button> : <span className="donut__name">{name}</span>}
                </th>
                <td className="num">{money(s.value, 'EUR', 0)}</td>
                <td className="num donut__pct">{share(s.value)}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </figure>
  );
}
