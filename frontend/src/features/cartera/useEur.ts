import { money, shortMoney } from '../../lib/format.ts';
import { MOBILE, useMedia } from '../../lib/useMedia.ts';

const full = (v: number | null | undefined) => money(v, 'EUR', 2);
const short = (v: number | null | undefined) => shortMoney(v);

/** Importes en euros: con céntimos en escritorio y, en el móvil, lo que cabe en la columna. */
export const useEur = () => (useMedia(MOBILE) ? short : full);
