import type { Candle } from '@/shared';

export interface ProfileRow {
  lo: number;
  hi: number;
  up: number;
  down: number;
}

export interface VolumeProfile {
  rows: ProfileRow[];
  /** Fila con más volumen (Point of Control). */
  poc: number;
  /** Filas del área de valor (las que suman el `va` % del volumen alrededor del POC), de `vaLo` a `vaHi`. */
  vaLo: number;
  vaHi: number;
  max: number;
}

/**
 * Perfil de volumen del rango visible (VRVP de TradingView): el volumen de cada vela se reparte entre las filas de
 * precio que toca su rango (de mínimo a máximo), al alza si cerró por encima de la apertura y a la baja si no.
 * El área de valor crece desde el POC sumando cada vez la fila vecina con más volumen hasta llegar al `va` %.
 */
export function volumeProfile(bars: readonly Candle[], rowsN: number, va: number): VolumeProfile | null {
  let lo = Infinity;
  let hi = -Infinity;
  for (const b of bars) {
    if (!b.v) continue;
    lo = Math.min(lo, b.l);
    hi = Math.max(hi, b.h);
  }
  if (!Number.isFinite(lo) || rowsN < 1) return null;
  if (hi === lo) hi = lo + Math.abs(lo) * 1e-6 + 1e-9;
  const step = (hi - lo) / rowsN;
  const rows: ProfileRow[] = Array.from({ length: rowsN }, (_, i) => ({ lo: lo + i * step, hi: lo + (i + 1) * step, up: 0, down: 0 }));
  for (const b of bars) {
    if (!b.v) continue;
    const span = b.h - b.l;
    const first = Math.min(rowsN - 1, Math.floor((b.l - lo) / step));
    const last = Math.min(rowsN - 1, Math.floor((b.h - lo) / step));
    const isUp = b.c >= b.o;
    for (let i = first; i <= last; i++) {
      const r = rows[i]!;
      const share = span === 0 ? 1 / (last - first + 1) : (Math.min(b.h, r.hi) - Math.max(b.l, r.lo)) / span;
      if (share <= 0) continue;
      if (isUp) r.up += b.v * share;
      else r.down += b.v * share;
    }
  }
  const tot = (r: ProfileRow) => r.up + r.down;
  let poc = 0;
  let total = 0;
  for (let i = 0; i < rowsN; i++) {
    total += tot(rows[i]!);
    if (tot(rows[i]!) > tot(rows[poc]!)) poc = i;
  }
  let vaLo = poc;
  let vaHi = poc;
  let sum = tot(rows[poc]!);
  while (sum < total * (va / 100) && (vaLo > 0 || vaHi < rowsN - 1)) {
    const below = vaLo > 0 ? tot(rows[vaLo - 1]!) : -1;
    const above = vaHi < rowsN - 1 ? tot(rows[vaHi + 1]!) : -1;
    if (above >= below) sum += tot(rows[++vaHi]!);
    else sum += tot(rows[--vaLo]!);
  }
  return { rows, poc, vaLo, vaHi, max: tot(rows[poc]!) };
}
