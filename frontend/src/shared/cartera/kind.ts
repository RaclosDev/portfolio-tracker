/**
 * Tipo de valor: acción, ETF, fondo u otra cosa (índice, divisa, cripto…). `GROWTH`: acción de un mercado que no es
 * regulado (BME Growth); la fuente no la distingue, así que solo la elige la persona.
 */
export const INSTRUMENT_KINDS = ['EQUITY', 'GROWTH', 'ETF', 'FUND', 'OTHER'] as const;
export type InstrumentKind = (typeof INSTRUMENT_KINDS)[number];

export const INSTRUMENT_KIND_LABELS: Record<InstrumentKind, string> = {
  EQUITY: 'Acción',
  GROWTH: 'BME Growth o similar',
  ETF: 'ETF',
  FUND: 'Fondo de inversión',
  OTHER: 'Otro',
};

/** El tipo dentro de una frase («se ha tomado como acción»). */
export const INSTRUMENT_KIND_NOUNS: Record<InstrumentKind, string> = {
  EQUITY: 'acción',
  GROWTH: 'acción de BME Growth',
  ETF: 'ETF',
  FUND: 'fondo de inversión',
  OTHER: 'otro tipo',
};

/** «Acciones» en los filtros: las de cualquier mercado. */
export const matchesKind = (kind: InstrumentKind, filter: string): boolean => kind === filter || (kind === 'GROWTH' && filter === 'EQUITY');

const ISIN = '[A-Z]{2}[A-Z0-9]{9}[0-9]';
/**
 * Símbolos de cotización que solo usan los fondos: el código de Morningstar (0P…) y el de la ficha de fondos de FT
 * (ISIN y divisa). El ISIN a secas no: un ETF o una acción importados con el ISIN como ticker pasaban por fondo, y la
 * regla de recompra les aplicaba un año en vez de dos meses (auditoría del 20-dic, C2).
 */
const FUND_SYMBOL = new RegExp(`^(?:0P[0-9A-Z]{8}(?:[.][A-Z]{1,3})?|FT:${ISIN}:[A-Z]{3})$`);

/** Tipo según el mercado (quoteType de la cotización). */
export function kindOfQuoteType(quoteType: string | null | undefined): InstrumentKind | null {
  switch (quoteType?.toUpperCase()) {
    case 'EQUITY': return 'EQUITY';
    case 'ETF': return 'ETF';
    case 'MUTUALFUND': case 'FUND': return 'FUND';
    case undefined: case '': return null;
    default: return 'OTHER';
  }
}

type KindInstrument = { symbol?: string | null; ticker: string; name?: string | null; kind?: InstrumentKind | null };

/** De dónde sale el tipo: el guardado en el valor, la cotización de hoy o, sin ninguno, una deducción. */
export type KindSource = 'stored' | 'quote' | 'guess';

/**
 * Tipo de un valor de la cartera y de dónde sale. Manda el guardado en el valor (lo rellena la cotización la primera
 * vez y lo puede corregir el usuario); si no hay, la cotización; lo ya vendido sin tipo guardado no tiene ninguna de
 * las dos, y entonces se deduce del nombre y del símbolo (los códigos de fondos de Morningstar y FT). Lo que no parece
 * un fondo ni un ETF es una acción: una deducción, que la Renta avisa para que se confirme.
 */
export function instrumentKindInfo(instrument: KindInstrument, quoteType?: string | null): { kind: InstrumentKind; source: KindSource } {
  if (instrument.kind) return { kind: instrument.kind, source: 'stored' };
  const known = kindOfQuoteType(quoteType);
  if (known) return { kind: known, source: 'quote' };
  const symbol = (instrument.symbol ?? instrument.ticker).trim().toUpperCase();
  const name = instrument.name ?? '';
  const guess = (kind: InstrumentKind) => ({ kind, source: 'guess' as const });
  if (/\b(ETF|ETC|ETN)\b/i.test(name)) return guess('ETF');
  if (FUND_SYMBOL.test(symbol)) return guess('FUND');
  if (/\b(FI|FIL|SICAV|PP|Fund|Fonds|Fondo)\b/.test(name)) return guess('FUND');
  if (/\bUCITS\b/i.test(name)) return guess('ETF');
  return guess('EQUITY');
}

/** ¿Es un fondo, por tener un traspaso? Solo los fondos se traspasan: sí, si no consta que sea otra cosa (como en `Ledger.java`). */
export const fundByTransfer = ({ kind, source }: { kind?: InstrumentKind | null; source?: KindSource }, name?: string | null): boolean =>
  (!kind || source === 'guess') && !/\b(ETF|ETC|ETN)\b/i.test(name ?? '');

/** Tipo de un valor de la cartera (ver `instrumentKindInfo`). */
export function instrumentKind(instrument: KindInstrument, quoteType?: string | null): InstrumentKind {
  return instrumentKindInfo(instrument, quoteType).kind;
}
