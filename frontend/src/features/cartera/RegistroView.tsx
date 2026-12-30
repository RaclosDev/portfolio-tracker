import { operationCurrency, ratioLabel } from './operationCurrency.ts';
import { KNOWN_BROKERS, OPERATION_LABELS, OPERATION_TYPES, sortOperations, type Operation, type OperationType } from '@/shared';
import { Fragment, useMemo, useState } from 'react';
import { CompanyLogo } from '../../components/CompanyLogo.tsx';
import { useRootClass } from '../../lib/rootClass.ts';
import { usePrinting } from '../../lib/useMedia.ts';
import { useLongPress } from '../../lib/useLongPress.ts';
import { LOCALE } from '../../lib/locale.ts';
import { createPortal } from 'react-dom';
import { useReportFilters, type ExtraFilters } from './extraFilters.ts';
import { useOperationMutations } from '../../api/hooks.ts';
import { count, money, num, qty, price, shortDate } from '../../lib/format.ts';
import type { CarteraModel } from './model.ts';
import { Icon } from '../../components/Icon.tsx';
import { useEur } from './useEur.ts';
import { NoMatch } from './NoMatch.tsx';
import { knownBroker } from './knownBroker.ts';
import { MoreMenu } from '../../components/MoreMenu.tsx';
import { SelectMenu } from '../../components/SelectMenu.tsx';
import { confirmAction, toast, toastError } from '../../components/feedback.tsx';
import { fold } from '../../lib/fold.ts';
import { isPrivate, privateText } from '../../lib/privacy.ts';
import { exportRegistro } from '../../lib/excel.ts';

const PAGE = 200;

const MONTH = new Intl.DateTimeFormat(LOCALE, { month: 'long', year: 'numeric', timeZone: 'UTC' });
/** «Noviembre de 2026», para separar las operaciones por meses en el móvil. */
const monthTitle = (date: string) => {
  const text = MONTH.format(new Date(`${date.slice(0, 7)}-01T00:00:00Z`));
  return text[0]!.toUpperCase() + text.slice(1);
};

/** «Registro»: todas las operaciones, con filtros y cambio de bróker de varias a la vez. */
export function RegistroView({
  model,
  onEdit,
  onImport,
  search: q,
  filterSlot,
  menuSlot,
  mobile = false,
  onFilters,
}: {
  model: CarteraModel;
  search: string;
  filterSlot: HTMLElement | null;
  /** Hueco del «⋯» en la barra de pestañas; en el móvil no hay sitio y sale junto al recuento. */
  menuSlot: HTMLElement | null;
  mobile?: boolean;
  onFilters?: (f: ExtraFilters | null) => void;
  onEdit: (op: Operation) => void;
  onImport: () => void;
}) {
  const eur = useEur();
  const ops = model.view.operations;
  const [type, setType] = useState<OperationType | ''>('');
  const [brokerChosen, setBroker] = useState('');
  const [yearChosen, setYear] = useState('');
  const [reviewOnly, setReview] = useState(false);
  const [marked, setSelected] = useState<Set<number>>(new Set());
  /** Lo marcado que sigue existiendo: una operación se puede borrar aquí o en otro dispositivo. */
  const selected = useMemo(() => new Set(ops.filter((o) => marked.has(o.id)).map((o) => o.id)), [ops, marked]);
  /** Móvil: las casillas solo salen al elegir (pulsación larga o «Seleccionar»); entonces tocar una fila la marca. */
  const [picking, setPicking] = useState(false);
  const [limit, setLimit] = useState(PAGE);
  /** En el papel no hay «Ver más»: salen todas. */
  const printing = usePrinting();
  const manyBrokers = useMemo(() => new Set(ops.map((o) => o.broker)).size > 1, [ops]);
  const [newBroker, setNewBroker] = useState('');
  const { setBroker: bulk } = useOperationMutations();
  const [exporting, setExporting] = useState(false);

  const years = useMemo(() => [...new Set(ops.map((o) => o.date.slice(0, 4)))].sort().reverse(), [ops]);
  const reviewCount = ops.filter((o) => o.needsReview).length;
  // Un filtro que ya no está entre las opciones (el bróker se ha cambiado en todas) no cuenta: vaciaba la lista sin verse.
  const broker = brokerChosen === '-' || model.brokers.includes(brokerChosen) ? brokerChosen : '';
  const year = years.includes(yearChosen) ? yearChosen : '';
  const review = reviewOnly && reviewCount > 0;
  const issues = useMemo(() => new Map(model.ledger.issues.map((i) => [i.opId, i.message])), [model.ledger.issues]);
  const note = (o: Operation) => (issues.has(o.id) ? privateText(issues.get(o.id)!) : o.notes ?? undefined);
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
  const allSelected = filtered.length > 0 && filtered.every((o) => selected.has(o.id));
  const toggle = (id: number) =>
    setSelected((s) => {
      const n = new Set(s);
      if (n.has(id)) n.delete(id);
      else n.add(id);
      return n;
    });

  const stopPicking = () => {
    setSelected(new Set());
    setPicking(false);
  };
  const press = useLongPress<number>((id) => {
    setPicking(true);
    setSelected((s) => new Set(s).add(id));
  }, mobile);
  const showChecks = !mobile || picking;
  const showBulk = selected.size > 0 || (mobile && picking);
  useRootClass('has-bulkbar', showBulk);
  const instruments = useMemo(() => new Map(model.view.instruments.map((i) => [i.ticker, i])), [model.view.instruments]);
  /** Divisa del precio por acción de cada operación. */
  const currencyOf = (o: Operation) => {
    const i = instruments.get(o.ticker);
    return operationCurrency(o, i, i?.symbol ? model.view.quotes[i.symbol]?.currency : null);
  };

  // Cambio de bróker en bloque: nunca con el campo vacío (vaciaba el bróker de todas), con confirmación si son
  // varias y con «Deshacer», que devuelve a cada operación el bróker y la marca de revisión que tenía.
  const applyBroker = async () => {
    const before = ops.filter((o) => selected.has(o.id));
    // El de las que no se tocan: si se cambian todas las de un bróker, se le puede corregir cómo está escrito.
    const to = knownBroker(newBroker, ops.flatMap((o) => (o.broker && !selected.has(o.id) ? [o.broker] : [])));
    if (!to) return;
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
    stopPicking();
    setNewBroker('');
    toast(`Bróker cambiado en ${before.length === 1 ? '1 operación' : `${before.length} operaciones`}.`, {
      action: {
        label: 'Deshacer',
        // Cambiar el bróker cambia su versión: lo guardado antes en ellas ya no se puede deshacer.
        over: before.map((o) => `operation:${o.id}`),
        group: { key: 'broker', text: (n) => `${n} cambios de bróker.` },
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
            toast('Bróker restaurado.', { changed: before.map((o) => `operation:${o.id}`) });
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

  const menu = (
    <MoreMenu actions={[
      { label: 'Importar operaciones', onClick: onImport },
      { label: exporting ? 'Preparando…' : 'Exportar a Excel', onClick: () => void exportShown(), disabled: exporting || filtered.length === 0 },
      ...(mobile && !picking && filtered.length > 0 ? [{ label: 'Seleccionar varias', onClick: () => setPicking(true) }] : []),
    ]} />
  );

  return (
    <>
      {filterSlot && createPortal(<>
        <SelectMenu<OperationType | ''>
          label="Tipo"
          value={type}
          onChange={setType}
          options={[{ value: '', label: 'Todas las operaciones' }, ...OPERATION_TYPES.map((t) => ({ value: t, label: OPERATION_LABELS[t] }))]}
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
      </>, filterSlot)}

      {showBulk && (
        <div className="bulkbar" role="region" aria-label="Operaciones seleccionadas">
          <strong aria-live="polite">{selected.size === 1 ? '1 seleccionada' : `${selected.size} seleccionadas`}</strong>
          <label htmlFor="bulk-broker" className={mobile ? 'sr-only' : undefined}>Cambiar bróker a</label>
          <input id="bulk-broker" maxLength={40} className="search" placeholder={mobile ? 'Cambiar bróker a…' : 'Bróker'} list="bulk-brokers" value={newBroker} onChange={(e) => setNewBroker(e.target.value)} />
          <datalist id="bulk-brokers">
            {[...new Set([...KNOWN_BROKERS, ...model.brokers])].map((b) => (
              <option key={b} value={b} />
            ))}
          </datalist>
          <button type="button" className="btn btn--primary" onClick={() => void applyBroker()} disabled={bulk.isPending || !newBroker.trim() || selected.size === 0}>
            Aplicar
          </button>
          <button type="button" className="icon-btn bulkbar__close" onClick={stopPicking} aria-label="Quitar selección" title="Quitar selección">
            <Icon name="close" size={18} />
          </button>
        </div>
      )}

      <p className="muted small registro__count">
        <span>
          {filtered.length === ops.length ? count(ops.length, 'operación', 'operaciones') : `${num(filtered.length)} de ${count(ops.length, 'operación', 'operaciones')}`}
        </span>
        {mobile ? menu : menuSlot && createPortal(menu, menuSlot)}
      </p>
      {filtered.length === 0 && <NoMatch search={q} what="Ninguna operación" />}
      {filtered.length > 0 && <div className="table-wrap">
        <table className={`wl-table cartera-table cartera-compact registro-table${showChecks ? '' : ' no-checks'}${manyBrokers ? ' many-brokers' : ''}`}>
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
              <th className="al-right col-shares">Acciones</th>
              <th className="al-right col-price">Precio</th>
              <th className="al-right col-amount">Importe €</th>
              <th className="al-right" title="Retención en España / en origen">
                Retenciones
              </th>
              <th className="col-broker">Bróker</th>
              {showNotes && <th>Notas</th>}
            </tr>
          </thead>
          <tbody>
            {filtered.slice(0, printing ? undefined : limit).map((o, i, shown) => (
              <Fragment key={o.id}>
              {mobile && o.date.slice(0, 7) !== shown[i - 1]?.date.slice(0, 7) && (
                <tr className="registro-month"><th scope="rowgroup" colSpan={showChecks ? 3 : 2}>{monthTitle(o.date)}</th></tr>
              )}
              <tr className={`row row--click${issues.has(o.id) ? ' row--issue' : ''}${mobile && selected.has(o.id) ? ' row--picked' : ''}`}
                {...press.handlers(o.id)}
                onClick={() => { if (press.consumed()) return; if (mobile && picking) toggle(o.id); else onEdit(o); }}>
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
                  <div className="with-logo">
                  <CompanyLogo isin={instruments.get(o.ticker)?.isin} symbol={instruments.get(o.ticker)?.symbol ?? undefined} name={model.names.get(o.ticker) ?? o.ticker} />
                  <div className="stack">
                    <button type="button" className="name name-btn" onClick={(event) => {
                      event.stopPropagation();
                      if (press.consumed()) return;
                      if (mobile && picking) toggle(o.id);
                      else onEdit(o);
                    }} aria-label={`${mobile && picking ? 'Seleccionar' : 'Editar'} ${o.ticker} del ${shortDate(o.date)}`}>{model.names.get(o.ticker) ?? o.ticker}</button>
                    {model.names.get(o.ticker) !== o.ticker && <span className="sub ticker registro-desktop">{o.ticker}</span>}
                    <span className="sub registro-mobile">{shortDate(o.date)}{o.dayOrder != null && ` ·${o.dayOrder}`}{o.broker ? ` · ${o.broker}` : ''}</span>
                    {o.needsReview && <span className="sub registro-mobile">Por revisar</span>}
                  </div>
                  </div>
                </td>
                <td className="col-type">
                  <span className={`optype optype--${o.type}`}>{OPERATION_LABELS[o.type]}</span>
                  {o.type === 'split' && <> <span className="sub">{ratioLabel(o.splitRatio)}</span></>}
                </td>
                <td className="al-right num col-shares">{o.shares ? qty(o.shares) : ''}</td>
                <td className="al-right num col-price">{o.price ? price(o.price, currencyOf(o)) : ''}</td>
                <td className="al-right num col-amount">{o.amountEur ? eur(o.amountEur) : o.fees ? `−${eur(o.fees)}` : ''}
                  {mobile && <span className={`optype optype--${o.type}`}>{OPERATION_LABELS[o.type]}{o.type === 'split' && ` ${ratioLabel(o.splitRatio)}`}</span>}
                </td>
                <td className="al-right num small">
                  {o.withholdingForeign
                    ? `${money(o.withholdingEs, 'EUR', 2)} / ${money(o.withholdingForeign, 'EUR', 2)}`
                    : o.withholdingEs != null
                      ? money(o.withholdingEs, 'EUR', 2)
                      : ''}
                </td>
                <td className="col-broker">
                  {o.broker ?? <span className="muted">–</span>}
                  {o.needsReview && (
                    <span className="badge badge--danger" title="Marcada para revisar">
                      revisar
                    </span>
                  )}
                </td>
                {showNotes && (
                  <td>
                    <span className="notes" title={note(o)}>
                      {note(o)}
                    </span>
                  </td>
                )}
              </tr>
              </Fragment>
            ))}
          </tbody>
        </table>
      </div>}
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
