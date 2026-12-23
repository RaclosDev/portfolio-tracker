import { localToday, readCash, wealthByBroker } from '@/shared';
import { useMemo } from 'react';
import { useSavedPref } from '../../lib/savedPref.ts';
import type { CarteraModel } from './model.ts';

const KEY = 'cartera.efectivo';

export function useWealth(model: CarteraModel) {
  const pref = useSavedPref(KEY);
  const cash = useMemo(() => readCash(pref.value), [pref.value]);
  const today = localToday();
  const rows = useMemo(
    () => wealthByBroker({ open: model.valuation.open, operations: model.view.operations, ledger: model.ledger, cash, today }),
    [model, cash, today],
  );
  const known = rows.filter((r) => r.cashEur != null);
  return { ...pref, cash, rows, cashEur: known.length ? known.reduce((s, r) => s + r.cashEur!, 0) : null };
}
