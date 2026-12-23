import { yearDetail, yearTotals, type YearTicker } from '@/shared';
import { useMemo, useRef } from 'react';
import { CompanyLogo } from '../../components/CompanyLogo.tsx';
import { Dialog } from '../../components/Dialog.tsx';
import { toast } from '../../components/feedback.tsx';
import { shortCompany } from '../../lib/companyName.ts';
import { money } from '../../lib/format.ts';
import { usePrivate } from '../../lib/privacy.ts';
import { canShareFiles, composeImage, shareImage } from '../../lib/shareImage.ts';
import { signed, type CarteraModel } from './model.ts';
import './year.css';

const TOP = 3;
const eur = (v: number) => money(v, 'EUR', 2);

/** Cómo ha ido un año: la fila de «Ventas y cobros por año» con lo que hay detrás, y para compartir. */
export function YearDialog({ model, year, filtered, onClose }: {
  model: CarteraModel;
  year: number;
  /** Con filtros puestos, las cifras son solo de lo que se ve: se dice aquí y en la imagen. */
  filtered: boolean;
  onClose: () => void;
}) {
  usePrivate(); // vuelve a pintar al ocultar los importes
  const body = useRef<HTMLDivElement>(null);
  const totals = useMemo(() => yearTotals(model.ledger).find((y) => y.year === year), [model, year]);
  const detail = useMemo(() => yearDetail(model.ledger, model.view.operations, year), [model, year]);
  const nameOf = (t: string) => shortCompany(model.names.get(t) ?? t);
  const rowOf = (t: string) => model.ledger.byTicker.get(t);
  if (!totals) return null;

  const parts: [string, number][] = ([['Ventas', totals.realizedEur], ['Dividendos', totals.dividendsEur], ['Otros cobros', totals.otherEur]] as [string, number][])
    .filter(([label, v]) => label !== 'Otros cobros' || Math.abs(v) >= 0.005);
  const facts: [string, string][] = [
    ['Comprado', eur(detail.boughtEur)],
    ['Vendido', eur(detail.soldEur)],
    ['Comisiones', eur(detail.feesEur)],
    ['Retenciones', `${eur(detail.withheldEur)}${detail.withheldUnknown ? ` · ${detail.withheldUnknown} sin dato` : ''}`],
  ];
  const lists: [string, YearTicker[]][] = ([['Ventas que más contaron', detail.sales], ['Los que más pagaron', detail.payers]] as [string, YearTicker[]][])
    .map(([title, list]): [string, YearTicker[]] => [title, list.slice(0, TOP)]).filter(([, list]) => list.length > 0);
  const scope = filtered ? 'Solo lo que dejan ver los filtros' : null;

  /** La misma información en una imagen. Los importes los da `money()`: con el modo privado salen ocultos. */
  const share = async () => {
    const scale = Math.max(2, window.devicePixelRatio || 1);
    const css = getComputedStyle(body.current ?? document.documentElement);
    const color = (v: string, fallback: string) => css.getPropertyValue(v).trim() || fallback;
    const lines: { left: string; right?: string; head?: boolean; delta?: number }[] = [
      ...parts.map(([left, v]) => ({ left, right: eur(v), delta: v })),
      ...lists.flatMap(([title, list]) => [{ left: title, head: true }, ...list.map((x) => ({ left: nameOf(x.ticker), right: eur(x.amountEur), delta: x.amountEur }))]),
    ];
    const width = 380, line = 30, pad = 12;
    const canvas = document.createElement('canvas');
    canvas.width = width * scale;
    canvas.height = lines.length * line * scale;
    const ctx = canvas.getContext('2d');
    if (!ctx) return void toast('No se ha podido hacer la imagen', { kind: 'error' });
    ctx.scale(scale, scale);
    ctx.textBaseline = 'middle';
    lines.forEach((l, i) => {
      const y = i * line + line / 2;
      ctx.font = `${l.head ? 600 : 500} ${l.head ? 12 : 14}px ${css.fontFamily}`;
      const room = l.right ? width - 2 * pad - ctx.measureText(l.right).width - 12 : width - 2 * pad;
      let left = l.left;
      while (left.length > 1 && ctx.measureText(left).width > room) left = `${left.slice(0, -2).trimEnd()}…`;
      ctx.fillStyle = l.head ? color('--text-2', '#666') : color('--text', '#000');
      ctx.fillText(left, pad, y + (l.head ? 4 : 0));
      if (!l.right) return;
      const tone = signed(l.delta);
      ctx.textAlign = 'right';
      ctx.fillStyle = tone ? color(tone === 'up' ? '--up' : '--down', '#000') : color('--text', '#000');
      ctx.fillText(l.right, width - pad, y);
      ctx.textAlign = 'left';
    });
    const image = composeImage({
      body: canvas, scale, background: color('--surface', '#fff'), font: css.fontFamily,
      title: [
        { text: `Mi ${year}: ${eur(totals.totalEur)}`, color: color('--text', '#000'), weight: 650 },
        { text: scope ?? 'Ventas y cobros del año', color: color('--text-2', '#666') },
      ],
      footer: { text: 'Portfolio Tracker', color: color('--text-2', '#666') },
    });
    if (!image) return;
    if (await shareImage(image, `cartera-${year}.png`, `Mi ${year}`) === 'downloaded') toast('Imagen descargada');
  };

  return (
    <Dialog title={String(year)} onClose={onClose} className="year-dialog"
      footer={<button type="button" className="btn btn--primary" onClick={() => void share()}>{canShareFiles() ? 'Compartir imagen' : 'Descargar imagen'}</button>}>
      <div ref={body} className="year">
        <p className={`year__total num delta ${signed(totals.totalEur)}`}>{eur(totals.totalEur)}</p>
        {scope && <p className="muted small">{scope}</p>}
        <dl className="year__parts">
          {parts.map(([label, v]) => <div key={label}><dt>{label}</dt><dd className={`num delta ${label === 'Ventas' ? signed(v) : ''}`}>{eur(v)}</dd></div>)}
        </dl>
        {lists.map(([title, list]) => (
          <section key={title}>
            <h3>{title}</h3>
            <ul className="year__list">
              {list.map((x) => (
                <li key={x.ticker}>
                  <CompanyLogo isin={rowOf(x.ticker)?.isin} symbol={x.ticker} name={nameOf(x.ticker)} size={32} />
                  <span className="year__name">{nameOf(x.ticker)}</span>
                  <span className={`num delta ${title.startsWith('Ventas') ? signed(x.amountEur) : ''}`}>{eur(x.amountEur)}</span>
                </li>
              ))}
            </ul>
          </section>
        ))}
        <dl className="year__facts">
          {facts.map(([label, v]) => <div key={label}><dt>{label}</dt><dd className="num">{v}</dd></div>)}
        </dl>
      </div>
    </Dialog>
  );
}
