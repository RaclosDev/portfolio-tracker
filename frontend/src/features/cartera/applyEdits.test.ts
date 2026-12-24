import type { CashBalances, Target } from '@/shared';
import { describe, expect, it } from 'vitest';
import { cashAfter, targetsAfter } from './applyEdits.ts';

const target = (ticker: string, weight: number): Target => ({ ticker, name: ticker, weight });

describe('guardar solo lo tocado sobre lo que haya ahora', () => {
  const now: CashBalances = { ING: { eur: 1000, date: '2026-12-01', lastOpId: 5 }, IBKR: { eur: 8000, date: '2026-12-20', lastOpId: 9 } };

  it('el efectivo de otro bróker, cambiado mientras tanto, se queda como está', () => {
    expect(cashAfter(now, new Map([['ING', 1500]]), '2026-12-24', 7)).toEqual({ ING: { eur: 1500, date: '2026-12-24', lastOpId: 7 }, IBKR: now.IBKR });
    expect(cashAfter(now, new Map([['ING', null]]), '2026-12-24', 7)).toEqual({ IBKR: now.IBKR });
  });

  it('una operación recuperada con el diálogo abierto sigue contada en el saldo', () => {
    const undone: CashBalances = { ING: { eur: 1000, date: '2026-12-01', lastOpId: 5, included: [6, 12] } };
    expect(cashAfter(undone, new Map([['ING', 1500]]), '2026-12-24', 10).ING).toEqual({ eur: 1500, date: '2026-12-24', lastOpId: 10, included: [12] });
  });

  it('los pesos: cambia, quita y añade lo tocado, y respeta lo llegado, lo cambiado y lo quitado fuera', () => {
    const before = [target('A', 0.1), target('B', 0.1), target('C', 0.1), target('D', 0.1)];
    const elsewhere = [target('A', 0.1), target('B', 0.2), target('C', 0.1), target('E', 0.3)];
    const mine = [target('A', 0.15), target('B', 0.1), target('D', 0.1), target('F', 0.05)];
    expect(targetsAfter(elsewhere, before, mine)).toEqual([target('A', 0.15), target('B', 0.2), target('E', 0.3), target('F', 0.05)]);
  });

  it('el mismo valor añadido aquí y fuera no sale dos veces', () => {
    expect(targetsAfter([target('Oro', 0.1)], [], [target('oro', 0.2)])).toEqual([target('oro', 0.2)]);
  });
});
