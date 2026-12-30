import type { ChartDrawing } from '@/shared';
import { tickRound } from '../alerts/quickPrice.ts';
import type { DrawingsChange } from './drawingsChange.ts';

/*
 * Avisos de precio puestos sobre una horizontal. El aviso no guarda de qué línea salió: es suyo mientras esté a su precio,
 * redondeado como al crearlo.
 */
interface PriceLevel { id: string; price: number }

const isFlat = (d: ChartDrawing) => d.type === 'hline' || d.type === 'hray';

/** Si el aviso está puesto sobre esa línea. */
export const onLine = (d: ChartDrawing, a: PriceLevel) => isFlat(d) && a.price === tickRound(d.points[0]!.p);

/** Píxeles de más a los que el dibujo sigue ganando al aviso: a su mismo precio, el redondeo los separa algo. */
const TIE_PX = 2;

/**
 * Lo que se coge con el puntero, una sola regla: lo que esté más cerca y, si empatan, el dibujo. `drawing`: distancia a su
 * trazo; Infinity si solo se está dentro de su relleno, donde un aviso se tiene que poder coger.
 */
export const alertWins = (alert: number, drawing: number | null) => drawing == null || alert < drawing - TIE_PX;

/**
 * A qué precio pasan los avisos cuando cambia el de su horizontal (al arrastrarla, deshacer o rehacer). `only`: al
 * deshacer, los que se movieron con ella y no otros que estuvieran ya a ese precio.
 */
export function followLines({ before, after }: DrawingsChange, alerts: readonly PriceLevel[], only?: readonly string[]): Map<string, number> {
  const out = new Map<string, number>();
  for (const d of after) {
    const was = isFlat(d) ? before.find((x) => x.id === d.id) : undefined;
    const to = was ? tickRound(d.points[0]!.p) : 0;
    if (!was || !(to > 0)) continue;
    for (const a of alerts) if (onLine(was, a) && a.price !== to && (!only || only.includes(a.id))) out.set(a.id, to);
  }
  return out;
}
