import { valueByBroker } from '@/shared';
import type { Slice } from './Donut.tsx';
import { mixByCurrency } from './mixByCurrency.ts';
import type { CarteraModel } from './model.ts';

export type MixId = 'valor' | 'sector' | 'broker' | 'divisa';

/** Las porciones de cada reparto: suman el valor de la cartera, con lo que va en camino entre dos fondos aparte. */
export function mixSlices({ valuation: { open, bySector, transit } }: Pick<CarteraModel, 'valuation'>, id: MixId): Slice[] {
  const slices: Slice[] = id === 'valor' ? open.map((r) => ({ label: r.name, value: r.valueEur ?? 0, ticker: r.ticker }))
    : id === 'sector' ? bySector.map((s) => ({ label: s.sector, value: s.valueEur }))
    : id === 'divisa' ? mixByCurrency(open)
    : [...valueByBroker(open)].map(([label, value]) => ({ label, value }));
  const moving = transit.reduce((s, r) => s + (r.valueEur ?? 0), 0);
  return moving > 0 ? [...slices, { label: 'Traspaso en camino', value: moving, always: true }] : slices;
}
