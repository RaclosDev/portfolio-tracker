import { INSTRUMENT_KIND_NOUNS, OPERATION_LABELS, type TaxYear } from '@/shared';
import { useState, type ReactNode } from 'react';
import { exportRenta } from '../../lib/excel.ts';
import { isPrivate } from '../../lib/privacy.ts';
import { confirmAction } from '../../components/feedback.tsx';
import { money, qty, shortDate } from '../../lib/format.ts';
import { MOBILE, useMedia } from '../../lib/useMedia.ts';
import { LossesNow } from './LossesNow.tsx';
import { signed, type CarteraModel } from './model.ts';
import { InfoTip } from '../../components/HoverInfo.tsx';
import { SelectMenu } from '../../components/SelectMenu.tsx';

const eur = (v: number | null | undefined) => money(v, 'EUR', 2);

/** Fechas de compra de una venta FIFO: hasta dos y «+N» para el resto, en vez de una lista interminable. */
function buyDates(dates: string[]) {
  const unique = [...new Set(dates)].sort();
  const shown = unique.slice(0, 2).map(shortDate).join(', ');
  return unique.length > 2 ? <span title={unique.map(shortDate).join(', ')}>{shown} <span className="muted">+{unique.length - 2}</span></span> : shown;
}

function Line({ label, value, strong, neutral, help }: { label: ReactNode; value: number; strong?: boolean; /** Lo que hay que pagar no es una ganancia: sin verde. */ neutral?: boolean; help?: string }) {
  return (
    <tr className={strong ? 'renta-line--strong' : undefined}>
      <th scope="row" title={help}>
        {label}
      </th>
      <td className={`al-right num ${strong && !neutral ? `delta ${signed(value)}` : ''}`}>{eur(value || 0)}</td>
    </tr>
  );
}

/** Una venta o un cobro en el móvil: el resultado siempre a la vista, sin deslizar la tabla. */
function Entry({ name, value, neutral, left, right }: { name: string; value: number; neutral?: boolean; left?: ReactNode; right?: ReactNode }) {
  return (
    <li>
      <span className="renta-list__name">{name}</span>
      <strong className={`num ${neutral ? '' : `delta ${signed(value)}`}`}>{eur(value || 0)}</strong>
      <span className="sub num">{left}</span>
      <span className="sub num">{right}</span>
    </li>
  );
}

function Withheld({ es, estimated, foreign }: { es?: number | null; estimated?: boolean; foreign?: number | null }) {
  return <>
    {es ? <>Ret. España {eur(es)}{estimated && ' (est.)'}</> : null}
    {es && foreign ? <br /> : null}
    {foreign ? <>Ret. origen {eur(foreign)}</> : null}
  </>;
}

/** «Renta»: lo que hay que declarar cada año en la base del ahorro, con exportación a Excel e impresión. */
export function RentaView({ model, onOpen }: { model: CarteraModel; onOpen: (ticker: string) => void }) {
  const thisYear = new Date().getFullYear();
  const years = [...model.taxYears].reverse();
  // El último cerrado, que es el que se declara; en noviembre y diciembre, el que está por cerrar.
  const [picked, setYear] = useState<number | null>(null);
  const year = years.some((y) => y.year === picked) ? picked
    : years.find((y) => y.year < thisYear + (new Date().getMonth() >= 10 ? 1 : 0))?.year ?? years[0]?.year;
  const [busy, setBusy] = useState(false);
  const mobile = useMedia(MOBILE);
  const y: TaxYear | undefined = years.find((x) => x.year === year);
  if (!y) return <p className="empty">Todavía no hay nada que declarar.</p>;
  const name = (t: string) => model.names.get(t) ?? t;
  const isFund = (t: string) => model.ledger.byTicker.get(t)?.kind === 'FUND';
  const carriedUsed = y.carriedUsed.reduce((s, c) => s + c.amount, 0);
  const pays = y.balanceEstimate > -0.005;
  const sales = y.sales.length + y.rights.length;
  // «Computable» solo aporta si la regla de recompra cambia algún resultado.
  const showComputable = y.sales.some((s) => Math.abs(s.computableEur - s.taxGainEur) > 0.005);
  const hasFees = y.rcmLines.some((l) => l.item.feesEur);
  const hasForeign = y.rcmLines.some((l) => l.item.withholdingForeign);
  const hasEs = y.rcmLines.some((l) => l.withholdingEs);
  // Solo la de estos cobros: `y.withholdingEs` lleva además la de los reembolsos de fondos.
  const rcmWithheldEs = y.rcmLines.reduce((s, l) => s + l.withholdingEs, 0);
  // Ventas con pérdida de valores cuyo tipo es una deducción: el plazo de la recompra (dos meses o un año) depende de él.
  const guessedKinds = [...new Map(y.sales
    .filter((s) => s.taxGainEur < -0.005 || s.deferredLossEur > 0.005)
    .map((s) => model.ledger.byTicker.get(s.ticker))
    .filter((t) => t?.kindGuessed)
    .map((t) => [t!.ticker, t!] as const)).values()];
  const salesTotals = {
    proceeds: y.sales.reduce((a, s) => a + s.proceedsEur, 0) + y.rights.reduce((a, r) => a + r.grossEur, 0),
    cost: y.sales.reduce((a, s) => a + s.taxCostEur, 0) + y.rights.reduce((a, r) => a + (r.feesEur ?? 0), 0),
    gain: y.sales.reduce((a, s) => a + s.taxGainEur, 0) + y.rights.reduce((a, r) => a + r.gainEur, 0),
  };

  return (
    <div className="renta">
      <div className="toolbar renta-toolbar no-print">
        <label htmlFor="renta-year">Ejercicio</label>
        <SelectMenu<number>
          id="renta-year"
          label="Ejercicio"
          value={year ?? 0}
          onChange={setYear}
          options={years.map((x) => ({ value: x.year, label: `${x.year}${x.year === thisYear ? ' (en curso)' : ''}` }))}
        />
        <span className="spacer" />
        <button
          type="button"
          className="btn"
          title="Descargar en Excel"
          disabled={busy}
          onClick={async () => {
            setBusy(true);
            try {
              if (isPrivate() && !(await confirmAction({
                title: 'Exportar con el modo privado',
                message: 'El Excel de la Renta lleva todos los importes, aunque el modo privado esté puesto.',
                confirmLabel: 'Exportar',
              }))) return;
              await exportRenta(y, model.names);
            } finally {
              setBusy(false);
            }
          }}
        >
          Excel
        </button>
        <button type="button" className="btn" onClick={() => window.print()} title="Imprimir o guardar como PDF">
          PDF
        </button>
      </div>

      <section className="pcard renta-hero" aria-label={`Resultado estimado de ${y.year}`}>
        <div className="renta-hero__main">
          <p className="hl-label">Renta {y.year}{y.year === thisYear ? ' (en curso)' : ''} · {pays ? 'a pagar' : 'a devolver'} (estimado)</p>
          <p className={`renta-hero__figure num${pays ? '' : ' delta up'}`}>{eur(Math.abs(y.balanceEstimate))}</p>
        </div>
        <table className="renta-summary">
          <tbody>
            {y.losses !== 0 && <Line label="Ganancias" value={y.gains} />}
            {y.losses !== 0 && <Line label="Pérdidas" value={y.losses} />}
            <Line label="Ganancias patrimoniales" value={y.gpBalance} strong />
            {y.shortTermBalance !== 0 && <Line label="De un año o menos (a la base general)" value={y.shortTermBalance} />}
            {y.rcmFees !== 0 && <Line label="Ingresos íntegros" value={y.rcmGross} />}
            {y.rcmFees !== 0 && <Line label="Gastos (comisiones)" value={-y.rcmFees} />}
            <Line label="Capital mobiliario" value={y.rcmBalance} strong neutral />
            {y.crossCompensation !== 0 && <Line label="Compensación entre saldos (hasta el 25 %)" value={y.crossCompensation} />}
            {carriedUsed > 0 && <Line label={`Pérdidas de ${y.carriedUsed.map((c) => c.year).join(', ')}`} value={-carriedUsed} />}
            <Line label="Base imponible del ahorro" value={y.taxBase} strong neutral />
            <Line label="Cuota estimada" value={y.taxEstimate} />
            <Line
              label={y.withholdingEs === 0 && y.rcmBalance > 0 ? 'Retenciones (no apuntadas)' : 'Retenciones en España'}
              help="Para años anteriores a 2026 importados del Excel no hay dato de retención: el resultado sale más alto de lo real"
              value={-y.withholdingEs}
            />
            {y.foreignDeduction > 0 && <Line label="Doble imposición (estimada)" value={-y.foreignDeduction} />}
          </tbody>
        </table>
        {y.shortTermBalance !== 0 && (
          <p className="pcard__note">
            En {y.year} lo vendido con un año o menos de antigüedad tributaba en la base general, no en la del ahorro: no entra en el
            saldo ni en la cuota estimada, y su impuesto depende del resto de tus rentas.
          </p>
        )}
        {(y.deferred > 0 || y.released > 0) && (
          <p className="pcard__note">
            Regla de recompra:{' '}
            {[
              y.deferred > 0 && `${eur(y.deferred)} de pérdidas no cuentan este año porque recompraste dentro del plazo (dos meses; un año en los fondos) y contarán al vender lo recomprado`,
              y.released > 0 && `${eur(y.released)} de pérdidas aplazadas antes cuentan ya en las ventas de este año`,
            ]
              .filter(Boolean)
              .join('; ')}
            .
          </p>
        )}
        {guessedKinds.length > 0 && (
          <p className="pcard__note">
            Revisa el tipo de {guessedKinds.map((t) => `${name(t.ticker)} (tomado como ${INSTRUMENT_KIND_NOUNS[t.kind]})`).join(', ')}: no
            tiene cotización ni tipo guardado y se ha deducido del nombre. La regla de recompra es de dos meses para lo que cotiza y de un año
            para los fondos. Puedes fijarlo en la ficha del valor, en «Tipo».
          </p>
        )}
        {y.salesWithholdingEs > 0 && (
          <p className="pcard__note">{eur(y.salesWithholdingEs)} retenidos en reembolsos de fondos: se descuentan de la cuota con las demás retenciones.</p>
        )}
        {y.withholdingEsEstimated > 0 && (
          <p className="pcard__note">{eur(y.withholdingEsEstimated)} de retenciones no estaban apuntadas: se estiman al 19 % porque el bróker es español y retiene. Con un bróker extranjero no se estima nada.</p>
        )}
        {y.carriedPending.length > 0 && (
          <p className="pcard__note">
            Pérdidas por compensar más adelante:{' '}
            {y.carriedPending.map((c) => `${eur(c.amount)} de ${c.year}${c.kind === 'rcm' ? ' (RCM)' : ''}, hasta ${c.year + 4}`).join(' · ')}.
          </p>
        )}
      </section>

      {y.year === thisYear && y.gpBalance > 0 && <LossesNow open={model.valuation.open} onOpen={onOpen} />}

      <section className="pcard renta-block">
        <div className="pcard__head">
          <h2>Transmisiones <span className="pcard__sub">· {sales} {sales === 1 ? 'venta' : 'ventas'}</span></h2>
        </div>
        {sales === 0 ? (
          <p className="pcard__note">Sin ventas en {y.year}.</p>
        ) : mobile ? (
          <ul className="renta-list">
            {y.sales.map((s) => (
              <Entry key={`s${s.id}`} name={name(s.ticker)} value={showComputable ? s.computableEur : s.taxGainEur}
                left={<>{shortDate(s.date)} · {qty(s.shares)} {isFund(s.ticker) ? (s.shares === 1 ? 'participación' : 'participaciones') : s.shares === 1 ? 'acción' : 'acciones'}<br />Compra: {buyDates(s.matches.map((m) => m.buyDate))}</>}
                right={<>{eur(s.proceedsEur)}<br />{eur(-s.taxCostEur)}{s.deferredLossEur > 0 && <><br />aplazados {eur(s.deferredLossEur)}</>}</>} />
            ))}
            {y.rights.map((r) => (
              <Entry key={`r${r.id}`} name={name(r.ticker)} value={r.gainEur} left={<>{shortDate(r.date)} · venta de derechos</>}
                right={r.feesEur ? <>{eur(r.grossEur)}<br />{eur(-r.feesEur)}</> : null} />
            ))}
            <Entry name="Total" value={showComputable ? y.gpBalance : salesTotals.gain} right={<>{eur(salesTotals.proceeds)}<br />{eur(-salesTotals.cost)}</>} />
          </ul>
        ) : (
          <div className="table-wrap">
            <table className="wl-table cartera-table renta-table">
              <thead>
                <tr>
                  <th>Valor</th>
                  <th>Venta</th>
                  <th>Compra</th>
                  <th className="al-right">Acciones</th>
                  <th className="al-right">Transmisión</th>
                  <th className="al-right">Adquisición</th>
                  <th className="al-right">Resultado</th>
                  {showComputable && <th className="al-right" title="Lo que se declara tras aplicar la regla de recompra">Computable</th>}
                </tr>
              </thead>
              <tbody>
                {y.sales.map((s) => (
                  <tr key={`s${s.id}`}>
                    <td>
                      <div className="stack">
                        <span className="name">{name(s.ticker)}</span>
                        <span className="sub ticker">{s.ticker}</span>
                      </div>
                    </td>
                    <td className="num">{shortDate(s.date)}</td>
                    <td className="num">{buyDates(s.matches.map((m) => m.buyDate))}</td>
                    <td className="al-right num">{qty(s.shares)}</td>
                    <td className="al-right num">{eur(s.proceedsEur)}</td>
                    <td className="al-right num">{eur(s.taxCostEur)}</td>
                    <td className={`al-right num delta ${signed(s.taxGainEur)}`}>{eur(s.taxGainEur)}</td>
                    {showComputable && (
                      <td className={`al-right num delta ${signed(s.computableEur)}`} title={s.deferredLossEur ? `Aplazados ${eur(s.deferredLossEur)} por recompra dentro del plazo` : undefined}>
                        {s.deferredLossEur > 0 && <span className="badge badge--danger">recompra</span>} {eur(s.computableEur)}
                      </td>
                    )}
                  </tr>
                ))}
                {y.rights.map((r) => (
                  <tr key={`r${r.id}`}>
                    <td>
                      <div className="stack">
                        <span className="name">{name(r.ticker)}</span>
                        <span className="sub"><span className="ticker">{r.ticker}</span> · venta de derechos</span>
                      </div>
                    </td>
                    <td className="num">{shortDate(r.date)}</td>
                    <td />
                    <td />
                    <td className="al-right num">{eur(r.grossEur)}</td>
                    <td className="al-right num">{r.feesEur ? eur(r.feesEur) : ''}</td>
                    <td className={`al-right num delta ${signed(r.gainEur)}`}>{eur(r.gainEur)}</td>
                    {showComputable && <td className={`al-right num delta ${signed(r.gainEur)}`}>{eur(r.gainEur)}</td>}
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr>
                  <th scope="row" colSpan={4}>Total</th>
                  <td className="al-right num">{eur(salesTotals.proceeds)}</td>
                  <td className="al-right num">{eur(salesTotals.cost)}</td>
                  <td className={`al-right num delta ${signed(salesTotals.gain)}`}>{eur(salesTotals.gain)}</td>
                  {showComputable && <td className={`al-right num delta ${signed(y.gpBalance)}`}>{eur(y.gpBalance)}</td>}
                </tr>
              </tfoot>
            </table>
          </div>
        )}
      </section>

      <section className="pcard renta-block">
        <div className="pcard__head">
          <h2>Dividendos y primas <span className="pcard__sub">· {y.rcmLines.length} {y.rcmLines.length === 1 ? 'cobro' : 'cobros'}</span></h2>
        </div>
        {y.rcmLines.length === 0 ? (
          <p className="pcard__note">Sin cobros en {y.year}.</p>
        ) : mobile ? (
          <ul className="renta-list">
            {y.rcmLines.map(({ item: i, withholdingEs, estimated }) => (
              <Entry key={i.id} name={name(i.ticker)} value={i.rcmEur} neutral
                left={<>{shortDate(i.date)}{i.type !== 'dividend' && ` · ${OPERATION_LABELS[i.type].toLowerCase()}`}{i.feesEur ? <><br />Comisiones {eur(i.feesEur)}</> : null}</>}
                right={<Withheld es={withholdingEs} estimated={estimated} foreign={i.withholdingForeign} />} />
            ))}
            <Entry name="Total" value={y.rcmBalance} neutral right={<Withheld es={rcmWithheldEs} foreign={y.withholdingForeign} />} />
          </ul>
        ) : (
          <div className="table-wrap">
            <table className="wl-table cartera-table renta-table">
              <thead>
                <tr>
                  <th>Valor</th>
                  <th>Fecha</th>
                  {hasFees && <th className="al-right">Bruto</th>}
                  {hasFees && <th className="al-right">Comisiones</th>}
                  {hasEs && <th className="al-right">Ret. España</th>}
                  {hasForeign && <th className="al-right">Ret. origen</th>}
                  <th className="al-right">Rendimiento</th>
                </tr>
              </thead>
              <tbody>
                {y.rcmLines.map(({ item: i, withholdingEs, estimated }) => (
                  <tr key={i.id}>
                    <td>
                      <div className="stack">
                        <span className="name">{name(i.ticker)}</span>
                        <span className="sub"><span className="ticker">{i.ticker}</span>{i.type !== 'dividend' && ` · ${OPERATION_LABELS[i.type].toLowerCase()}`}</span>
                      </div>
                    </td>
                    <td className="num">{shortDate(i.date)}</td>
                    {hasFees && <td className="al-right num">{eur(i.grossEur)}</td>}
                    {hasFees && <td className="al-right num">{i.feesEur ? eur(i.feesEur) : ''}</td>}
                    {hasEs && <td className="al-right num">
                      {estimated && <span className="badge" title="No está apuntada: se estima al 19 %">est.</span>} {eur(withholdingEs)}
                    </td>}
                    {hasForeign && <td className="al-right num">{i.withholdingForeign ? eur(i.withholdingForeign) : ''}</td>}
                    <td className="al-right num">{eur(i.rcmEur)}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr>
                  <th scope="row" colSpan={2}>Total</th>
                  {hasFees && <td className="al-right num">{eur(y.rcmGross)}</td>}
                  {hasFees && <td className="al-right num">{eur(y.rcmFees)}</td>}
                  {hasEs && <td className="al-right num">{eur(rcmWithheldEs)}</td>}
                  {hasForeign && <td className="al-right num">{eur(y.withholdingForeign)}</td>}
                  <td className="al-right num">{eur(y.rcmBalance)}</td>
                </tr>
              </tfoot>
            </table>
          </div>
        )}
      </section>

      <p className="footnote renta__note">
        Estimación, no es un cálculo oficial
        <InfoTip label="Cómo se calcula la Renta">
          FIFO por valor (todos los brókers juntos), regla de recompra (dos meses; un año en los fondos), compensación del 25 % y arrastre
          de pérdidas cuatro años. La cuota usa la escala del ahorro estatal + autonómica general de ese año. Compruébalo con los datos
          fiscales de la Agencia Tributaria.
        </InfoTip>
      </p>
    </div>
  );
}
