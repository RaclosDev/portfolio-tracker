import { cents, type HoldingRow } from '@/shared';
import { useMemo, useState } from 'react';
import { CompanyLogo } from '../../components/CompanyLogo.tsx';
import { useEur } from './useEur.ts';

const SHOWN = 3;

/** Lo que se perdería vendiendo hoy, con el coste de Hacienda (sin primas ni derechos ya cobrados). Sin precio, no sale. */
export function lossesNow(open: HoldingRow[]) {
  return open
    .flatMap((r) => (r.valueEur == null ? [] : [{ row: r, lossEur: cents(r.valueEur - r.ledger.taxCostEur) }]))
    .filter((x) => x.lossEur < 0)
    .sort((a, b) => a.lossEur - b.lossEur);
}

/** En la Renta del año en curso, las posiciones que hoy están en pérdidas. Tocar una abre su ficha, con «¿Y si vendo?». */
export function LossesNow({ open, onOpen }: { open: HoldingRow[]; onOpen: (ticker: string) => void }) {
  const eur = useEur();
  const list = useMemo(() => lossesNow(open), [open]);
  const [all, setAll] = useState(false);
  if (!list.length) return null;
  return (
    <section className="pcard renta-block no-print" aria-label="En pérdidas ahora">
      <div className="pcard__head"><h2>En pérdidas ahora</h2></div>
      {(all ? list : list.slice(0, SHOWN)).map(({ row, lossEur }) => (
        <button key={row.ticker} type="button" className="dividend-row dividend-row--two" onClick={() => onOpen(row.ticker)}>
          <span className="with-logo">
            <CompanyLogo isin={row.instrument?.isin} symbol={row.instrument?.symbol} name={row.name} />
            <span className="name">{row.name}</span>
          </span>
          <span className="num delta down">{eur(lossEur)}</span>
        </button>
      ))}
      {!all && list.length > SHOWN && <button type="button" className="btn dividend-more" onClick={() => setAll(true)}>Ver las {list.length}</button>}
    </section>
  );
}
