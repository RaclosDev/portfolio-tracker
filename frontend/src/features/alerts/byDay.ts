import { LOCALE } from '../../lib/locale.ts';

/** Los avisos, del más reciente al más antiguo como llegan, por día de este dispositivo: «Hoy», «Ayer», «20 de diciembre». */
export function byDay<A extends { at: string }>(alerts: readonly A[], now = new Date()): { day: string; alerts: A[] }[] {
  const yesterday = new Date(now);
  yesterday.setDate(now.getDate() - 1); // y no 24 horas menos: el día del cambio de hora tiene 23 o 25
  const name = (d: Date) => {
    if (d.toDateString() === now.toDateString()) return 'Hoy';
    if (d.toDateString() === yesterday.toDateString()) return 'Ayer';
    return d.toLocaleDateString(LOCALE, { day: 'numeric', month: 'long', ...(d.getFullYear() !== now.getFullYear() && { year: 'numeric' }) });
  };
  const days: { day: string; alerts: A[] }[] = [];
  for (const a of alerts) {
    const day = name(new Date(a.at));
    if (days.at(-1)?.day === day) days.at(-1)!.alerts.push(a);
    else days.push({ day, alerts: [a] });
  }
  return days;
}
