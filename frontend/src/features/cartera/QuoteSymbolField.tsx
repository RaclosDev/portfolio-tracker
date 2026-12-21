import type { Quote, SymbolSearchResult } from '@/shared';
import { useQuery } from '@tanstack/react-query';
import { useEffect, useState } from 'react';
import { api } from '../../api/client.ts';
import { price, shortDate } from '../../lib/format.ts';
import { SymbolPicker } from '../items/SymbolPicker.tsx';

export function QuoteSymbolField({ inputId, label = 'Cotización automática (opcional)', autoFocus, value, onChange, onPick, onQuote, errorId,
  help = 'Busca por nombre, ISIN o ticker y elige la bolsa. En fondos, comprueba el ISIN, la clase y la divisa. Puedes dejarlo vacío para guardar sin cotización.' }: {
  inputId: string;
  help?: string;
  label?: string;
  autoFocus?: boolean;
  value: string;
  onChange: (symbol: string) => void;
  onPick?: (result: SymbolSearchResult) => void;
  onQuote?: (quote: Quote | null) => void;
  /** Id del mensaje de error que describe el campo (lo pone quien lo usa al lado): lo marca como no válido. */
  errorId?: string;
}) {
  const symbol = value.trim().toUpperCase();
  const [checked, setChecked] = useState(symbol);
  const result = useQuery({
    queryKey: ['portfolio-symbol', checked],
    queryFn: () => api.quotes([checked]),
    enabled: !!checked && checked === symbol,
    staleTime: 60_000,
    retry: false,
  });
  const quote = checked === symbol ? result.data?.find((q) => q.symbol === symbol) : undefined;
  useEffect(() => { onQuote?.(quote?.price != null ? quote : null); }, [quote, onQuote]);
  return <>
    <label htmlFor={inputId}>{label}</label>
    <SymbolPicker inputId={inputId} autoFocus={autoFocus} errorId={errorId} value={value} onChange={onChange} onPick={(r) => {
      onChange(r.symbol);
      setChecked(r.symbol);
      onPick?.(r);
    }} />
    <div className="field__help" role="status">
      {symbol && checked !== symbol && <button type="button" className="link" onClick={() => setChecked(symbol)}>Comprobar cotización</button>}
      {symbol && checked === symbol && <>
        {result.isFetching ? 'Comprobando…' : result.isError ? 'No se han podido consultar los precios. Prueba de nuevo más tarde.' : quote?.price != null
          ? `${quote.name ?? symbol} · ${price(quote.price, quote.currency)}${quote.asOf ? ` · VL ${shortDate(quote.asOf)}` : ''}${quote.source ? ` · ${quote.source}` : ''}${quote.isin ? ` · ${quote.isin}` : ''}${quote.stale ? ' (último precio guardado)' : ''}`
          : result.isSuccess ? 'Las fuentes disponibles no devuelven precio. Revisa el código o busca por nombre.' : ''}
      </>}
    </div>
    {help && <span className="field__help">{help}</span>}
  </>;
}
