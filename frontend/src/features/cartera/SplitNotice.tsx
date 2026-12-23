import { shortDate } from '../../lib/format.ts';
import { useAccountPref } from '../../lib/accountPrefs.ts';
import { usePortfolioSplits } from '../../api/hooks.ts';
import { Icon } from '../../components/Icon.tsx';
import type { CarteraModel } from './model.ts';
import type { OperationDraft } from './OperationDialog.tsx';

const isList = (v: unknown) => Array.isArray(v);
const round = (n: number) => Number(n.toFixed(4)).toString().replace('.', ',');

/** Un split que la cartera todavía no tiene apuntado: se abre ya relleno y solo hay que guardarlo. */
export function SplitNotice({ model, onApply }: { model: CarteraModel; onApply: (draft: OperationDraft) => void }) {
  const { data } = usePortfolioSplits();
  const [hidden, setHidden] = useAccountPref<string[]>('cartera.splits.ocultos', [], isList);
  const pending = (data ?? []).map((s) => ({ ...s, key: `${s.ticker}:${round(s.ratio)}` })).filter((s) => !hidden.includes(s.key));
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
