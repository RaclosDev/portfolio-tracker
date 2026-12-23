import { averageAfterBuy, averageNativePrice, type HoldingRow } from '@/shared';
import { avgPrice } from '../../lib/format.ts';
import { usePrivate } from '../../lib/privacy.ts';

/**
 * «Precio medio 12,31 € → 11,95 €»: cómo quedaría al comprar más de un valor que ya tienes. Con las cifras ocultas no
 * sale: de las dos medias y la compra se deduce cuántas acciones hay.
 */
export function AverageAfter({ holding: h, buy }: {
  holding: Pick<HoldingRow, 'ledger' | 'currency' | 'fxRate'>; buy: Parameters<typeof averageAfterBuy>[3] | null;
}) {
  const hidden = usePrivate();
  if (hidden || !buy) return null;
  const now = averageNativePrice(h.ledger, h.currency, h.fxRate);
  const after = averageAfterBuy(h.ledger, h.currency, h.fxRate, buy);
  if (now == null || after == null) return null;
  return (
    <p className="avg-after muted small">
      Precio medio <span className="num">{avgPrice(now, h.currency)}</span> <span aria-hidden>→</span><span className="sr-only"> pasaría a </span>{' '}
      <strong className="num">{avgPrice(after, h.currency)}</strong>
    </p>
  );
}
