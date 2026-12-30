import {
  computeLedger,
  computeTaxYears,
  localToday,
  pickPositions,
  valueCartera,
  withKinds,
  type CarteraValuation,
  type CarteraView,
  type HoldingRow,
  type Ledger,
  type TaxYear,
  type TickerLedger,
} from '@/shared';
import { useMemo } from 'react';

export interface CarteraModel {
  view: CarteraView;
  ledger: Ledger;
  valuation: CarteraValuation;
  taxYears: TaxYear[];
  /** Nombre de cada ticker (instrumento o cotización). */
  names: Map<string, string>;
  brokers: string[];
}

/** Libro FIFO, valoración y Renta a partir del registro (todo en el navegador, con el motor compartido). */
export function buildModel(view: CarteraView): CarteraModel {
  return modelOf(view, computeLedger(view.operations, withKinds(view.instruments, view.quotes)));
}

/** El modelo con solo las posiciones que pasan el filtro. El peso de cada una sigue siendo sobre la cartera entera. */
export function filterModel(full: CarteraModel, keep: (t: TickerLedger) => boolean): CarteraModel {
  const { ledger, operations } = pickPositions(full.ledger, full.view.operations, keep);
  const m = modelOf({ ...full.view, operations }, ledger);
  const weighed = (rows: HoldingRow[], from: HoldingRow[]) => {
    const weights = new Map(from.map((r) => [r.ticker, r.weight]));
    return rows.map((r) => ({ ...r, weight: weights.get(r.ticker) ?? r.weight }));
  };
  return { ...m, valuation: { ...m.valuation, open: weighed(m.valuation.open, full.valuation.open), transit: weighed(m.valuation.transit, full.valuation.transit) } };
}

function modelOf(view: CarteraView, ledger: Ledger): CarteraModel {
  const valuation = valueCartera({
    ledger,
    instruments: view.instruments,
    quotes: view.quotes,
    fx: view.fx,
    today: localToday(),
  });
  const taxYears = computeTaxYears(ledger, new Date().getFullYear());
  const names = new Map<string, string>();
  // También los otros tickers de la posición: Registro y Renta citan el de cada operación.
  for (const r of [...valuation.open, ...valuation.transit, ...valuation.closed]) for (const t of [r.ticker, ...r.ledger.members]) names.set(t, r.name);
  const brokers = [...new Set(view.operations.map((o) => o.broker).filter((b): b is string => !!b))].sort();
  return { view, ledger, valuation, taxYears, names, brokers };
}

export function useCarteraModel(view: CarteraView | undefined): CarteraModel | null {
  return useMemo(() => (view ? buildModel(view) : null), [view]);
}

/** Con filtros puestos, lo que sale de la pantalla (el resumen del año, el PDF) dice que no es la cartera entera. */
export const FILTERED_SCOPE = 'Solo lo que dejan ver los filtros';

/** Cuántos valores se tienen: los abiertos y los que han salido enteros en un traspaso que no ha llegado. */
export const heldCount = (v: CarteraValuation) => new Set([...v.open, ...v.transit].map((r) => r.ticker)).size;

// Un cero (redondeado a céntimos) no es ganancia ni pérdida: va sin color.
export const signed = (v: number | null | undefined) => (v == null || Math.abs(v) < 0.005 ? '' : v > 0 ? 'up' : 'down');
