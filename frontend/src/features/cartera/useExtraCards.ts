import { useSavedPref } from '../../lib/savedPref.ts';
import { readExtraCards } from './extraCards.ts';

/** El efectivo y los pesos van en otras claves (`cartera.efectivo`, `cartera.objetivos`): apagar no los borra. */
export function useExtraCards() {
  const { value, ready, save } = useSavedPref('cartera.tarjetas');
  return { ...readExtraCards(value), ready, save };
}
