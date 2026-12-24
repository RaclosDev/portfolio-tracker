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
 * Un día sin valor (faltan precios) corta la serie: null.
 */
export function timeWeighted(points: PortfolioHistoryPoint[]): (number | null)[] {
  const out: (number | null)[] = [];
  let growth = 1;
  let prevValue: number | null = points[0]?.startingValueEur ?? null;
  let prev = { purchases: 0, sales: 0, income: 0 };
  for (const p of points) {
    const flows = { purchases: p.purchasesEur - prev.purchases, sales: p.salesEur - prev.sales, income: p.incomeEur - prev.income };
    prev = { purchases: p.purchasesEur, sales: p.salesEur, income: p.incomeEur };
    if (p.valueEur == null) {
      out.push(null);
      prevValue = null;
      continue;
    }
    // Sin dato del día anterior no se puede saber el resultado del día: se empieza a contar desde hoy.
    if (prevValue != null) {
      const result = p.valueEur - prevValue - flows.purchases + flows.sales + flows.income;
      const working = Math.max(prevValue, Math.max(prevValue - flows.sales, 0) + flows.purchases);
      if (working > 0) growth *= 1 + result / working;
    }
    out.push(growth - 1);
    prevValue = p.valueEur;
  }
  return out;
}

/**
 * Lo que lleva el índice en cada fecha del periodo, con su último cierre hasta ese día. La base es el cierre anterior al
 * periodo: si el índice aún no tiene velas dentro (el 1 de enero, un fin de semana, antes de abrir), su última vela.
 */
export function indexReturns(candles: readonly Pick<Candle, 't' | 'c'>[], points: readonly Pick<PortfolioHistoryPoint, 'date'>[]): (number | null)[] {
  if (!candles.length || !points.length) return points.map(() => null);
  let j = 0;
  const closeOn = (date: string) => {
    while (j + 1 < candles.length && candles[j + 1]!.t.slice(0, 10) <= date) j++;
    return candles[j]!.t.slice(0, 10) <= date ? candles[j]!.c : null;
  };
  const inside = candles.findIndex((c) => c.t.slice(0, 10) >= points[0]!.date);
  const base = candles[Math.max(0, (inside < 0 ? candles.length : inside) - 1)]!.c;
  return points.map((p) => {
    const c = closeOn(p.date);
    return c == null ? null : c / base - 1;
  });
}
