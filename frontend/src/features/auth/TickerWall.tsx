import type { CSSProperties } from 'react';

/*
 * Muro de valores detrás del titular: filas de la lista de vigilancia, con su cotización, su estado
 * y la barra que enseña cuánto falta para la compra 1. Precios de ejemplo (lo dice la nota del héroe).
 */

type Status = 'reached' | 'veryNear' | 'near' | 'far' | 'veryFar';
const LABEL: Record<Status, string> = {
  reached: 'En zona de compra', veryNear: 'Muy cerca', near: 'Cerca', far: 'Lejos', veryFar: 'Muy lejos',
};
const statusOf = (gap: number): Status => (gap <= 0 ? 'reached' : gap <= 5 ? 'veryNear' : gap <= 10 ? 'near' : gap <= 20 ? 'far' : 'veryFar');
const num = new Intl.NumberFormat('es-ES', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const pct = new Intl.NumberFormat('es-ES', { minimumFractionDigits: 1, maximumFractionDigits: 1 });

/** Nombre, símbolo, moneda, cotización y compra 1. */
type Quote = [string, string, string, number, number];

const ROWS: { quotes: Quote[]; seconds: number; reverse?: boolean }[] = [
  {
    seconds: 120,
    quotes: [
      ['Microsoft', 'MSFT', '$', 438.2, 410],
      ['Iberdrola', 'IBE.MC', '€', 13.48, 13.5],
      ['Vanguard FTSE All-World', 'VWCE.DE', '€', 126.3, 116],
      ['Inditex', 'ITX.MC', '€', 47.1, 44],
      ['ASML', 'ASML.AS', '€', 712.4, 640],
      ['Santander', 'SAN.MC', '€', 6.12, 6.2],
    ],
  },
  {
    seconds: 140,
    reverse: true,
    quotes: [
      ['Apple', 'AAPL', '$', 228.5, 205],
      ['iShares Core MSCI World', 'IWDA.AS', '€', 98.7, 94],
      ['Telefónica', 'TEF.MC', '€', 4.31, 4.1],
      ['Nestlé', 'NESN.SW', 'CHF', 76.4, 78],
      ['LVMH', 'MC.PA', '€', 612, 560],
      ['Repsol', 'REP.MC', '€', 12.95, 12.2],
    ],
  },
  {
    seconds: 130,
    quotes: [
      ['Alphabet', 'GOOGL', '$', 176.3, 150],
      ['BBVA', 'BBVA.MC', '€', 10.42, 9.6],
      ['Vanguard S&P 500', 'VUSA.AS', '€', 104.8, 101],
      ['Ferrovial', 'FER.MC', '€', 38.6, 39.5],
      ['Unilever', 'ULVR.L', '£', 47.2, 41],
      ['Amazon', 'AMZN', '$', 201.4, 185],
    ],
  },
  {
    seconds: 150,
    reverse: true,
    quotes: [
      ['Aena', 'AENA.MC', '€', 21.4, 19.5],
      ['Siemens', 'SIE.DE', '€', 198.6, 175],
      ['Coca-Cola', 'KO', '$', 69.1, 66],
      ['Novo Nordisk', 'NOVO-B.CO', 'kr', 455, 470],
      ['Amundi MSCI EM', 'AEEM.PA', '€', 5.42, 4.6],
      ['Visa', 'V', '$', 312.5, 280],
    ],
  },
];

function Card({ quote: [name, ticker, unit, price, level] }: { quote: Quote }) {
  const gap = ((price - level) / level) * 100;
  const status = statusOf(gap);
  // La barra va del 85 % de la compra 1 al 125 %: la zona de compra queda a la izquierda.
  const at = (v: number) => `${Math.min(100, Math.max(0, ((v / level - 0.85) / 0.4) * 100))}%`;
  return (
    <article className={`pt-card pt-card--${status}`}>
      <header>
        <span>
          <strong>{name}</strong>
          <span className="pt-card__ticker">{ticker}</span>
        </span>
        <span className="pt-card__price">
          <strong>{num.format(price)} {unit}</strong>
          <span className="pt-card__status">{LABEL[status]}</span>
        </span>
      </header>
      <div className="pt-card__track">
        <span className="pt-card__zone" style={{ width: at(level) }} />
        <span className="pt-card__level" style={{ left: at(level) } as CSSProperties} />
        <span className="pt-card__marker" style={{ left: at(price) }} />
      </div>
      <p>
        {gap <= 0
          ? `Compra 1 alcanzada · ${num.format(level)} ${unit}`
          : `A ${pct.format(gap)} % de la compra 1 · ${num.format(level)} ${unit}`}
      </p>
    </article>
  );
}

/** Cuatro filas que pasan despacio en sentidos alternos. Es decorado: fuera del árbol de accesibilidad. */
export function TickerWall() {
  return (
    <div className="pt-wall" aria-hidden="true">
      {ROWS.map((row, r) => (
        <div
          key={r}
          className={`pt-wall__row${row.reverse ? ' pt-wall__row--reverse' : ''}`}
          style={{ animationDuration: `700ms, ${row.seconds}s` }}
        >
          {[0, 1, 2, 3].map((copy) => row.quotes.map((q) => <Card key={`${copy}-${q[1]}`} quote={q} />))}
        </div>
      ))}
    </div>
  );
}
