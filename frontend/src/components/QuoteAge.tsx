import { localToday, quoteSession, type HoldingRow, type Quote } from '@/shared';
import { shortDate } from '../lib/format.ts';

/** El día del cierre (o del valor liquidativo) del que es el precio, si es de una sesión anterior; null si es de hoy o no se sabe. */
export function pastSession(quote: Quote | null | undefined, today = localToday()): string | null {
  const session = quoteSession(quote);
  return session && session < today ? session : null;
}

/** Cuándo es el precio, entero, para el `title`. */
const lastPrice = (quote: Quote) => `Último precio: ${new Date(quote.priceTime!).toLocaleString('es-ES')}. La variación es la de esa sesión.`;

/** Junto a la variación, en la cabecera de la ficha: «hoy» o el día de esa sesión, corto para que quepa. */
export function ChangeDay({ quote }: { quote: Quote | null | undefined }) {
  const session = pastSession(quote);
  return session ? <span title={quote!.priceTime && lastPrice(quote!)}>el {shortDate(session).slice(0, 5)}</span> : <>hoy</>;
}

/** Avisa de que el precio es de un cierre anterior: así no se toma por el de hoy (fines de semana, festivos). */
export function QuoteAge({ quote, today = localToday() }: { quote: Quote | null | undefined; today?: string }) {
  const session = pastSession(quote, today);
  if (!session || !quote?.priceTime) return null;
  return (
    <span className="sub muted" title={lastPrice(quote!)}>
      cierre {shortDate(session)}
    </span>
  );
}

/**
 * Cómo se llama lo que suman estas filas en el día: «Hoy» solo si todo es de la sesión de hoy; por la mañana, lo de
 * EE. UU. y los fondos aún es de otro día. Lo que no tiene variación no cuenta.
 */
export function dayLabel(rows: readonly Pick<HoldingRow, 'quote' | 'dayChangeEur'>[], today = localToday()): 'Hoy' | 'Última sesión' {
  const moved = rows.filter((r) => r.dayChangeEur != null);
  return moved.length > 0 && moved.every((r) => !pastSession(r.quote, today)) ? 'Hoy' : 'Última sesión';
}
