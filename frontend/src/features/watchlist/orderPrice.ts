import { useRef } from 'react';
import { parseDecimal } from '../../lib/format.ts';

/**
 * Precio que se propone al apuntar una orden: el nivel más cercano que la cotización aún no ha alcanzado (por debajo en
 * compra, por encima en venta). Sin cotización, o si ya los ha pasado todos, ninguno: la orden saldría «tocada» al momento.
 */
export function suggestedOrder(levels: readonly string[], now: number | null, side: 'buy' | 'sell'): string {
  const put = levels.map((text) => ({ text: text.trim(), n: parseDecimal(text) })).filter((l) => l.n != null && l.n > 0);
  const left = now == null ? [] : put.filter((l) => (side === 'buy' ? l.n! < now : l.n! > now));
  return left.sort((a, b) => (side === 'buy' ? b.n! - a.n! : a.n! - b.n!))[0]?.text ?? '';
}

/** Mantiene el precio propuesto mientras no se toque: nunca cambia uno escrito a mano ni el de una orden ya guardada. */
export function useOrderPrice(side: 'buy' | 'sell') {
  /** Lo que puso la app; null si el precio no es suyo. */
  const auto = useRef<string | null>(null);
  return {
    /** Al marcar o desmarcar la casilla. Al desmarcar, lo propuesto se va: no es un cambio que se pueda perder. */
    toggled(on: boolean, price: string, levels: readonly string[], now: number | null): string {
      if (on) return price.trim() ? price : (auto.current = suggestedOrder(levels, now, side));
      const mine = price === auto.current;
      auto.current = null;
      return mine ? '' : price;
    },
    /** Al escribir en el precio: desde ahí es de quien lo escribe, aunque coincida con el propuesto. */
    typed() { auto.current = null; },
    /** Al cambiar los niveles con la orden marcada. */
    releveled(price: string, levels: readonly string[], now: number | null): string {
      return auto.current == null || price !== auto.current ? price : (auto.current = suggestedOrder(levels, now, side));
    },
  };
}
