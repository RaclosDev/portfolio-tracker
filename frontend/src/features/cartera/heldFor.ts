import { count, qty } from '../../lib/format.ts';

/** Tiempo desde una fecha AAAA-MM-DD: «2 años y 3 meses», «5 meses», «12 días». */
export function heldFor(date: string, now = new Date()) {
  const d = new Date(`${date.slice(0, 10)}T00:00:00`);
  let months = (now.getFullYear() - d.getFullYear()) * 12 + now.getMonth() - d.getMonth();
  if (now.getDate() < d.getDate()) months--;
  if (months < 1) return count(Math.max(0, Math.round((now.getTime() - d.getTime()) / 86_400_000)), 'día', 'días');
  const y = Math.floor(months / 12);
  const m = months % 12;
  return [y && count(y, 'año', 'años'), m && count(m, 'mes', 'meses')].filter(Boolean).join(' y ');
}

/** En qué bróker está una posición; si es en varios, con las acciones de cada uno. */
export const brokerLines = (brokers: [string, number][]) =>
  brokers.map(([b, n]) => (brokers.length > 1 ? `${b}: ${qty(n)}` : `En ${b}`));
