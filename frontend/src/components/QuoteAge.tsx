import { localToday, quoteSession, type Quote } from '@/shared';
import { shortDate } from '../lib/format.ts';

/** El día del cierre del que es el precio, si es de una sesión anterior; null si es de hoy o no se sabe. */
export function pastSession(quote: Quote | null | undefined, today = localToday()): string | null {
  const session = quote?.priceTime ? quoteSession(quote) : null;
  return session && session < today ? session : null;
}

/** Cuándo es el precio, entero, para el `title`. */
const lastPrice = (quote: Quote) => `Último precio: ${new Date(quote.priceTime!).toLocaleString('es-ES')}. La variación es la de esa sesión.`;

/** Junto a la variación, en la cabecera de la ficha: «hoy» o el día de esa sesión, corto para que quepa. */
export function ChangeDay({ quote }: { quote: Quote | null | undefined }) {
  const session = pastSession(quote);
  return session ? <span title={lastPrice(quote!)}>el {shortDate(session).slice(0, 5)}</span> : <>hoy</>;
}

/** Avisa de que el precio es de un cierre anterior: así no se toma por el de hoy (fines de semana, festivos). */
export function QuoteAge({ quote, today = localToday() }: { quote: Quote | null | undefined; today?: string }) {
  const session = pastSession(quote, today);
  if (!session) return null;
  return (
    <span className="sub muted" title={lastPrice(quote!)}>
      cierre {shortDate(session)}
    </span>
  );
}

/** true si alguna cotización es de la sesión de hoy (o no dice de cuándo es). */
export const anyQuoteToday = (quotes: (Quote | null | undefined)[], today = localToday()) =>
  quotes.some((q) => q?.price != null && (quoteSession(q) ?? today) >= today);
