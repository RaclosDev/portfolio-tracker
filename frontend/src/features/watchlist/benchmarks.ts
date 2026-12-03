/** Con qué se compara: un índice (por su fondo en euros, con dividendos) u otro valor. */
export interface CompareWith {
  symbol: string;
  name: string;
}

/**
 * Índices de referencia en euros y con dividendos, como pidieron los testers: los fondos de acumulación de iShares
 * en Xetra (MSCI World y S&P 500) y, para el IBEX 35, su ETF de Amundi con los dividendos reinvertidos (el índice
 * con dividendos no se publica en las fuentes de precios). Los usan el gráfico de un valor y la Evolución.
 */
export const BENCHMARKS: (CompareWith & { hint: string })[] = [
  { symbol: 'EUNL.DE', name: 'MSCI World', hint: 'iShares Core MSCI World (Xetra)' },
  { symbol: 'SXR8.DE', name: 'S&P 500', hint: 'iShares Core S&P 500 (Xetra)' },
  { symbol: 'LYXIB.MC', name: 'IBEX 35', hint: 'Amundi IBEX 35, con los dividendos reinvertidos' },
];
