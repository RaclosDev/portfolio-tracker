/** Cortes redondos del eje (1, 2, 2,5 o 5 por una potencia de diez), entre tres y seis. */
export function niceTicks(min: number, max: number): number[] {
  const rough = (max - min) / 4;
  const pow = 10 ** Math.floor(Math.log10(rough));
  const step = [1, 2, 2.5, 5, 10].map((k) => k * pow).find((s) => s >= rough * 0.999)!;
  const ticks: number[] = [];
  for (let i = Math.ceil(min / step - 1e-9); i * step <= max * (1 + 1e-9); i++) ticks.push(i * step + 0);
  return ticks;
}
