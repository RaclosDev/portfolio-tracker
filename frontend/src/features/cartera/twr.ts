import type { PortfolioHistoryPoint } from '@/shared';

/**
 * Rentabilidad ponderada por tiempo (TWR) de la cartera, acumulada día a día desde el inicio del periodo. Es la que
 * se compara con un índice: no la mueven tus compras ni tus ventas, solo cómo lo han hecho los valores (los cobros
 * cuentan como rentabilidad). Cada día: r = (valor − compras del día + ventas del día + cobros del día) / valor de
 * ayer − 1. Las compras, ventas y cobros de cada punto vienen acumulados desde el inicio del periodo.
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
    // Sin cartera el día anterior (o sin dato) la rentabilidad del día no existe: se empieza a contar desde hoy.
    if (prevValue != null && prevValue > 0) growth *= (p.valueEur - flows.purchases + flows.sales + flows.income) / prevValue;
    out.push(growth - 1);
    prevValue = p.valueEur;
  }
  return out;
}
