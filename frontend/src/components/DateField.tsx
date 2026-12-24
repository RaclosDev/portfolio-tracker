import { useId, useRef, useState, type KeyboardEvent, type ReactNode, type SyntheticEvent } from 'react';
import { localToday } from '@/shared';
import { Icon } from './Icon.tsx';

const DOW = ['L', 'M', 'X', 'J', 'V', 'S', 'D'];
const MONTH = new Intl.DateTimeFormat('es-ES', { month: 'long', year: 'numeric', timeZone: 'UTC' });
const SHORT_MONTH = new Intl.DateTimeFormat('es-ES', { month: 'short', timeZone: 'UTC' });
const LONG = new Intl.DateTimeFormat('es-ES', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'UTC' });

const pad = (n: number) => String(n).padStart(2, '0');
const iso = (y: number, m: number, d: number) => new Date(Date.UTC(y, m, d)).toISOString().slice(0, 10);
const shift = (date: string, days: number) => new Date(Date.parse(date) + days * 86_400_000).toISOString().slice(0, 10);
const shown = (date: string) => `${date.slice(8, 10)}/${date.slice(5, 7)}/${date.slice(0, 4)}`;

/**
 * Campo de fecha con el calendario de la app (el `<input type="date">` abre el del navegador, que no
 * admite estilos). Valor en `AAAA-MM-DD`; vacío si `clearable` y no hay fecha.
 */
export function DateField({
  value,
  onChange,
  min,
  max,
  allowed,
  clearable = false,
  id,
  label,
  className = '',
  trigger,
  disabled,
  errorId,
}: {
  value: string;
  onChange: (value: string) => void;
  min?: string;
  max?: string;
  /** Días elegibles dentro de [min, max] (p. ej. solo los que tienen dato). */
  allowed?: (date: string) => boolean;
  clearable?: boolean;
  id?: string;
  /** Nombre accesible si no hay `<label>`. */
  label?: string;
  className?: string;
  /** Texto o icono del botón que abre el calendario, para elegir una fecha y ya está (sin enseñar la de ahora). */
  trigger?: ReactNode;
  disabled?: boolean;
  /** Id del mensaje de error, si la fecha no vale. */
  errorId?: string;
}) {
  const popId = useId();
  const btn = useRef<HTMLButtonElement>(null);
  const pop = useRef<HTMLDivElement>(null);
  const today = localToday();
  const start = value || (max && max < today ? max : min && min > today ? min : today);
  const [view, setView] = useState(start.slice(0, 7));
  /** El título sube de días a meses y de meses a años: una fecha antigua costaba un toque por mes. */
  const [level, setLevel] = useState<'days' | 'months' | 'years'>('days');

  const [year, month] = view.split('-').map(Number) as [number, number];
  const days = new Date(Date.UTC(year, month, 0)).getUTCDate();
  const lead = (new Date(Date.UTC(year, month - 1, 1)).getUTCDay() + 6) % 7;
  const ok = (d: string) => (!min || d >= min) && (!max || d <= max) && (!allowed || allowed(d));
  /** Primer año de la página de doce. */
  const page = year - (year % 12);
  /** Desde y hasta dónde llega lo que se ve, para saber si hay algo antes o después. */
  const [from, to] = level === 'days' ? [iso(year, month - 1, 1), iso(year, month, 0)]
    : level === 'months' ? [iso(year, 0, 1), iso(year, 11, 31)] : [iso(page, 0, 1), iso(page + 11, 11, 31)];
  const prevOff = !!min && from <= min;
  const nextOff = !!max && to >= max;
  const move = (by: 1 | -1) => setView(level === 'days' ? iso(year, month - 1 + by, 1).slice(0, 7) : `${year + by * (level === 'months' ? 1 : 12)}-${pad(month)}`);
  const inRange = (a: string, b: string) => (!min || b >= min) && (!max || a <= max);
  const step = level === 'days' ? 'Mes' : level === 'months' ? 'Año' : 'Años';

  const place = () => {
    const b = btn.current?.getBoundingClientRect();
    const p = pop.current;
    if (!b || !p) return;
    p.style.left = `${Math.min(Math.max(8, b.left), window.innerWidth - p.offsetWidth - 8)}px`;
    const below = window.innerHeight - b.bottom - 8;
    // Si no cabe ni debajo ni encima, se sube lo justo para que se vean todos los días.
    p.style.top = `${Math.max(8, below < p.offsetHeight + 6 && b.top > below ? b.top - 6 - p.offsetHeight : Math.min(b.bottom + 6, window.innerHeight - 8 - p.offsetHeight))}px`;
  };
  const focusDay = (date: string) => {
    setView(date.slice(0, 7));
    requestAnimationFrame(() => pop.current?.querySelector<HTMLButtonElement>(`[data-date="${date}"]`)?.focus());
  };
  const onToggle = (e: SyntheticEvent) => {
    const open = (e.nativeEvent as ToggleEvent).newState === 'open';
    btn.current?.setAttribute('aria-expanded', String(open));
    if (!open) return;
    setLevel('days');
    place();
    focusDay(start);
  };
  const pick = (date: string) => {
    pop.current?.hidePopover();
    if (date !== value) onChange(date);
    btn.current?.focus();
  };
  const onKeyDown = (e: KeyboardEvent) => {
    // Esc cierra solo el calendario (lo hace el navegador), no el formulario o la ficha donde está.
    if (e.key === 'Escape') return e.stopPropagation();
    const at = (document.activeElement as HTMLElement | null)?.dataset.date;
    if (!at) return;
    const step = { ArrowLeft: -1, ArrowRight: 1, ArrowUp: -7, ArrowDown: 7 }[e.key];
    const to = step ? shift(at, step) : e.key === 'PageUp' ? iso(year, month - 2, +at.slice(8)) : e.key === 'PageDown' ? iso(year, month, +at.slice(8)) : null;
    if (!to) return;
    e.preventDefault();
    e.stopPropagation(); // si está dentro de un menú, las flechas son del calendario
    if ((!min || to >= min) && (!max || to <= max)) focusDay(to);
  };

  return (
    <>
      <button
        ref={btn}
        id={id}
        type="button"
        className={trigger ? className : `select-menu date-field ${value ? '' : 'date-field--empty'} ${className}`.trim()}
        disabled={disabled}
        popoverTarget={popId}
        aria-haspopup="dialog"
        aria-invalid={errorId ? true : undefined}
        aria-describedby={errorId}
        aria-label={trigger ? label : label ? `${label}: ${value ? LONG.format(new Date(value)) : 'sin fecha'}` : undefined}
      >
        {trigger ?? <>
          <span className="select-menu__value">{value ? shown(value) : 'Sin fecha'}</span>
          <Icon name="calendar" size={16} />
        </>}
      </button>
      <div ref={pop} id={popId} popover="auto" role="dialog" aria-label={label ?? 'Elegir fecha'} className="list-menu date-pop" onToggle={onToggle} onKeyDown={onKeyDown}>
        <div className="date-pop__head">
          <button type="button" className="date-pop__nav date-pop__nav--prev" aria-label={`${step} anterior${level === 'years' ? 'es' : ''}`} disabled={prevOff} onClick={() => move(-1)}>
            <Icon name="chevron" size={16} />
          </button>
          <button type="button" className="date-pop__title" aria-live="polite" title={level === 'days' ? 'Elegir mes y año' : undefined} onClick={() => setLevel(level === 'days' ? 'months' : level === 'months' ? 'years' : 'days')}>
            {level === 'days' ? MONTH.format(new Date(Date.UTC(year, month - 1, 1))) : level === 'months' ? year : `${page} – ${page + 11}`}
          </button>
          <button type="button" className="date-pop__nav date-pop__nav--next" aria-label={`${step} siguiente${level === 'years' ? 's' : ''}`} disabled={nextOff} onClick={() => move(1)}>
            <Icon name="chevron" size={16} />
          </button>
        </div>
        {level !== 'days' && (
          <div className="date-pop__grid date-pop__grid--wide">
            {Array.from({ length: 12 }, (_, i) => {
              const y = level === 'years' ? page + i : year;
              const m = level === 'years' ? month : i + 1;
              return (
                <button
                  key={i}
                  type="button"
                  className="date-pop__day"
                  disabled={level === 'years' ? !inRange(iso(y, 0, 1), iso(y, 11, 31)) : !inRange(iso(y, i, 1), iso(y, i + 1, 0))}
                  aria-pressed={value.startsWith(level === 'years' ? String(y) : `${y}-${pad(m)}`)}
                  onClick={() => {
                    setView(`${y}-${pad(m)}`);
                    setLevel(level === 'years' ? 'months' : 'days');
                  }}
                >
                  {level === 'years' ? y : SHORT_MONTH.format(new Date(Date.UTC(y, i, 1)))}
                </button>
              );
            })}
          </div>
        )}
        {level === 'days' && <div className="date-pop__grid">
          {DOW.map((d, i) => <span key={i} className="date-pop__dow" aria-hidden>{d}</span>)}
          {Array.from({ length: lead }, (_, i) => <span key={`l${i}`} />)}
          {Array.from({ length: days }, (_, i) => {
            const date = `${view}-${pad(i + 1)}`;
            return (
              <button
                key={date}
                type="button"
                className="date-pop__day"
                data-date={date}
                disabled={!ok(date)}
                aria-pressed={date === value}
                aria-current={date === today ? 'date' : undefined}
                aria-label={LONG.format(new Date(date))}
                onClick={() => pick(date)}
              >
                {i + 1}
              </button>
            );
          })}
        </div>}
        {(ok(today) || (clearable && value)) && (
          <div className="date-pop__foot">
            {clearable && value ? <button type="button" className="date-pop__link" onClick={() => pick('')}>Quitar fecha</button> : <span />}
            {ok(today) && <button type="button" className="date-pop__link" onClick={() => pick(today)}>Hoy</button>}
          </div>
        )}
      </div>
    </>
  );
}
