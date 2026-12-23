import { shortDate } from '../../lib/format.ts';

/** Órdenes que se avisan (Resumen) y se pueden renovar o quitar (ficha): caducadas o que caducan en estos días. */
export const ORDER_WARN_DAYS = 3;
export const orderEnds = (daysLeft: number | null) => daysLeft != null && daysLeft <= ORDER_WARN_DAYS;

/** Plazo de una orden: «hasta el 30/11/26 · 11 d». */
export const orderTerm = (until: string | null, expired: boolean, daysLeft: number | null) =>
  until ? `hasta el ${shortDate(until)}${expired ? ' · caducada' : daysLeft === 0 ? ' · hoy' : daysLeft != null ? ` · ${daysLeft} d` : ''}` : '';
