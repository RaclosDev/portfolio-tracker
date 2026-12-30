import type { Candle, PortfolioHistoryPoint } from '@/shared';

/**
 * Rentabilidad ponderada por tiempo (TWR) de la cartera, acumulada día a día desde el inicio del periodo. Es la que
 * se compara con un índice: no la mueven tus compras ni tus ventas, solo cómo lo han hecho los valores (los cobros
 * cuentan como rentabilidad). Las compras, ventas y cobros de cada punto vienen acumulados desde el inicio del
 * periodo, y el valor de cada día ya incluye lo comprado ese día, a su precio de cierre.
 *
 * Cada día: r = resultado del día / dinero que ha trabajado ese día.
 *  - Resultado: valor − valor de ayer − compras + ventas + cobros.
 *  - Dinero que ha trabajado: el valor de ayer o, si es más, lo que queda de él tras las ventas más lo comprado. Así
 *    una aportación nueva entra en la base (una compra de 10.000 € que cierra en 9.890 € sobre una cartera de 1.000 €
 *    es un −1 %, no un −11 %) y vender un valor para comprar otro no la dobla. Sin compras ese día es, como siempre,
 *    el valor de ayer.
 * Un día sin valor (faltan precios) no tiene cifra; el siguiente que la tiene cuenta todo lo pasado desde el último
 * conocido, como si fuera un solo día. Sin el valor de partida no hay cifra en todo el periodo, como en Resultado.
 */
export function timeWeighted(points: PortfolioHistoryPoint[]): (number | null)[] {
  const out: (number | null)[] = [];
  let growth = 1;
  let prevValue: number | null = points[0]?.startingValueEur ?? null;
  let prev = { purchases: 0, sales: 0, income: 0 };
  for (const p of points) {
    if (p.valueEur == null || prevValue == null) {
      out.push(null);
      continue;
    }
    const flows = { purchases: p.purchasesEur - prev.purchases, sales: p.salesEur - prev.sales, income: p.incomeEur - prev.income };
    prev = { purchases: p.purchasesEur, sales: p.salesEur, income: p.incomeEur };
    const result = p.valueEur - prevValue - flows.purchases + flows.sales + flows.income;
    const working = Math.max(prevValue, Math.max(prevValue - flows.sales, 0) + flows.purchases);
    if (working > 0) growth *= 1 + result / working;
    out.push(growth - 1);
    prevValue = p.valueEur;
  }
  return out;
}

/** Un cierre más antiguo que esto no vale para la fecha, como en el histórico de la cartera. */
const MAX_AGE_MS = 7 * 86_400_000;

/**
 * Lo que lleva el índice en cada fecha del periodo, con su último cierre hasta ese día. La base es el cierre anterior al
 * periodo: si el índice aún no tiene velas dentro (el 1 de enero, un fin de semana, antes de abrir), su última vela. Sin
 * ese cierre (el índice empieza más tarde) no hay cifra: contaría menos días que la cartera.
 */
export function indexReturns(candles: readonly Pick<Candle, 't' | 'c'>[], points: readonly Pick<PortfolioHistoryPoint, 'date'>[]): (number | null)[] {
  let j = -1;
  const closeOn = (time: number) => {
    while (j + 1 < candles.length && Date.parse(candles[j + 1]!.t.slice(0, 10)) <= time) j++;
    const last = candles[j];
    return last && time - Date.parse(last.t.slice(0, 10)) <= MAX_AGE_MS ? last.c : null;
  };
  const base = points.length ? closeOn(Date.parse(points[0]!.date) - 86_400_000) : null;
  return points.map((p) => {
    const c = closeOn(Date.parse(p.date));
    return c == null || base == null ? null : c / base - 1;
  });
}

/** La cartera y el índice, contando los dos los mismos días: el índice tampoco tiene cifra donde le falta a la cartera. */
export function versusIndex(points: PortfolioHistoryPoint[], candles: readonly Pick<Candle, 't' | 'c'>[]) {
  const mine = timeWeighted(points);
  const index = indexReturns(candles, points).map((v, i) => (mine[i] == null ? null : v));
  return { mine, index };
}
