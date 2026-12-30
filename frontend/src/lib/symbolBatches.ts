/** Parte una lista de símbolos en tandas que caben en una petición: tantos como mucho y con tantos caracteres (van con comas). */
export function symbolBatches(symbols: string[], maxSymbols: number, maxChars: number): string[][] {
  const out: string[][] = [];
  let chars = 0;
  for (const s of symbols) {
    const last = out.at(-1);
    if (last && last.length < maxSymbols && chars + 1 + s.length <= maxChars) {
      last.push(s);
      chars += 1 + s.length;
    } else {
      out.push([s]);
      chars = s.length;
    }
  }
  return out;
}
