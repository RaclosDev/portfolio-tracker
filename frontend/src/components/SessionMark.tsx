import type { Quote } from '@/shared';
import { pct, price } from '../lib/format.ts';
import { Icon } from './Icon.tsx';

/** Fase fuera de horario de la cotización, o null (sesión normal, cerrado o dato guardado sin conexión). */
export function extPhase(quote: Quote | null | undefined): 'PRE' | 'POST' | null {
  if (!quote || quote.stale) return null;
  return quote.marketState === 'PRE' || quote.marketState === 'POST' ? quote.marketState : null;
}

export const PHASE_LABEL = { PRE: 'Preapertura', POST: 'Después del cierre' } as const;

/** Sol de la preapertura o luna de después del cierre, como TradingView. */
export function SessionIcon({ phase, size = 12, title }: { phase: 'PRE' | 'POST'; size?: number; title?: string }) {
  return (
    <span className={`session-mark session-mark--${phase === 'PRE' ? 'pre' : 'post'}`} title={title ?? PHASE_LABEL[phase]}>
      <Icon name={phase === 'PRE' ? 'sun' : 'moon'} size={size} label={PHASE_LABEL[phase]} />
    </span>
  );
}

// Uno para todas las filas: el título del precio fuera de horario se rehace en cada una con cada sondeo.
const HHMM = new Intl.DateTimeFormat('es-ES', { hour: '2-digit', minute: '2-digit' });
const hhmm = (iso?: string) => {
  const d = iso ? new Date(iso) : null;
  return d && !Number.isNaN(d.getTime()) ? HHMM.format(d) : null;
};

/** Texto del precio fuera de horario para un `title`: «Preapertura · 13:15 · 329,51 $ (+0,24 %)». */
export function extTitle(quote: Quote | null | undefined): string | undefined {
  const phase = extPhase(quote);
  if (!phase || !quote) return undefined;
  if (quote.extPrice == null) return PHASE_LABEL[phase];
  const at = hhmm(quote.extTime);
  const chg = quote.extChangePct;
  return `${PHASE_LABEL[phase]}${at ? ` · ${at}` : ''} · ${price(quote.extPrice, quote.currency)}${chg != null ? ` (${pct(chg, 2)})` : ''}`;
}

/**
 * Precio fuera de horario bajo el de la sesión: sol o luna, precio y variación frente al último de la sesión. Sin
 * precio fuera de horario (no ha habido negociación o la bolsa no tiene ese horario), solo el icono si `iconAlone`.
 */
export function ExtQuote({ quote, iconAlone = false, className = '' }: { quote: Quote | null | undefined; iconAlone?: boolean; className?: string }) {
  const phase = extPhase(quote);
  if (!phase || !quote) return null;
  if (quote.extPrice == null) return iconAlone ? <SessionIcon phase={phase} /> : null;
  const at = hhmm(quote.extTime);
  const chg = quote.extChangePct;
  const title = `${PHASE_LABEL[phase]}${at ? ` · ${at}` : ''}${chg != null ? ` · ${pct(chg, 2)} sobre el ${phase === 'PRE' ? 'cierre anterior' : 'cierre de hoy'}` : ''}`;
  return (
    <span className={`ext-quote ${className}`} title={title}>
      <SessionIcon phase={phase} title={title} />
      <span className="num">{price(quote.extPrice, quote.currency)}</span>
      {chg != null && <span className={`delta ${chg > 0 ? 'up' : chg < 0 ? 'down' : ''}`}>{pct(chg, 2)}</span>}
    </span>
  );
}
