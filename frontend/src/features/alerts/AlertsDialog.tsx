import type { SymbolSearchResult } from '@/shared';
import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { LOCALE } from '../../lib/locale.ts';
import { api } from '../../api/client.ts';
import { CompanyLogo } from '../../components/CompanyLogo.tsx';
import { Dialog } from '../../components/Dialog.tsx';
import { Icon } from '../../components/Icon.tsx';
import { useRecentSymbols } from '../../lib/recentSymbols.ts';
import { SymbolPicker } from '../items/SymbolPicker.tsx';
import { goToRow, openOnArrival } from '../watchlist/Highlights.tsx';
import { byDay } from './byDay.ts';
import { PushHint } from './PushHint.tsx';
import { PriceAlertDialog, PriceAlertList, usePriceAlerts } from './PriceAlerts.tsx';

const KIND_LABEL = {
  reached: 'Zona de compra',
  near: 'Cerca de compra',
  orderTouched: 'Orden de compra',
  orderExpiring: 'Caduca compra',
  price: 'Precio',
  sellReached: 'Zona de venta',
  sellNear: 'Cerca de venta',
  sellOrderTouched: 'Orden de venta',
  sellOrderExpiring: 'Caduca venta',
} as const;

const PILL = {
  reached: 'pill--reached',
  near: 'pill--veryNear',
  orderTouched: 'badge--order',
  orderExpiring: 'badge--danger',
  price: 'badge--fx',
  sellReached: 'pill--sell',
  sellNear: 'pill--sell-near',
  sellOrderTouched: 'badge--order',
  sellOrderExpiring: 'badge--danger',
} as const;

/** «Iberdrola: en zona de compra» → «Iberdrola»: qué ha pasado ya lo dice la etiqueta. */
const subject = (a: { kind: string; title: string }) => (a.kind === 'price' ? a.title : a.title.split(': ')[0]!);

const time = (iso: string) => new Date(iso).toLocaleTimeString(LOCALE, { hour: '2-digit', minute: '2-digit' });

/** Aviso nuevo del valor elegido: su precio y su divisa se piden antes, que sin ellos no se sabe si es de subida o de bajada. */
function NewAlert({ pick, onClose }: { pick: SymbolSearchResult; onClose: () => void }) {
  const quote = useQuery({ queryKey: ['alert-quote', pick.symbol], queryFn: () => api.quotes([pick.symbol]), staleTime: 30_000 });
  const q = quote.data?.find((x) => x.symbol === pick.symbol) ?? quote.data?.[0];
  return (
    <PriceAlertDialog symbol={pick.symbol} name={pick.name || pick.symbol} current={q?.price ?? null} currency={q?.currency} onClose={onClose}
      priceState={q?.price != null ? 'ready' : quote.isPending ? 'loading' : 'missing'} />
  );
}

/** Los avisos de precio puestos, los que ya han saltado y, desde aquí mismo, uno nuevo. */
export function AlertsDialog({ itemIds, onClose, onPeek, mine }: {
  itemIds: Map<string, number>;
  onClose: () => void;
  /** Abre la ficha de un valor que no está en la lista abierta. */
  onPeek?: (symbol: string) => void;
  /** Tus valores, para el buscador del aviso nuevo. */
  mine?: () => SymbolSearchResult[];
}) {
  /** Aviso nuevo: `''` mientras se busca el valor y, después, el elegido. */
  const [adding, setAdding] = useState<SymbolSearchResult | '' | null>(null);
  const [text, setText] = useState('');
  const recent = useRecentSymbols();
  const q = useQuery({ queryKey: ['alerts'], queryFn: api.alerts, refetchInterval: 30_000 });
  const pa = usePriceAlerts();
  const open = (symbol: string) => {
    const id = itemIds.get(symbol);
    onClose();
    if (id) {
      openOnArrival();
      setTimeout(() => goToRow(id), 50);
    }
    else onPeek?.(symbol);
  };
  // El aviso no guarda la divisa: se toma de la cotización de cada valor («Baja de 16,30 €», no «Baja de 16,30»).
  // La misma consulta y caché que el resto de la app; si no responde, el precio sale sin divisa como antes.
  const symbols = [...new Set(pa.alerts.map((a) => a.symbol))].sort();
  const quotes = useQuery({
    queryKey: ['alert-currencies', symbols],
    queryFn: () => api.quotes(symbols),
    enabled: symbols.length > 0,
    staleTime: 10 * 60_000,
    retry: false,
  });
  const currencyOf = (symbol: string) => quotes.data?.find((q) => q.symbol === symbol)?.currency;

  return (
    <>
    <Dialog title="Avisos" onClose={onClose} wide
      footer={<button type="button" className="btn btn--primary" onClick={() => setAdding('')}><Icon name="plus" size={16} /> Nuevo aviso</button>}>
      <section className="price-alert__section">
        {pa.alerts.length > 0 && (
          <>
            <h3 className="price-alert__h">Avisos de precio</h3>
            <PriceAlertList alerts={pa.alerts} currencyOf={currencyOf} onRemove={(id) => void pa.remove(id)} onOpen={onPeek ? open : undefined} showName />
          </>
        )}
        <PushHint />
      </section>
      <h3 className="price-alert__h">Historial</h3>
      {q.isPending && <p className="muted">Cargando…</p>}
      {q.isError && <div className="error-box">No se pudo leer el historial. <button type="button" className="btn btn--small" onClick={() => void q.refetch()}>Reintentar</button></div>}
      {q.data && q.data.length === 0 && (
        <p className="muted small">Todavía no ha saltado ninguno</p>
      )}
      {q.data && q.data.length > 0 && (
        byDay(q.data).map(({ day, alerts }) => (
          <section key={day} className="alert-day">
            <h4>{day}</h4>
            <ul>
              {alerts.map((a, i) => {
                const opens = itemIds.has(a.symbol) || !!onPeek;
                const Row = opens ? 'button' : 'div';
                return (
                  <li key={`${a.at}-${i}`}>
                    <Row className="alert-row" type={opens ? 'button' : undefined} onClick={opens ? () => open(a.symbol) : undefined}>
                      <CompanyLogo symbol={a.symbol} name={subject(a)} size={32} savedOnly />
                      <span className="alert-row__name">{subject(a)}</span>
                      <span className="muted small" title={`Mostrado en ${a.host}`}>{time(a.at)}</span>
                      <span className="alert-row__what"><span className={`pill ${PILL[a.kind]}`}>{KIND_LABEL[a.kind]}</span> <span className="muted small">{a.body}</span></span>
                    </Row>
                  </li>
                );
              })}
            </ul>
          </section>
        ))
      )}
    </Dialog>
    {adding === '' && (
      <Dialog title="Nuevo aviso" onBack={() => setAdding(null)} onClose={() => setAdding(null)} wide>
        <div className="field item-search item-search--only">
          <label htmlFor="alert-symbol">Nombre, ticker, ISIN o WKN</label>
          <SymbolPicker inputId="alert-symbol" value={text} autoFocus placeholder="" recent={recent} mine={mine} onChange={setText} onPick={(r) => { setText(''); setAdding(r); }} />
        </div>
      </Dialog>
    )}
    {adding && <NewAlert pick={adding} onClose={() => setAdding(null)} />}
    </>
  );
}
