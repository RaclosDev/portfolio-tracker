import type { CSSProperties } from 'react';
import { CompanyLogo } from '../../components/CompanyLogo.tsx';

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

/** Nombre, símbolo, moneda, cotización, compra 1 e ISIN (para el logo, como en la lista). */
type Quote = [string, string, string, number, number, string];

const ROWS: { quotes: Quote[]; seconds: number; reverse?: boolean }[] = [
  {
    seconds: 120,
    quotes: [
      ['Microsoft', 'MSFT', '$', 438.2, 410, 'US5949181045'],
      ['Iberdrola', 'IBE.MC', '€', 13.48, 13.5, 'ES0144580Y14'],
      ['Vanguard FTSE All-World', 'VWCE.DE', '€', 126.3, 116, 'IE00BK5BQT80'],
      ['Inditex', 'ITX.MC', '€', 47.1, 44, 'ES0148396007'],
      ['ASML', 'ASML.AS', '€', 712.4, 640, 'NL0010273215'],
      ['Santander', 'SAN.MC', '€', 6.12, 6.2, 'ES0113900J37'],
    ],
  },
  {
    seconds: 140,
    reverse: true,
    quotes: [
      ['Apple', 'AAPL', '$', 228.5, 205, 'US0378331005'],
      ['iShares Core MSCI World', 'IWDA.AS', '€', 98.7, 94, 'IE00B4L5Y983'],
      ['Telefónica', 'TEF.MC', '€', 4.31, 4.1, 'ES0178430E18'],
      ['Nestlé', 'NESN.SW', 'CHF', 76.4, 78, 'CH0038863350'],
      ['LVMH', 'MC.PA', '€', 612, 560, 'FR0000121014'],
      ['Repsol', 'REP.MC', '€', 12.95, 12.2, 'ES0173516115'],
    ],
  },
  {
    seconds: 130,
    quotes: [
      ['Alphabet', 'GOOGL', '$', 176.3, 150, 'US02079K3059'],
      ['BBVA', 'BBVA.MC', '€', 10.42, 9.6, 'ES0113211835'],
      ['Vanguard S&P 500', 'VUSA.AS', '€', 104.8, 101, 'IE00B3XXRP09'],
      ['Ferrovial', 'FER.MC', '€', 38.6, 39.5, 'NL0015001FS8'],
      ['Mapfre', 'MAP.MC', '€', 3.42, 3.1, 'ES0124244E34'],
      ['Amazon', 'AMZN', '$', 201.4, 185, 'US0231351067'],
    ],
  },
  {
    seconds: 150,
    reverse: true,
    quotes: [
      ['Aena', 'AENA.MC', '€', 21.4, 19.5, 'ES0105046017'],
      ['Siemens', 'SIE.DE', '€', 198.6, 175, 'DE0007236101'],
      ['Coca-Cola', 'KO', '$', 69.1, 66, 'US1912161007'],
      ['Novo Nordisk', 'NOVO-B.CO', 'kr', 455, 470, 'DK0062498333'],
      ['Amundi MSCI EM', 'AEEM.PA', '€', 5.42, 4.6, 'LU1681045370'],
      ['Visa', 'V', '$', 312.5, 280, 'US92826C8394'],
    ],
  },
];

function Card({ quote: [name, ticker, unit, price, level, isin] }: { quote: Quote }) {
  const gap = ((price - level) / level) * 100;
  const status = statusOf(gap);
  // La barra va del 85 % de la compra 1 al 125 %: la zona de compra queda a la izquierda.
  const at = (v: number) => `${Math.min(100, Math.max(0, ((v / level - 0.85) / 0.4) * 100))}%`;
  return (
    <article className={`pt-card pt-card--${status}`}>
      <header>
        <CompanyLogo isin={isin} name={name} size={32} />
        <span className="pt-card__name">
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
