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

/** Calendario de la barra de abajo: ir a una fecha. */
export function GoToDate({ onGo }: { onGo: (date: string) => void }) {
  const [open, setOpen] = useState(false);
  return (
    <span className="xp-candles__goto">
      <button type="button" className="xp-candles__tb" title="Ir a una fecha" aria-label="Ir a una fecha" aria-expanded={open} onClick={() => setOpen(!open)}>
        <ChartIcon name="calendar" />
      </button>
      {open && (
        <input
          type="date"
          aria-label="Fecha a la que ir"
          autoFocus
          onChange={(e) => { if (e.target.value) { onGo(e.target.value); setOpen(false); } }}
          onKeyDown={(e) => { if (e.key === 'Escape') setOpen(false); }}
          onBlur={() => setOpen(false)}
        />
      )}
    </span>
  );
}

/** En el móvil, lo que no son periodos va detrás de un botón: escala, ajuste automático y saltar a una fecha. */
export function ScaleMenu({ scale, onScale, auto, onAuto, onGo }: {
  scale: ScaleMode; onScale: (s: ScaleMode) => void; auto: boolean; onAuto: () => void; onGo: (date: string) => void;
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
          <label className="xp-candles__scaledate">Ir a una fecha
            <input type="date" onChange={(e) => { if (e.target.value) { onGo(e.target.value); setOpen(false); } }} />
          </label>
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
