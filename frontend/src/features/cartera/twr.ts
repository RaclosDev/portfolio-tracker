import type { PortfolioHistoryPoint } from '@/shared';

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
