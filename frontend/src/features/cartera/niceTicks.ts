/** Cortes redondos del eje (1, 2, 2,5 o 5 por una potencia de diez), entre tres y seis. */
export function niceTicks(min: number, max: number): number[] {
  const rough = (max - min) / 4;
  const pow = 10 ** Math.floor(Math.log10(rough));
  const step = [1, 2, 2.5, 5, 10].map((k) => k * pow).find((s) => s >= rough * 0.999)!;
  const ticks: number[] = [];
  for (let i = Math.ceil(min / step - 1e-9); i * step <= max * (1 + 1e-9); i++) ticks.push(i * step + 0);
  return ticks;
}

/** Decimales que hacen falta para que dos cortes seguidos no salgan con la misma cifra: uno o, con saltos pequeños, los que pida el salto. */
function decimals(step: number): number {
  let n = 1;
  while (n < 8 && Math.abs(step * 10 ** n - Math.round(step * 10 ** n)) > 1e-6) n++;
  return n;
}
const stepOf = (ticks: number[]) => (ticks.length > 1 ? ticks[1]! - ticks[0]! : 1);

/** Las cifras del eje, abreviadas («7,5 mil», «1,2 M»). */
export function compactLabels(ticks: number[]): string[] {
  const step = stepOf(ticks);
  return ticks.map((v) => {
    const unit = Math.abs(v) >= 1e6 ? 1e6 : Math.abs(v) >= 1e3 ? 1e3 : 1;
    return new Intl.NumberFormat('es-ES', { notation: 'compact', maximumFractionDigits: decimals(step / unit) }).format(v);
  });
}

/** Los cortes de un eje en tanto por uno, en porcentaje. */
export function percentLabels(ticks: number[]): string[] {
  const digits = decimals(stepOf(ticks) * 100);
  return ticks.map((v) => `${(v * 100).toLocaleString('es-ES', { maximumFractionDigits: digits })} %`);
}
