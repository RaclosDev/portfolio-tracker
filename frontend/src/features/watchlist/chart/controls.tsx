import { localToday } from '@/shared';
import { DateField } from '../../../components/DateField.tsx';
import { SelectMenu, type SelectOption } from '../../../components/SelectMenu.tsx';
import { parseInterval, type Step } from '../chartDrawing.ts';
import { BackClose } from '../../../components/backClose.ts';
import { useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent, type ReactNode } from 'react';
import { useMenuPopover } from '../../../components/useMenuPopover.ts';
import { ChartIcon, type IconName } from '../chartIcons.tsx';
import type { ScaleMode } from './constants.ts';
import { TIME_ZONES } from './constants.ts';
import { tzOffsetMin } from './time.ts';

/** Aviso de que las velas no han llegado (red o servidor), con su botón para volver a pedirlas. */
export function ChartError({ text, retrying, onRetry }: { text: string; retrying: boolean; onRetry: () => void }) {
  return (
    <p className="small xp-candles__msg" role="alert">
      {text}{' '}
      <button type="button" className="btn btn--small" disabled={retrying} onClick={onRetry}>
        {retrying ? 'Reintentando…' : 'Reintentar'}
      </button>
    </p>
  );
}

type Pick = (run: () => void) => void;

/**
 * Botón con su menú, en un popover: se ve entero aunque la barra se deslice y también a pantalla completa. `pick` cierra
 * el menú y hace la acción.
 */
export function BarMenu({ label, trigger, className = 'xp-candles__tb', disabled, minWidth = 220, onOpen, children }: {
  label: string; trigger: ReactNode; className?: string; disabled?: boolean; minWidth?: number; onOpen?: () => void; children: (pick: Pick) => ReactNode;
}) {
  const menu = useMenuPopover(minWidth);
  const [open, setOpen] = useState(false);
  /** Escape solo cierra el menú: ni la pantalla completa, ni la ventana, ni la ficha de detrás. */
  const onEscape = (e: ReactKeyboardEvent) => {
    if (e.key !== 'Escape' || !menu.pop.current?.matches(':popover-open')) return false;
    e.preventDefault();
    e.stopPropagation();
    menu.pop.current.hidePopover();
    menu.btn.current?.focus();
    return true;
  };
  const onKeyDown = (e: ReactKeyboardEvent) => {
    if (onEscape(e)) return;
    // Las letras y las flechas son del menú, no atajos del gráfico; dentro de un campo, del campo.
    e.stopPropagation();
    if (!/^(INPUT|SELECT|TEXTAREA)$/.test((e.target as HTMLElement).tagName)) menu.menuProps.onKeyDown(e);
  };
  return (
    <>
      <button ref={menu.btn} type="button" className={className} disabled={disabled} popoverTarget={menu.id} aria-haspopup="menu" aria-label={label} title={label} onClick={onOpen} onKeyDown={onEscape}>
        {trigger}
      </button>
      {open && matchMedia('(pointer: coarse)').matches && <BackClose onBack={() => menu.pop.current?.hidePopover()} />}
      <div {...menu.menuProps} onToggle={(e) => { menu.menuProps.onToggle(e); setOpen((e.nativeEvent as ToggleEvent).newState === 'open'); }} onKeyDown={onKeyDown} data-popover aria-label={label} className="list-menu xp-candles__pop">{children(menu.pick)}</div>
    </>
  );
}

/** Fila de un menú del gráfico: icono, texto y, si es un interruptor o una opción, su marca. */
export function MenuRow({ icon, label, on, radio, disabled, title, onClick }: {
  icon?: IconName; label: ReactNode; on?: boolean; radio?: boolean; disabled?: boolean; title?: string; onClick: () => void;
}) {
  return (
    <button
      type="button"
      role={on == null ? 'menuitem' : radio ? 'menuitemradio' : 'menuitemcheckbox'}
      aria-checked={on}
      className="list-menu__item"
      disabled={disabled}
      title={title}
      onClick={onClick}
    >
      {icon && <ChartIcon name={icon} />}
      <span className="list-menu__name">{label}</span>
      {on != null && <Check on={on} />}
    </button>
  );
}

/** Ir a una fecha, con el calendario de la app: un icono en la barra de abajo o, en un menú, una fila más. */
export function GoToDate({ onGo, from, menu }: { onGo: (date: string) => void; from?: string; menu?: boolean }) {
  return (
    <DateField
      value=""
      onChange={onGo}
      min={from?.slice(0, 10)}
      max={localToday()}
      label="Ir a una fecha"
      className={menu ? 'list-menu__item xp-candles__gotorow' : 'xp-candles__tb'}
      trigger={menu ? <><ChartIcon name="calendar" /><span className="list-menu__name">Ir a una fecha</span></> : <ChartIcon name="calendar" />}
    />
  );
}

type Unit = 'm' | 'h' | 'D' | 'S' | 'M';
const UNITS: SelectOption<Unit>[] = [
  { value: 'm', label: 'Minutos' }, { value: 'h', label: 'Horas' }, { value: 'D', label: 'Días' }, { value: 'S', label: 'Semanas' }, { value: 'M', label: 'Meses' },
];
/** Una vela de otro tamaño: cuántos y de qué. `daily`: el valor solo tiene un precio al día. */
export function CustomStep({ daily, onAdd }: { daily: boolean; onAdd: (c: { step: Step; n: number }) => void }) {
  const [count, setCount] = useState('');
  const [unit, setUnit] = useState<Unit>(daily ? 'D' : 'h');
  const found = /^\d+$/.test(count.trim()) ? parseInterval(`${count.trim()}${unit}`) : null;
  return (
    <form
      className="xp-candles__custom"
      aria-label="Vela personalizada"
      onSubmit={(e) => { e.preventDefault(); if (found) { onAdd(found); setCount(''); } }}
      // Las teclas de este formulario no son del menú que lo lleva; Escape cierra solo la lista de unidades si está abierta.
      onKeyDown={(e) => { if (e.key !== 'Escape' || document.querySelector('.xp-candles__custom .list-menu:popover-open')) e.stopPropagation(); }}
    >
      <input className="input num" inputMode="numeric" maxLength={4} autoComplete="off" aria-label="Cuántos" placeholder="2" value={count} onChange={(e) => setCount(e.target.value)} />
      <SelectMenu value={unit} options={daily ? UNITS.slice(2) : UNITS} onChange={setUnit} label="Unidad" />
      <button type="submit" className="btn btn--primary" disabled={!found}>Añadir</button>
    </form>
  );
}

/** En el móvil, lo que no son periodos va detrás de un botón: escala, ajuste automático y saltar a una fecha. */
export function ScaleMenu({ scale, onScale, auto, onAuto, onGo, from }: {
  scale: ScaleMode; onScale: (s: ScaleMode) => void; auto: boolean; onAuto: () => void; onGo: (date: string) => void; from?: string;
}) {
  const [open, setOpen] = useState(false);
  const root = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (!open) return;
    const away = (e: PointerEvent) => { if (!root.current?.contains(e.target as Node)) setOpen(false); };
    const esc = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.stopPropagation(); e.preventDefault(); setOpen(false); } };
    document.addEventListener('pointerdown', away, true);
    document.addEventListener('keydown', esc, true);
    return () => {
      document.removeEventListener('pointerdown', away, true);
      document.removeEventListener('keydown', esc, true);
    };
  }, [open]);
  const row = (label: string, on: boolean, run: () => void, role: 'menuitemradio' | 'menuitemcheckbox') => (
    <div className="xp-candles__dd-row">
      <button type="button" role={role} aria-checked={on} className={on ? 'is-on' : undefined} onClick={() => { run(); setOpen(false); }}>
        <Check on={on} /> {label}
      </button>
    </div>
  );
  return (
    <span className="xp-candles__scalemenu" ref={root}>
      <button type="button" aria-label="Escala y fecha" title="Escala y fecha" aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)}>
        <ChartIcon name="more" />
      </button>
      {open && (
        <div className="xp-candles__dd xp-candles__dd--right xp-candles__dd--up" role="menu" aria-label="Escala y fecha">
          {row('Escala lineal', scale === 'normal', () => onScale('normal'), 'menuitemradio')}
          {row('Escala logarítmica', scale === 'log', () => onScale('log'), 'menuitemradio')}
          {row('Escala en %', scale === 'percent', () => onScale('percent'), 'menuitemradio')}
          {row('Ajuste automático', auto, onAuto, 'menuitemcheckbox')}
          <GoToDate menu from={from} onGo={(d) => { onGo(d); setOpen(false); }} />
        </div>
      )}
    </span>
  );
}

/** Hora y zona horaria de la barra de abajo («21:52:10 (UTC+1)»), como en TradingView. */
/** El reloj de TradingView abajo a la derecha: la hora en la zona del gráfico; al pulsarlo se elige la zona. */
export function Clock({ tz, zone, onZone }: { tz?: string; zone: string; onZone: (z: string) => void }) {
  const [now, setNow] = useState(() => new Date());
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(t);
  }, []);
  const offMin = tzOffsetMin(now.getTime(), tz);
  const off = offMin / 60;
  const name = tz ?? Intl.DateTimeFormat().resolvedOptions().timeZone;
  return (
    <span className="xp-candles__steps">
      <button type="button" className="xp-candles__clock num" title={`Zona horaria: ${name}`} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)}>
        {now.toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit', second: '2-digit', timeZone: tz })} (UTC{off >= 0 ? '+' : '−'}{Math.abs(off)})
      </button>
      {open && (
        <div className="xp-candles__dd xp-candles__dd--right xp-candles__dd--up" role="menu" aria-label="Zona horaria">
          {TIME_ZONES.map(([z, label]) => (
            <div key={z} className="xp-candles__dd-row">
              <button type="button" role="menuitemradio" aria-checked={zone === z} className={zone === z ? 'is-on' : undefined} onClick={() => { setOpen(false); onZone(z); }}>
                <Check on={zone === z} /> {label}
              </button>
            </div>
          ))}
        </div>
      )}
    </span>
  );
}

/** Marca de las opciones activables de los menús (el ✓ de TradingView), con su hueco aunque esté apagada. */
export function Check({ on }: { on: boolean }) {
  return (
    <svg width="18" height="18" viewBox="0 0 18 18" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
      {on && <path d="M4 9.5l3.5 3.5L14 5.5" />}
    </svg>
  );
}
