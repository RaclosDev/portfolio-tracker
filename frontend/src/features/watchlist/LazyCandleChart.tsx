import { useQueryClient } from '@tanstack/react-query';
import { lazy, Suspense, useEffect, type ComponentProps } from 'react';
import { prefetchCandles } from './candlesQueries.ts';

// Lightweight Charts pesa ~70 kB comprimido: solo se descarga al abrir el primer gráfico, no al arrancar.
// Va con la cuadrícula de varios gráficos, que con uno solo es el gráfico tal cual.
const load = () => import('./ChartGrid.tsx');
const Chart = lazy(() => load().then((m) => ({ default: m.ChartGrid })));

/** Descarga el código del gráfico sin pintarlo, para que el primer gráfico que se abra salga al momento. */
export const preloadCandleChart = () => void load().catch(() => undefined);

export function CandleChart(props: ComponentProps<typeof Chart>) {
  const qc = useQueryClient();
  const { symbol } = props;
  // Las velas se piden ya, a la vez que se descarga el código del gráfico, y no después: si no, las dos esperas
  // se suman la primera vez. El gráfico reutiliza la misma petición (misma clave).
  useEffect(() => prefetchCandles(qc, symbol), [qc, symbol]);
  return (
    <Suspense fallback={<div className="xp-candles" aria-busy="true" />}>
      <Chart {...props} />
    </Suspense>
  );
}
