import { KNOWN_BROKERS, OPERATION_LABELS, OPERATION_TYPES, sortOperations, type Operation, type OperationType } from '@/shared';
import { useMemo, useState } from 'react';
import { createPortal } from 'react-dom';
import { useReportFilters, type ExtraFilters } from './extraFilters.ts';
import { useOperationMutations } from '../../api/hooks.ts';
import { money, num, qty, price, shortDate } from '../../lib/format.ts';
import type { CarteraModel } from './model.ts';
import { SelectMenu } from '../../components/SelectMenu.tsx';
import { confirmAction, toast, toastError } from '../../components/feedback.tsx';
import { fold } from '../../lib/fold.ts';
import { isPrivate } from '../../lib/privacy.ts';
import { exportRegistro } from '../../lib/excel.ts';

const PAGE = 200;

/** «Registro»: todas las operaciones, con filtros y cambio de bróker de varias a la vez. */
export function RegistroView({
  model,
  onEdit,
  onImport,
  search: q,
  filterSlot,
  mobile = false,
  onFilters,
}: {
  model: CarteraModel;
  search: string;
  filterSlot: HTMLElement | null;
  /** En el móvil los filtros van en un diálogo: «Importar» sale junto al recuento. */
  mobile?: boolean;
  onFilters?: (f: ExtraFilters | null) => void;
  onEdit: (op: Operation) => void;
  onImport: () => void;
}) {
  const ops = model.view.operations;
  const [type, setType] = useState<OperationType | ''>('');
  const [broker, setBroker] = useState('');
  const [year, setYear] = useState('');
  const [review, setReview] = useState(false);
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [limit, setLimit] = useState(PAGE);
  const [newBroker, setNewBroker] = useState('');
  const { setBroker: bulk } = useOperationMutations();
  const [exporting, setExporting] = useState(false);

  const years = useMemo(() => [...new Set(ops.map((o) => o.date.slice(0, 4)))].sort().reverse(), [ops]);
  /** Divisa de cada valor, para rotular su precio por acción. */
  const currencies = useMemo(() => {
    const m = new Map<string, string>(model.view.instruments.map((i) => [i.ticker, i.currency]));
    for (const r of [...model.valuation.open, ...model.valuation.closed]) m.set(r.ticker, r.currency);
    return m;
  }, [model.view.instruments, model.valuation]);
  const issues = useMemo(() => new Map(model.ledger.issues.map((i) => [i.opId, i.message])), [model.ledger.issues]);
  /** «Notas» solo si alguna operación tiene nota o aviso: vacía para todas, la columna sobra. Con todas, no con las filtradas, para que no aparezca y desaparezca al filtrar. */
  const showNotes = useMemo(() => ops.some((o) => o.notes || issues.has(o.id)), [ops, issues]);
  const filtered = useMemo(() => {
    const needle = fold(q.trim());
    // Más recientes arriba, en el orden inverso exacto en que se procesan (fecha y «orden en el día»).
    return sortOperations(ops)
      .reverse()
      .filter(
        (o) =>
          (!needle ||
            fold(`${o.ticker} ${model.names.get(o.ticker) ?? ''} ${o.broker ?? ''} ${o.notes ?? ''}`).includes(needle)) &&
          (!type || o.type === type) &&
          (!broker || (broker === '-' ? !o.broker : o.broker === broker)) &&
          (!year || o.date.startsWith(year)) &&
          (!review || o.needsReview),
      );
  }, [ops, q, type, broker, year, review, model.names]);
  useReportFilters(onFilters, Number(!!type) + Number(!!broker) + Number(!!year) + Number(review), () => {
    setType('');
    setBroker('');
    setYear('');
    setReview(false);
  });
  const reviewCount = ops.filter((o) => o.needsReview).length;
  const allSelected = filtered.length > 0 && filtered.every((o) => selected.has(o.id));
  const toggle = (id: number) =>
    setSelected((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });

  // Cambio de bróker en bloque: nunca con el campo vacío (vaciaba el bróker de todas), con confirmación si son
  // varias y con «Deshacer», que devuelve a cada operación el bróker y la marca de revisión que tenía.
  const applyBroker = async () => {
    const to = newBroker.trim();
    if (!to) return;
    const before = ops.filter((o) => selected.has(o.id));
    if (before.length > 1 && !(await confirmAction({
      title: 'Cambiar el bróker',
      message: `Se pondrá «${to}» como bróker de ${before.length} operaciones: ${before.slice(0, 5)
        .map((o) => `${o.ticker} del ${shortDate(o.date)}`).join(', ')}${before.length > 5 ? ` y ${before.length - 5} más` : ''}.`,
      confirmLabel: `Cambiar ${before.length}`,
    }))) return;
    try {
      await bulk.mutateAsync({ ids: before.map((o) => o.id), broker: to, needsReview: false });
    } catch (e) {
      return toastError('No se pudo cambiar el bróker.')(e);
    }
    setSelected(new Set());
    setNewBroker('');
    toast(`Bróker cambiado en ${before.length === 1 ? '1 operación' : `${before.length} operaciones`}.`, {
      action: {
        label: 'Deshacer',
        onClick: async () => {
          const groups = new Map<string, { broker: string | null; needsReview: boolean; ids: number[] }>();
          for (const o of before) {
            const key = `${o.broker ?? ''}|${o.needsReview}`;
            const g = groups.get(key) ?? { broker: o.broker ?? null, needsReview: o.needsReview, ids: [] };
            g.ids.push(o.id);
            groups.set(key, g);
          }
          try {
            for (const g of groups.values()) await bulk.mutateAsync(g);
            toast('Bróker restaurado.');
          } catch (e) {
            toastError('No se pudo deshacer el cambio.')(e);
          }
        },
      },
    });
  };

  // Exporta lo que se ve: con un filtro puesto (un año, un bróker), solo esas operaciones. Como el Excel completo de
  // Ajustes, avisa si el modo privado está puesto, porque el archivo lleva todos los importes.
  const exportShown = async () => {
    if (isPrivate() && !(await confirmAction({
      title: 'Exportar con el modo privado',
      message: 'El Excel es una copia de tus operaciones y lleva todos los importes, aunque el modo privado esté puesto.',
      confirmLabel: 'Exportar',
    }))) return;
    setExporting(true);
    try {
      await exportRegistro(filtered, model.view.instruments);
    } catch (e) {
      toastError('No se pudo crear el Excel.')(e);
    } finally {
      setExporting(false);
    }
  };
  const exportButton = (label: string, className: string) => (
    <button type="button" className={className} onClick={() => void exportShown()} disabled={exporting || filtered.length === 0}
      title={filtered.length === ops.length ? 'Todas las operaciones, en Excel' : 'Las operaciones filtradas, en Excel'}>
      {exporting ? 'Preparando…' : label}
    </button>
  );

  return (
    <>
      {filterSlot && createPortal(<>
        <SelectMenu<OperationType | ''>
          label="Tipo"
          value={type}
          onChange={setType}
          options={[{ value: '', label: 'Todos los tipos' }, ...OPERATION_TYPES.map((t) => ({ value: t, label: OPERATION_LABELS[t] }))]}
        />
        <SelectMenu
          label="Bróker"
          value={broker}
          onChange={setBroker}
          options={[{ value: '', label: 'Todos los brókers' }, ...model.brokers.map((b) => ({ value: b, label: b })), { value: '-', label: 'Sin bróker' }]}
        />
        <SelectMenu
          label="Año"
          value={year}
          onChange={setYear}
          options={[{ value: '', label: 'Todos los años' }, ...years.map((y) => ({ value: y, label: y }))]}
        />
        {reviewCount > 0 && (
          <label className="check" style={{ marginBottom: 0 }}>
            <input type="checkbox" checked={review} onChange={(e) => setReview(e.target.checked)} /> Por revisar ({reviewCount})
          </label>
        )}
        {!mobile && <button type="button" className="btn cartera-filters__end" onClick={onImport}>Importar operaciones</button>}
        {!mobile && exportButton('Exportar a Excel', 'btn')}
      </>, filterSlot)}

      {selected.size > 0 && (
        <div className="toolbar bulkbar" role="region" aria-label="Operaciones seleccionadas">
          <strong>{selected.size} seleccionadas</strong>
          <label htmlFor="bulk-broker">Cambiar bróker a</label>
          <input id="bulk-broker" className="search" style={{ width: 160 }} list="bulk-brokers" value={newBroker} onChange={(e) => setNewBroker(e.target.value)} />
          <datalist id="bulk-brokers">
            {[...new Set([...KNOWN_BROKERS, ...model.brokers])].map((b) => (
              <option key={b} value={b} />
            ))}
          </datalist>
          <button type="button" className="btn btn--primary" onClick={() => void applyBroker()} disabled={bulk.isPending || !newBroker.trim()}>
            Aplicar
          </button>
          <button type="button" className="btn" onClick={() => setSelected(new Set())}>
            Quitar selección
          </button>
        </div>
      )}

      <p className="muted small registro__count">
        <span>
          {filtered.length === ops.length ? `${ops.length} operaciones` : `${filtered.length} de ${ops.length} operaciones`}. Pulsa
          una fila para editarla.
        </span>
        {mobile && <span className="registro__count-actions">
          <button type="button" className="btn btn--small" onClick={onImport}>Importar</button>
          {exportButton('Exportar', 'btn btn--small')}
        </span>}
      </p>
      <div className="table-wrap">
        <table className="wl-table cartera-table cartera-compact registro-table">
          <thead>
            <tr>
              <th className="col-check">
                <label className="check-hit">
                  <input
                    type="checkbox"
                    aria-label="Seleccionar todas las filtradas"
                    checked={allSelected}
                    onChange={() => setSelected(allSelected ? new Set() : new Set(filtered.map((o) => o.id)))}
                  />
                </label>
              </th>
              <th className="col-date">Fecha</th>
              <th className="col-instrument">Valor<span className="registro-mobile"> y fecha</span></th>
              <th className="col-type">Tipo</th>
              <th className="al-right">Acciones</th>
              <th className="al-right">Precio</th>
              <th className="al-right col-amount">Importe €</th>
              <th className="al-right" title="Retención en España / en origen">
                Retenciones
              </th>
              <th>Bróker</th>
              {showNotes && <th>Notas</th>}
            </tr>
          </thead>
          <tbody>
            {filtered.slice(0, limit).map((o) => (
              <tr key={o.id} className={`row row--click${issues.has(o.id) ? ' row--issue' : ''}`} onClick={() => onEdit(o)}>
                <td className="col-check" onClick={(e) => e.stopPropagation()}>
                  <label className="check-hit">
                    <input type="checkbox" aria-label={`Seleccionar ${o.ticker} ${o.date}`} checked={selected.has(o.id)} onChange={() => toggle(o.id)} />
                  </label>
                </td>
                <td className="num col-date">
                  {shortDate(o.date)}
                  {o.dayOrder != null && <span className="sub" title="Orden en el día"> ·{o.dayOrder}</span>}
                </td>
                <td className="col-instrument">
                  <div className="stack">
                    <button type="button" className="name name-btn ticker" onClick={(event) => {
                      event.stopPropagation();
                      onEdit(o);
                    }} aria-label={`Editar ${o.ticker} del ${shortDate(o.date)}`}>{o.ticker}</button>
                    <span className="sub registro-desktop">{model.names.get(o.ticker) !== o.ticker ? model.names.get(o.ticker) : ''}</span>
                    <span className="sub registro-mobile">{shortDate(o.date)}{o.broker ? ` · ${o.broker}` : ''}</span>
                    {o.needsReview && <span className="sub registro-mobile">Por revisar</span>}
                  </div>
                </td>
                <td className="col-type">
                  <span className={`optype optype--${o.type}`}>{OPERATION_LABELS[o.type]}</span>
                  {o.type === 'split' && <span className="sub"> ×{num(o.splitRatio, 2)}</span>}
                </td>
                <td className="al-right num">{o.shares ? qty(o.shares) : ''}</td>
                <td className="al-right num">{o.price ? price(o.price, currencies.get(o.ticker) ?? 'EUR') : ''}</td>
                <td className="al-right num col-amount">{o.amountEur ? money(o.amountEur, 'EUR', 2) : o.fees ? `−${money(o.fees, 'EUR', 2)}` : ''}</td>
                <td className="al-right num small">
                  {o.withholdingForeign
                    ? `${money(o.withholdingEs, 'EUR', 2)} / ${money(o.withholdingForeign, 'EUR', 2)}`
                    : o.withholdingEs != null
                      ? money(o.withholdingEs, 'EUR', 2)
                      : ''}
                </td>
                <td>
                  {o.broker ?? <span className="muted">–</span>}
                  {o.needsReview && (
                    <span className="badge badge--danger" title="Marcada para revisar">
                      revisar
                    </span>
                  )}
                </td>
                {showNotes && (
                  <td>
                    <span className="notes" title={issues.get(o.id) ?? o.notes ?? undefined}>
                      {issues.get(o.id) ?? o.notes}
                    </span>
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {filtered.length > limit && (
        <p className="center">
          <button type="button" className="btn" onClick={() => setLimit((l) => l + PAGE)}>
            Ver más ({filtered.length - limit} restantes)
          </button>
        </p>
      )}
    </>
  );
}
