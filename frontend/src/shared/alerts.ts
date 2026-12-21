/*
 * Avisos: los tipos del historial y si un valor está silenciado. Las reglas de cuándo avisar (cerca, en zona, órdenes,
 * resumen diario) viven en el servidor (`AlertService`, `AlertRules`), con sus tests. Aquí había una copia de cuando
 * la app avisaba desde el navegador: 200 líneas que solo usaban sus propios tests.
 */

export type AlertKind =
  | 'reached' | 'near' | 'orderTouched' | 'orderExpiring' | 'price'
  | 'sellReached' | 'sellNear' | 'sellOrderTouched' | 'sellOrderExpiring';

export interface Alert {
  kind: AlertKind;
  itemId: number;
  symbol: string;
  title: string;
  body: string;
}

/** Entrada del historial de avisos. */
export interface AlertRecord extends Alert {
  at: string;
  /** Quién envió el aviso. */
  host: string;
}

/** ¿Están silenciados los avisos de este valor hoy? (`mutedUntil` incluido) */
export function isMuted(mutedUntil: string | null | undefined, today: string): boolean {
  if (!mutedUntil) return false;
  return mutedUntil === 'always' || mutedUntil >= today;
}
