import { useIsFetching } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { shortDate } from '../../lib/format.ts';
import { useAccountPref } from '../../lib/accountPrefs.ts';
import { usePortfolioSplits } from '../../api/hooks.ts';
import { Icon } from '../../components/Icon.tsx';
import type { CarteraModel } from './model.ts';
import type { OperationDraft } from './OperationDialog.tsx';

const isList = (v: unknown) => Array.isArray(v);
const round = (n: number) => Number(n.toFixed(4)).toString().replace('.', ',');

/** Lo que se espera a la gráfica de Evolución antes de mirar los splits. */
const PATIENCE_MS = 8_000;

/**
 * Los splits se miran cuando Evolución ya ha llegado (o ha fallado): las dos peticiones a la vez se repartían el
 * procesador del servidor y la gráfica, que es lo que se está mirando, salía más tarde. En las pestañas sin gráfica no
 * hay nada que esperar.
 */
function useAfterHistory(): boolean {
  const drawing = useIsFetching({ queryKey: ['portfolio-history'] }) > 0;
  const [settled, setSettled] = useState(false);
  useEffect(() => {
    if (settled) return;
    // Medio segundo de margen: al montar, la gráfica todavía no ha pedido nada.
    const id = window.setTimeout(() => setSettled(true), drawing ? PATIENCE_MS : 500);
    return () => window.clearTimeout(id);
  }, [drawing, settled]);
  return settled;
}

/** Un split que la cartera todavía no tiene apuntado: se abre ya relleno y solo hay que guardarlo. */
export function SplitNotice({ model, onApply }: { model: CarteraModel; onApply: (draft: OperationDraft) => void }) {
  const { data } = usePortfolioSplits(useAfterHistory());
  const [hidden, setHidden] = useAccountPref<string[]>('cartera.splits.ocultos', [], isList);
  const pending = (data ?? []).map((s) => ({ ...s, old: `${s.ticker}:${round(s.ratio)}`, key: `${s.ticker}:${round(s.ratio)}:${s.date.slice(0, 7)}` }))
    .filter((s) => !hidden.includes(s.key) && !hidden.includes(s.old)) // las ocultadas antes no llevan fecha
 ;
  return pending.map((s) => {
    const name = model.names.get(s.ticker) ?? s.ticker;
    const grouped = s.ratio < 1;
    const ratio = grouped ? `1:${round(1 / s.ratio)}` : round(s.ratio);
    return (
      <div key={s.key} className="notice split-notice no-print" role="status">
        <span>
          <strong>{name}</strong> {grouped ? `ha agrupado sus acciones: 1 nueva por cada ${round(1 / s.ratio)}` : `ha dividido sus acciones: ${round(s.ratio)} por cada una`} ({shortDate(s.date)}).
        </span>
        <button type="button" className="btn btn--small" onClick={() => onApply({ type: 'split', ticker: s.ticker, date: s.date, ratio })}>Aplicar</button>
        <button type="button" className="icon-btn" aria-label={`Ocultar el aviso de ${name}`} title="Ocultar" onClick={() => setHidden((h) => [...h, s.key])}><Icon name="close" size={16} /></button>
      </div>
    );
  });
}
