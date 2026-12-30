/** Tarjetas del Resumen que se activan en Ajustes. */
export interface ExtraCards { wealth: boolean; targets: boolean }

/** Lo guardado en la cuenta. Sin nada, apagadas: también en las cuentas que ya tenían efectivo o pesos apuntados. */
export function readExtraCards(value: unknown): ExtraCards {
  const v = value && typeof value === 'object' ? (value as Partial<Record<keyof ExtraCards, unknown>>) : {};
  return { wealth: v.wealth === true, targets: v.targets === true };
}

/** Al guardar en Ajustes: solo la que se ha cambiado, sobre lo que tenga ahora la cuenta. */
export function cardsAfter(now: unknown, before: ExtraCards, mine: ExtraCards): ExtraCards {
  const saved = readExtraCards(now);
  return {
    wealth: mine.wealth === before.wealth ? saved.wealth : mine.wealth,
    targets: mine.targets === before.targets ? saved.targets : mine.targets,
  };
}
