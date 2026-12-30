/**
 * Servidor de demostración: vive en el navegador y responde a las mismas rutas que la API real.
 * Las cotizaciones y su histórico son reales (los de una lista fija que el servidor da sin sesión); las listas, la
 * cartera y las operaciones son ficticias, y los cambios se pierden al recargar. Sin conexión, todo es ficticio. Los cálculos usan el mismo código
 * compartido que el servidor (`@watchlist/shared`), así que las pantallas se comportan igual.
 */
import { price } from '../lib/format.ts';
import { otherHalf } from '../features/cartera/transferPair.ts';
import { LOCALE } from '../lib/locale.ts';
import { EMBED_THEME } from './embed.ts';
import {
  bulkBrokerSchema,
  carteraImportSchema,
  computeLedger,
  datedIssue,
  putBackOrder,
  computeMetrics,
  computePortfolioHistory,
  withKinds,
  DEFAULT_SETTINGS,
  importRequestSchema,
  instrumentInputSchema,
  instrumentPatchSchema,
  itemInputSchema,
  itemPatchSchema,
  listInputSchema,
  seenOperations,
  operationInputSchema,
  portfolioHistoryQuerySchema,
  settingsSchema,
  shiftDate,
  type AlertRecord,
  type AnalystTargets,
  type Instrument,
  type Item,
  type Operation,
  type OperationInput,
  type Quote,
  type Settings,
  type SymbolSearchResult,
  type VisitedSymbol,
  VISITED_LIST_ID,
  VISITED_LIST_NAME,
} from '@/shared';
import { fold } from '../lib/fold.ts';

class DemoError extends Error {
  constructor(public status: number, message: string) {
    super(message);
  }
}

// Un solo formateador: crearlo cuesta mucho más que usarlo, y la Cartera pide la fecha unas 16.000 veces al cargar (con
// uno nuevo cada vez, un móvil de gama media se quedaba parado 9 s).
const DAY = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Europe/Madrid' });
const today = () => DAY.format(new Date());
const daysAgo = (days: number) => shiftDate(today(), -days);
const round = (value: number, decimals = 2) => +value.toFixed(decimals);
/** Los que no reparten dividendo. */
const NO_DIVIDEND = new Set(['NVDA', 'GOOGL', 'VWCE.DE', 'SXR8.DE', 'META']);
/** Precio al tick de su mercado, como llega de verdad: 2 decimales desde 10, 3 desde 1 y 4 por debajo. */
const tick = (value: number) => round(value, value < 1 ? 4 : value < 10 ? 3 : 2);

type Kind = 'EQUITY' | 'ETF';
interface Security {
  symbol: string; name: string; price: number; changePct: number; currency: 'EUR' | 'USD';
  kind: Kind; exchange: string; sector: string; isin: string;
}
const security = (symbol: string, name: string, price: number, changePct: number, sector: string, isin: string, kind: Kind = 'EQUITY'): Security => ({
  symbol, name, price, changePct, sector, isin, kind,
  currency: symbol.includes('.') ? 'EUR' : 'USD',
  exchange: symbol.endsWith('.MC') ? 'BME' : symbol.endsWith('.DE') ? 'XETRA' : ['JPM', 'KO', 'V', 'LLY', 'BRK-B'].includes(symbol) ? 'NYSE' : 'NASDAQ',
});

// Empresas reales; sus precios de aquí solo se usan si no llegan los reales.
const SPAIN = [
  security('IBE.MC', 'Iberdrola', 16.42, 0.012, 'Energía', 'ES0144580Y14'),
  security('SAN.MC', 'Banco Santander', 8.31, 0.008, 'Finanzas', 'ES0113900J37'),
  security('ITX.MC', 'Inditex', 49.6, 0.015, 'Consumo', 'ES0148396007'),
  security('BBVA.MC', 'BBVA', 15.2, 0.009, 'Finanzas', 'ES0113211835'),
  security('REP.MC', 'Repsol', 14.9, 0.003, 'Energía', 'ES0173516115'),
  security('TEF.MC', 'Telefónica', 4.12, -0.006, 'Telecomunicaciones', 'ES0178430E18'),
  security('AENA.MC', 'Aena', 23.4, 0.004, 'Industria', 'ES0105046017'),
  security('CABK.MC', 'CaixaBank', 8.9, -0.011, 'Finanzas', 'ES0140609019'),
  security('FER.MC', 'Ferrovial', 52.1, 0.006, 'Industria', 'NL0015001FS8'),
  security('AMS.MC', 'Amadeus IT Group', 66.3, -0.004, 'Tecnología', 'ES0109067019'),
];
const USA = [
  security('AAPL', 'Apple', 228.4, 0.006, 'Tecnología', 'US0378331005'),
  security('MSFT', 'Microsoft', 431.2, -0.007, 'Tecnología', 'US5949181045'),
  security('NVDA', 'NVIDIA', 142.6, 0.021, 'Tecnología', 'US67066G1040'),
  security('GOOGL', 'Alphabet', 176.9, 0.011, 'Comunicación', 'US02079K3059'),
  security('AMZN', 'Amazon', 205.3, -0.003, 'Consumo', 'US0231351067'),
  security('META', 'Meta Platforms', 588.1, 0.014, 'Comunicación', 'US30303M1027'),
  security('BRK-B', 'Berkshire Hathaway', 468.5, 0.002, 'Finanzas', 'US0846707026'),
  security('JPM', 'JPMorgan Chase', 242.7, 0.005, 'Finanzas', 'US46625H1005'),
  security('LLY', 'Eli Lilly', 812.4, -0.018, 'Salud', 'US5324571083'),
  security('AVGO', 'Broadcom', 181.3, 0.017, 'Tecnología', 'US11135F1012'),
  security('V', 'Visa', 309.8, 0.001, 'Finanzas', 'US92826C8394'),
  security('KO', 'Coca-Cola', 63.2, -0.002, 'Consumo', 'US1912161007'),
];
const FUNDS = [
  security('VWCE.DE', 'Vanguard FTSE All-World', 128.4, 0.004, 'ETF global', 'IE00BK5BQT80', 'ETF'),
  security('SXR8.DE', 'iShares Core S&P 500', 562.7, 0.005, 'ETF EE. UU.', 'IE00B5BMR087', 'ETF'),
  // Los índices de «Comparar» del gráfico (MSCI World e IBEX 35 con dividendos).
  security('EUNL.DE', 'iShares Core MSCI World', 108.2, 0.004, 'ETF global', 'IE00B4L5Y983', 'ETF'),
  security('LYXIB.MC', 'Amundi IBEX 35', 14.6, 0.005, 'ETF España', 'FR0010251744', 'ETF'),
];
const CATALOG = new Map([...SPAIN, ...USA, ...FUNDS].map((s) => [s.symbol, s]));
/** Par del cambio euro-dólar en la copia del servidor: el mismo con el que se valoran las carteras reales. */
const FX_PAIR = 'EURUSD=X';
/** Dólares por euro: el real si llega con las cotizaciones; si no, uno aproximado. */
const FX: Record<string, number> = { EUR: 1, USD: 1.09 };

/**
 * Cotizaciones y cierres diarios reales de los valores del catálogo (GET /api/public/market/demo/quotes y
 * /demo/closes). Los cierres llegan compactos (primera fecha, días entre cierres y cierres; ver `DemoPayload.Closes`):
 * la lista, la cartera y su histórico solo usan el cierre. Las velas enteras las pide el gráfico al abrirse, una por
 * valor (`realDaily`): antes la demo bajaba las de los 24 valores de golpe (2,4 MB) aunque no se abriera ninguno.
 */
interface RealCandle { t: string; o: number; h: number; l: number; c: number; v?: number | null }
interface RealClose { t: string; c: number }
interface CompactCloses { t0: string; d: number[]; c: number[] }
interface Snapshot { quotes?: Record<string, Quote>; candles?: Record<string, RealCandle[]>; closes?: Record<string, CompactCloses> }
const realQuotes = new Map<string, Quote>();
const realCandles = new Map<string, RealClose[]>();
async function loadSnapshot(url: string, ms: number): Promise<Snapshot | undefined> {
  try {
    const res = await fetch(url, { signal: AbortSignal.timeout(ms) });
    return res.ok ? await res.json() as Snapshot : undefined;
  } catch {
    // Sin conexión con el servidor: la demo sigue con sus precios.
    return undefined;
  }
}
function applyQuotes(quotes: Snapshot['quotes']) {
  const fx = quotes?.[FX_PAIR]?.price;
  if (typeof fx === 'number' && fx > 0) FX.USD = fx;
  for (const [symbol, quote] of Object.entries(quotes ?? {})) {
    const s = CATALOG.get(symbol);
    if (!s || typeof quote?.price !== 'number') continue;
    s.price = quote.price;
    if (typeof quote.changePct === 'number') s.changePct = quote.changePct;
    realQuotes.set(symbol, quote);
  }
}
/** Cierres de `/demo/closes` como lista de fechas y cierres. */
export function expandCloses(compact: CompactCloses | undefined): RealClose[] {
  if (!compact || !Array.isArray(compact.d) || !Array.isArray(compact.c) || compact.d.length !== compact.c.length) return [];
  const out: RealClose[] = [];
  let day = Date.parse(`${compact.t0}T00:00:00Z`);
  if (Number.isNaN(day)) return [];
  compact.d.forEach((gap, i) => {
    day += gap * 86_400_000;
    out.push({ t: new Date(day).toISOString().slice(0, 10), c: compact.c[i]! });
  });
  return out;
}
function applyCandles(snap: Snapshot | undefined) {
  // La respuesta antigua (`/demo`, velas enteras) sigue valiendo si la de los cierres no llega.
  const lists: [string, RealClose[]][] = snap?.closes
    ? Object.entries(snap.closes).map(([symbol, compact]) => [symbol, expandCloses(compact)])
    : Object.entries(snap?.candles ?? {}).map(([symbol, list]) => [symbol, list ?? []]);
  for (const [symbol, list] of lists) {
    const daily = list.filter((c) => /^\d{4}-\d{2}-\d{2}$/.test(c.t) && c.c > 0).map(({ t, c }) => ({ t, c }));
    if ((CATALOG.has(symbol) || symbol === FX_PAIR) && daily.length > 20) realCandles.set(symbol, daily);
  }
}
/** Cierre real del último día de mercado no posterior a `date`. */
function realCloseOn(symbol: string, date: string): number | undefined {
  const list = realCandles.get(symbol);
  if (!list) return undefined;
  let lo = 0, hi = list.length - 1, found = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (list[mid]!.t <= date) { found = mid; lo = mid + 1; } else hi = mid - 1;
  }
  return list[Math.max(found, 0)]!.c;
}

const hash = (text: string) => [...text].reduce((h, c) => (h * 31 + c.charCodeAt(0)) % 9973, 7);
/** Precio ficticio de un valor hace `days` días: una tendencia con algo de oscilación, estable entre llamadas. */
function priceAt(symbol: string, days: number): number {
  const s = CATALOG.get(symbol);
  if (!s) return 0;
  if (realCandles.has(symbol)) {
    if (days <= 0) return s.price;
    const whole = Math.floor(days);
    const a = whole === 0 ? s.price : realCloseOn(symbol, daysAgo(whole))!;
    const b = realCloseOn(symbol, daysAgo(whole + 1))!;
    return a + (b - a) * (days - whole);
  }
  const h = hash(symbol);
  const growth = 0.04 + (h % 30) / 100;
  const wave = (d: number) => 1 + 0.035 * Math.sin(d / 11 + h) + 0.018 * Math.sin(d / 3.7 + 2 * h);
  return s.price * Math.exp((-growth * days) / 365) * (wave(days) / wave(0));
}
/** Dólares por euro hace `days` días: el cierre real del par si han llegado sus velas; si no, una oscilación alrededor del actual. */
const fxAt = (days: number) => (days > 0 && realCandles.has(FX_PAIR)
  ? realCloseOn(FX_PAIR, daysAgo(days))!
  : FX.USD! + 0.035 * Math.sin(days / 50));
const dayDiff = (from: string, to: string) => Math.round((Date.parse(to) - Date.parse(from)) / 86_400_000);

function quoteOf(symbol: string): Quote | undefined {
  const s = CATALOG.get(symbol);
  if (!s) return undefined;
  const real = realQuotes.get(symbol);
  if (real) return { ...real, symbol, name: s.name, isin: s.isin, stale: false };
  const year = Array.from({ length: 52 }, (_, week) => priceAt(symbol, week * 7));
  return {
    symbol, name: s.name, currency: s.currency, price: s.price, changePct: s.changePct,
    previousClose: round(s.price / (1 + s.changePct), 4), low52: round(Math.min(...year) * 0.97), high52: round(Math.max(...year) * 1.03),
    quoteType: s.kind, exchange: s.exchange, marketState: 'REGULAR', fetchedAt: new Date().toISOString(),
    source: 'Demo', isin: s.isin, stale: false,
  };
}
function targetsOf(symbol: string): AnalystTargets | null {
  const s = CATALOG.get(symbol);
  if (!s || s.kind === 'ETF') return null;
  const h = hash(symbol);
  return {
    mean: round(s.price * (1.06 + (h % 14) / 100)), median: round(s.price * (1.05 + (h % 12) / 100)),
    high: round(s.price * 1.31), low: round(s.price * 0.88), analysts: 12 + (h % 20),
    recommendation: h % 3 === 0 ? 'hold' : 'buy', recommendationMean: round(1.6 + (h % 12) / 10, 1),
    nextEarnings: shiftDate(today(), 9 + (h % 60)), exDividend: shiftDate(today(), 14 + (h % 80)),
    dividendYield: ['NVDA', 'AMZN', 'META', 'GOOGL', 'BRK-B'].includes(symbol) ? null : round(0.012 + (h % 35) / 1000, 4),
    trailingPE: round(11 + (h % 240) / 10, 1), marketCap: Math.round(s.price * (4 + (h % 90)) * 1e8),
    fetchedAt: new Date().toISOString(),
  };
}

/**
 * Historial de avisos de ejemplo, con los textos del servidor: los valores de «Mi vigilancia» que ya están en
 * zona de compra o muy cerca, y la orden abierta. Así el historial no sale vacío en la demo.
 */
function demoAlerts(): AlertRecord[] {
  const out: AlertRecord[] = [];
  const at = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();
  for (const item of items.filter((i) => i.listId === 4)) {
    const q = quoteOf(item.symbol);
    const level = item.buyPrices[0];
    if (!q || q.price == null || level == null) continue;
    const name = q.name ?? item.symbol;
    const base = { itemId: item.id, symbol: item.symbol, host: 'Demo', at: at(25 + out.length * 340) };
    if (item.orderActive && item.orderPrice != null && item.orderUntil) {
      const days = dayDiff(today(), item.orderUntil);
      out.push({ ...base, kind: 'orderExpiring', title: `${name}: la orden de compra caduca en ${days} días`, body: 'Renuévala en el banco si quieres mantenerla.' });
    } else if (q.price <= level) {
      out.push({ ...base, kind: 'reached', title: `${name}: en zona de compra`, body: `Cotiza a ${price(q.price, q.currency)}, por debajo de tu compra 1 (${price(level, q.currency)}).` });
    } else if (q.price / level - 1 <= 0.02) {
      const gap = (1 - level / q.price).toLocaleString(LOCALE, { style: 'percent', maximumFractionDigits: 1 });
      out.push({ ...base, kind: 'near', title: `${name}: muy cerca de tu compra 1`, body: `Cotiza a ${price(q.price, q.currency)}; le falta caer un ${gap} hasta ${price(level, q.currency)}.` });
    }
    const sell = item.sellPrices[0];
    if (sell != null && q.price >= sell) {
      out.push({ ...base, at: at(60 + out.length * 340), kind: 'sellReached', title: `${name}: en zona de venta`, body: `Cotiza a ${price(q.price, q.currency)}, por encima de tu venta 1 (${price(sell, q.currency)}).` });
    }
  }
  return out;
}

// Estado en memoria -------------------------------------------------------------------------------
const stamp = () => new Date().toISOString();
/** Preferencias de uso (ver `lib/accountPrefs.ts`): en la demo, solo en memoria. */
let prefs: Record<string, unknown> = {
  'cartera.efectivo': {
    ING: { eur: 1850, date: today(), lastOpId: 0 }, MyInvestor: { eur: 620.4, date: today(), lastOpId: 0 },
  },
  'cartera.objetivos': [
    { ticker: 'SXR8.DE', name: 'S&P 500', weight: 0.3 }, { ticker: 'VWCE.DE', name: 'FTSE All-World', weight: 0.2 },
    { ticker: 'SAN.MC', name: 'Banco Santander', weight: 0.1 }, { ticker: 'IBE.MC', name: 'Iberdrola', weight: 0.1 },
  ],
};
/** Como el servidor: dentro de un bloque (avisos, colores, nombres…) solo cambian las claves que llegan. */
const mergeSettings = (patch: Partial<Settings>) => settingsSchema.parse(Object.fromEntries(Object.entries({ ...settings, ...patch })
  .map(([k, v]) => [k, v && typeof v === 'object' && !Array.isArray(v) ? { ...settings[k as 'colors'], ...v } : v])));
let settings: Settings = { ...DEFAULT_SETTINGS, ...(EMBED_THEME ? { theme: EMBED_THEME } : {}) };
// «Mi vigilancia» va primera y mezcla bolsa española y estadounidense: es la que abre la portada.
let lists = [{ id: 4, name: 'Mi vigilancia' }, { id: 1, name: 'Bolsa española' }, { id: 2, name: 'S&P 500' }, { id: 3, name: 'ETF' }];
let items: Item[] = [];
/** Lo abierto desde el buscador (lista «Visitados»), el último primero. */
let visited: VisitedSymbol[] = [];
let instruments: Instrument[] = [];
let operations: Operation[] = [];
let nextId = 1;
const id = () => nextId++;

// Cada valor queda a una distancia distinta de su primer nivel para que se vean todos los estados.
const LEVELS = [1.002, 0.985, 0.962, 0.93, 0.975, 0.88, 1.01, 0.95, 0.79, 0.99, 0.91, 0.968];
function seedItem(listId: number, s: Security, index: number) {
  const first = round(s.price * LEVELS[index % LEVELS.length]!);
  const order = index === 4;
  items.push({
    id: id(), createdAt: stamp(), updatedAt: stamp(),
    ...itemInputSchema.parse({
      listId, symbol: s.symbol, name: s.name, buyPrices: index === 7 ? [] : [first, round(first * 0.94)],
      brokerTarget: round(s.price * 1.18), brokerName: index % 2 ? 'MyInvestor' : 'ING', investAmount: 1500,
      orderActive: order, orderPrice: order ? first : null, orderUntil: order ? shiftDate(today(), 21) : null,
      // Uno de cada tres con precios de venta, uno solo de venta (como algo que ya se tiene), uno con orden de venta y otro, lejos de su compra, ya en zona de venta.
      sellPrices: index % 3 === 0 || index === 7 || index === 8 ? [round(s.price * (index === 8 ? 0.995 : 1.06)), round(s.price * 1.15)] : [],
      sellOrderActive: index === 3, sellOrderPrice: index === 3 ? round(s.price * 1.06) : null,
      sellOrderUntil: index === 3 ? shiftDate(today(), 30) : null,
      notes: index === 1 ? 'Esperar a los resultados del trimestre antes de ampliar.' : index === 6 ? 'Segunda compra solo si pierde el soporte.' : null,
    }),
  });
}
/** Listas de ejemplo, con los precios reales si han llegado. */
function seedLists() {
  SPAIN.forEach((s, i) => seedItem(1, s, i));
  USA.forEach((s, i) => seedItem(2, s, i + 3));
  FUNDS.forEach((s, i) => seedItem(3, s, i + 7));
  SPAIN.slice(0, 5).flatMap((s, i) => [s, USA[i]!]).forEach((s, i) => seedItem(4, s, i));
  // Unos cuantos valores ya buscados, para que «Visitados» no salga vacía.
  visited = [USA[2]!, USA[1]!, SPAIN[2]!].map((s, i) => ({
    symbol: s.symbol, name: s.name, exchange: s.exchange, type: s.kind, isin: s.isin,
    visitedAt: new Date(Date.now() - (i + 1) * 3_600_000).toISOString(),
  }));
}
/** Lo que sigue en la cartera de ejemplo: valor y acciones. */
const HELD: [string, number][] = [
  ['IBE.MC', 320], ['SAN.MC', 900], ['ITX.MC', 85], ['REP.MC', 260], ['AAPL', 22], ['MSFT', 14],
  ['NVDA', 40], ['GOOGL', 30], ['JPM', 18], ['KO', 70], ['VWCE.DE', 62], ['SXR8.DE', 12],
];
/**
 * Cartera de ejemplo: compras, ventas y dividendos a los cierres reales de cada día si han llegado las velas. Además
 * de lo que sigue en cartera hay dos valores ya vendidos del todo (dos compras y una venta de todo, por FIFO), para
 * que «Cerradas», las ganancias de ejercicios anteriores y la renta tengan datos.
 */
function seedPortfolio() {
  const BROKERS = ['ING', 'MyInvestor', 'Interactive Brokers'];
  /** Vendidas del todo: compras [hace días, acciones], día de la venta y bróker. */
  const CLOSED: { ticker: string; buys: [days: number, shares: number][]; sold: number; broker: string }[] = [
    { ticker: 'TEF.MC', buys: [[780, 600], [610, 400]], sold: 420, broker: 'ING' },
    { ticker: 'META', buys: [[850, 12], [700, 8]], sold: 75, broker: 'Interactive Brokers' },
  ];
  /** Notas de algunas operaciones (`valor:compra1|compra2|venta`), como las que escribiría cualquiera. */
  const NOTES: Record<string, string> = {
    'IBE.MC:compra1': 'Primera compra: base de la cartera por dividendo.',
    'SAN.MC:compra2': 'Amplío tras la caída por los resultados.',
    'ITX.MC:venta': 'Venta parcial: la posición pesaba demasiado.',
    'AAPL:compra1': 'Orden limitada ejecutada en el soporte.',
    'MSFT:compra2': 'Aportación trimestral.',
    'NVDA:venta': 'Recojo beneficios de una cuarta parte.',
    'KO:compra1': 'Para la parte de dividendos en dólares.',
    'VWCE.DE:venta': 'Rebalanceo anual: bajo peso del indexado.',
    'SXR8.DE:compra2': 'Aportación periódica al indexado.',
    'TEF.MC:compra1': 'Entrada por la rentabilidad por dividendo.',
    'TEF.MC:venta': 'Cierro la posición: mucha deuda y poco crecimiento.',
    'META:compra2': 'Amplío con el recorte del mercado.',
    'META:venta': 'Venta total para pasar a indexado.',
  };
  const INSTRUMENT_NOTES: Record<string, string> = {
    'IBE.MC': 'Largo plazo: reinvertir los dividendos.',
    'VWCE.DE': 'Núcleo indexado: aportación todos los meses.',
  };
  function seedOperation(input: OperationInput) {
    operations.push({ id: id(), createdAt: stamp(), updatedAt: stamp(), ...operationInputSchema.parse(input) });
  }
  function seedInstrument(ticker: string) {
    const s = CATALOG.get(ticker)!;
    instruments.push(instrumentInputSchema.parse({
      ticker, symbol: ticker, name: s.name, sector: s.sector, currency: s.currency, isin: s.isin, notes: INSTRUMENT_NOTES[ticker] ?? null,
    }));
    return s;
  }
  function trader(s: Security, broker: string) {
    return (type: 'buy' | 'sell', days: number, quantity: number, note: string) => {
      const fxRate = s.currency === 'USD' ? round(fxAt(days), 4) : 1;
      const price = round(priceAt(s.symbol, days));
      const gross = (quantity * price) / fxRate;
      seedOperation({
        ticker: s.symbol, date: daysAgo(days), type, shares: quantity, price, fxRate, fees: 2,
        amountEur: round(type === 'buy' ? gross + 2 : gross - 2), broker, notes: NOTES[`${s.symbol}:${note}`] ?? null,
      });
    };
  }
  function dividends(s: Security, shares: number, broker: string, days: number[]) {
    if (NO_DIVIDEND.has(s.symbol)) return;
    for (const day of days) {
      const gross = round(shares * s.price * 0.008 / FX[s.currency]!);
      seedOperation({
        ticker: s.symbol, date: daysAgo(day), type: 'dividend', amountEur: gross, broker,
        withholdingEs: round(gross * (s.currency === 'USD' ? 0.04 : 0.19)), withholdingForeign: s.currency === 'USD' ? round(gross * 0.15) : null,
      });
    }
  }
  HELD.forEach(([ticker, shares], index) => {
    const s = seedInstrument(ticker);
    const broker = BROKERS[index % BROKERS.length]!;
    const trade = trader(s, broker);
    const first = Math.round(shares * 0.6);
    trade('buy', 520 - index * 17, first, 'compra1');
    trade('buy', 210 - index * 9, shares - first, 'compra2');
    if (index % 4 === 2) trade('sell', 48 + index, Math.round(shares * 0.25), 'venta');
    // El último de Coca-Cola queda sin apuntar: es el que sale en «Por apuntar».
    dividends(s, shares, broker, [300 - index * 6, 118 - index * 4, ...(ticker === 'KO' ? [] : [27 + index])]);
  });
  for (const { ticker, buys, sold, broker } of CLOSED) {
    const s = seedInstrument(ticker);
    const trade = trader(s, broker);
    buys.forEach(([days, shares], n) => trade('buy', days, shares, `compra${n + 1}`));
    const total = buys.reduce((sum, [, shares]) => sum + shares, 0);
    // Un dividendo mientras se tenían todas, antes de vender.
    dividends(s, total, broker, [Math.round((buys.at(-1)![0] + sold) / 2)]);
    trade('sell', sold, total, 'venta');
  }
}
/**
 * Lo primero que se ve (las listas) solo espera a las cotizaciones, que pesan poco (el servidor las precarga
 * con la página, cabecera Link). Los cierres de cinco años, que necesitan la cartera y su histórico, se piden
 * después: en un móvil, pedidos a la vez, se comían el ancho de banda de las cotizaciones. Si estas fallan, salen
 * de la respuesta de los cierres (y si esa tampoco llega, de la completa de antes).
 */
const quotes = loadSnapshot('/api/public/market/demo/quotes', 4000);
const full = quotes.then(async () =>
  (await loadSnapshot('/api/public/market/demo/closes', 15000)) ?? loadSnapshot('/api/public/market/demo', 15000));
const ready = quotes
  .then(async (snap) => applyQuotes((snap ?? (await full))?.quotes))
  .then(seedLists);
const withHistory = Promise.all([full, ready]).then(([snap]) => {
  applyCandles(snap);
  seedPortfolio();
});
const NEEDS_HISTORY = /^\/api\/(portfolio|operations|instruments|market\/(history|candles|sparklines))(\/|$)/;

// Vistas ------------------------------------------------------------------------------------------
const listView = (list: { id: number; name: string }) => ({ ...list, itemCount: items.filter((i) => i.listId === list.id).length });
function watchlistView(listId: number) {
  const list = lists.find((l) => l.id === listId);
  if (!list) throw new DemoError(404, 'Lista no encontrada');
  const rows = items.filter((i) => i.listId === listId).map((item) => {
    const quote = quoteOf(item.symbol) ?? null;
    const targets = targetsOf(item.symbol);
    return {
      item: { ...item, name: item.name ?? quote?.name ?? null }, quote, targets,
      metrics: computeMetrics({ item, quote, targets, fxRate: quote?.currency ? FX[quote.currency] ?? null : null, settings, today: today() }),
    };
  });
  return { list: listView(list), settings, rows, fx: FX, generatedAt: stamp() };
}
/** «Visitados» como una lista más: filas sin niveles de compra, como las monta el servidor. */
function visitedView() {
  const rows = visited.map((v, i) => {
    const quote = quoteOf(v.symbol) ?? null;
    const targets = targetsOf(v.symbol);
    const item: Item = {
      ...itemInputSchema.parse({ listId: lists[0]!.id, symbol: v.symbol, name: v.name || null, isin: v.isin ?? null, buyPrices: [] }),
      listId: VISITED_LIST_ID, id: -(i + 1), createdAt: v.visitedAt, updatedAt: v.visitedAt,
    };
    return {
      item: { ...item, name: item.name ?? quote?.name ?? null }, quote, targets,
      metrics: computeMetrics({ item, quote, targets, fxRate: quote?.currency ? FX[quote.currency] ?? null : null, settings, today: today() }),
    };
  });
  return { list: { id: VISITED_LIST_ID, name: VISITED_LIST_NAME, itemCount: rows.length }, settings, rows, fx: FX, generatedAt: stamp() };
}
function portfolioView() {
  const quotes: Record<string, Quote> = {};
  for (const i of instruments) {
    const quote = i.symbol ? quoteOf(i.symbol) : undefined;
    if (quote && i.symbol) quotes[i.symbol] = quote;
  }
  return { instruments, operations, quotes, fx: FX, generatedAt: stamp() };
}
/** Mayores posiciones de los ETF de la cartera, con pesos aproximados: alimentan la pestaña «Exposición». */
const FUND_WEIGHTS: Record<string, [symbol: string, weight: number][]> = {
  'SXR8.DE': [['NVDA', 0.071], ['AAPL', 0.066], ['MSFT', 0.062], ['AMZN', 0.039], ['META', 0.028], ['AVGO', 0.025], ['GOOGL', 0.021], ['BRK-B', 0.017], ['JPM', 0.015], ['LLY', 0.013]],
  'VWCE.DE': [['NVDA', 0.044], ['AAPL', 0.041], ['MSFT', 0.038], ['AMZN', 0.024], ['META', 0.017], ['AVGO', 0.015], ['GOOGL', 0.013], ['JPM', 0.009], ['LLY', 0.008], ['BRK-B', 0.008]],
};
function portfolioComposition() {
  return Object.fromEntries(Object.entries(FUND_WEIGHTS).map(([fund, weights]) => [fund, {
    holdings: weights.map(([symbol, weight]) => {
      const company = CATALOG.get(symbol)!;
      return { name: company.name, isin: company.isin, ticker: symbol, weight };
    }),
    asOf: null, source: 'Datos de demostración', fetchedAt: stamp(),
  }]));
}
/** Los cuatro últimos trimestres de lo que reparte dividendo, y para algunos la próxima fecha ya anunciada. */
function portfolioDividends() {
  const held = instruments.filter((i) => i.symbol && CATALOG.has(i.symbol));
  return Object.fromEntries(held.map((i, n) => {
    const amount = round(CATALOG.get(i.symbol!)!.price * 0.008, 4);
    // La fecha ex, unos días antes de cada cobro del registro: si no, saldrían todos como pendientes de apuntar.
    const index = HELD.findIndex(([ticker]) => ticker === i.symbol);
    const paid = index < 0 ? [20 + ((n * 17) % 60)] : [310 - index * 6, 219 - index * 5, 128 - index * 4, 37 + index];
    const first = paid.at(-1)!;
    return [i.ticker, {
      dividends: NO_DIVIDEND.has(i.symbol!) ? [] : (index < 0 ? [3, 2, 1, 0].map((q) => first + q * 91) : paid).map((day) => ({ date: daysAgo(day), amount })),
      exDividend: n % 3 === 0 && !NO_DIVIDEND.has(i.symbol!) ? daysAgo(first - 91) : null, stale: false,
    }];
  }));
}
function portfolioHistory(query: unknown) {
  const { from, to, tickers } = portfolioHistoryQuerySchema.parse(query);
  const shown = tickers ? operations.filter((o) => tickers.includes(o.ticker)) : operations;
  if (to > today()) throw new DemoError(400, 'El histórico no admite fechas futuras');
  const dates: string[] = [];
  for (let date = shiftDate(from, -7); date <= to; date = shiftDate(date, 1)) dates.push(date);
  const prices = Object.fromEntries(instruments.filter((i) => i.symbol && CATALOG.has(i.symbol)).map((i) => [i.symbol!, {
    currency: i.currency, points: dates.map((t) => ({ t, c: priceAt(i.symbol!, dayDiff(t, today())) })),
  }]));
  const fx = { USD: dates.map((t) => ({ t, c: fxAt(dayDiff(t, today())) })) };
  return { from, to, points: computePortfolioHistory({ from, to, operations: shown, instruments, prices, fx }), stale: false, missing: [] };
}
const RANGE_DAYS = { '1m': 30, '3m': 91, '6m': 182, '1y': 365, '5y': 1825 } as const;
function history(symbol: string, range: string) {
  if (!CATALOG.has(symbol)) throw new DemoError(404, `Símbolo ${symbol} no encontrado`);
  const days = RANGE_DAYS[range as keyof typeof RANGE_DAYS] ?? 365;
  const step = days > 400 ? 7 : 1;
  const points = [];
  for (let d = days; d >= 0; d -= step) points.push({ t: daysAgo(d), c: round(priceAt(symbol, d), 4) });
  return { points, stale: false };
}
/**
 * Velas de reserva, si el servidor no da las reales del valor: los cierres reales con aperturas y mechas
 * aproximadas (la apertura, el cierre anterior) o, sin cierres, cinco años inventados pero coherentes (sesiones de
 * lunes a viernes). Así el gráfico nunca se abre vacío.
 */
function candles(symbol: string) {
  if (!CATALOG.has(symbol)) throw new DemoError(404, `Símbolo ${symbol} no encontrado`);
  const real = realCandles.get(symbol);
  if (real) {
    return {
      candles: real.map(({ t, c }, i) => {
        const o = i ? real[i - 1]!.c : c;
        const wick = Math.abs(c - o) * 0.6 + c * 0.004;
        return { t, o: tick(o), h: tick(Math.max(o, c) + wick * 0.7), l: tick(Math.min(o, c) - wick * 0.6), c };
      }),
      stale: false,
    };
  }
  const out = [];
  for (let d = 1826; d >= 0; d--) {
    const t = daysAgo(d);
    const weekday = new Date(`${t}T12:00:00Z`).getUTCDay();
    if (weekday === 0 || weekday === 6) continue;
    const c = priceAt(symbol, d);
    const o = priceAt(symbol, d + 1);
    const wick = Math.abs(c - o) * 0.6 + c * 0.004;
    // Volumen inventado pero creíble: más alto en los días de mucho movimiento, para que se vea como en TradingView.
    const v = Math.round(8e6 * (1 + (Math.abs(c - o) / c) * 40) * (0.7 + ((d * 7919) % 100) / 160));
    out.push({ t, o: tick(o), h: tick(Math.max(o, c) + wick * 0.7), l: tick(Math.min(o, c) - wick * 0.6), c: tick(c), v });
  }
  return { candles: out, stale: false };
}
/** Velas diarias reales de cada valor, pedidas una vez al abrir su gráfico (GET /api/public/market/demo/candles/…?interval=1d). */
const realDailyCache = new Map<string, Promise<{ candles: RealCandle[]; stale: boolean } | undefined>>();
function realDaily(symbol: string) {
  if (!CATALOG.has(symbol)) return Promise.resolve(undefined);
  let pending = realDailyCache.get(symbol);
  if (!pending) {
    pending = (async () => {
      try {
        const res = await fetch(`/api/public/market/demo/candles/${encodeURIComponent(symbol)}?interval=1d`, { signal: AbortSignal.timeout(8000) });
        const list = res.status === 200 ? await res.json() as RealCandle[] : null;
        return Array.isArray(list) && list.length > 1 ? { candles: list, stale: false } : undefined;
      } catch {
        // Sin conexión: el próximo gráfico lo vuelve a intentar (un 404 o un 204 se quedan: el servidor no las tiene).
        realDailyCache.delete(symbol);
        return undefined;
      }
    })();
    realDailyCache.set(symbol, pending);
  }
  return pending;
}
/** Velas intradía reales del servidor (GET /api/public/market/demo/candles/…); undefined si no las hay. */
async function realIntraday(symbol: string, interval: string) {
  if (!CATALOG.has(symbol)) return undefined;
  try {
    const res = await fetch(`/api/public/market/demo/candles/${encodeURIComponent(symbol)}?interval=${encodeURIComponent(interval)}`,
      { signal: AbortSignal.timeout(6000) });
    if (res.status !== 200) return undefined;
    const list = await res.json() as RealCandle[];
    return Array.isArray(list) && list.length > 1 ? { candles: list, stale: false } : undefined;
  } catch {
    return undefined;
  }
}
/** Velas intradía inventadas, de reserva si el servidor no las da: 300 barras en horario de mercado (8:00 a 16:30 UTC) hasta ahora. */
function intradayCandles(symbol: string, interval: string) {
  if (!CATALOG.has(symbol)) throw new DemoError(404, `Símbolo ${symbol} no encontrado`);
  const minutes = ({ '1m': 1, '5m': 5, '15m': 15, '30m': 30, '1h': 60, '4h': 240 } as Record<string, number>)[interval];
  if (!minutes) throw new DemoError(400, `Intervalo ${interval} no válido`);
  const res = minutes * 60_000;
  const out = [];
  const h = hash(symbol);
  const price = (ms: number) => priceAt(symbol, (Date.now() - ms) / 86_400_000) * (1 + 0.002 * Math.sin(ms / (res * 7) + h));
  for (let ms = Math.floor(Date.now() / res) * res; out.length < 300; ms -= res) {
    const d = new Date(ms);
    const minute = d.getUTCHours() * 60 + d.getUTCMinutes();
    if (d.getUTCDay() === 0 || d.getUTCDay() === 6 || minute < 480 || minute >= 990) continue;
    const o = price(ms);
    const c = price(ms + res);
    const wick = Math.abs(c - o) * 0.5 + c * 0.0006;
    out.push({ t: `${d.toISOString().slice(0, 16)}Z`, o: tick(o), h: tick(Math.max(o, c) + wick), l: tick(Math.min(o, c) - wick), c: tick(c) });
  }
  return { candles: out.reverse(), stale: false };
}
/** En la demo los dibujos del gráfico viven en memoria mientras la pestaña está abierta. */
const demoDrawings = new Map<string, unknown>();
function sparklines(symbols: string[], range: string) {
  const days = range === '1y' ? 365 : 91;
  return Object.fromEntries(symbols.filter((s) => CATALOG.has(s)).map((symbol) => [symbol,
    Array.from({ length: 40 }, (_, i) => round(priceAt(symbol, Math.round(days * (1 - i / 39))), 4))]));
}
const matches = (q: string) => {
  const text = fold(q.trim());
  return [...CATALOG.values()].filter((s) => fold(s.symbol).includes(text) || fold(s.name).includes(text) || s.isin.toLowerCase() === text);
};
const asResult = (s: Security) => ({ symbol: s.symbol, name: s.name, exchange: s.exchange, type: s.kind });

function assertLedger(next: Operation[]) {
  const { issues } = computeLedger(next, withKinds(instruments, Object.fromEntries([...CATALOG].map(([symbol, s]) => [symbol, { quoteType: s.kind }]))));
  if (issues.length) throw new DemoError(400, issues.map(datedIssue).join(' '));
}
function ensureInstrument(ticker: string, patch?: unknown) {
  let current = instruments.find((i) => i.ticker === ticker);
  if (!current) {
    const s = CATALOG.get(ticker);
    current = instrumentInputSchema.parse({ ticker, symbol: s ? ticker : null, name: s?.name, sector: s?.sector, currency: s?.currency, isin: s?.isin });
    instruments = [...instruments, current];
  }
  if (patch) {
    const updated = instrumentInputSchema.parse({ ...current, ...instrumentPatchSchema.parse(patch), ticker });
    instruments = instruments.map((i) => (i.ticker === ticker ? updated : i));
  }
}
function saveOperation(body: { operation?: unknown; instrument?: unknown; before?: number[] }, operationId?: number) {
  const data = operationInputSchema.parse(body.operation ?? body);
  const existing = operationId == null ? undefined : operations.find((o) => o.id === operationId);
  if (operationId != null && !existing) throw new DemoError(404, 'Operación no encontrada');
  const op: Operation = { ...data, id: existing?.id ?? id(), createdAt: existing?.createdAt ?? stamp(), updatedAt: stamp() };
  const order = body.before ? putBackOrder(operations, op, body.before) : new Map<number, number>();
  // El importe de un traspaso completo es el mismo en las dos mitades.
  const half = existing && op.type === existing.type && op.transferRef === existing.transferRef && op.amountEur !== existing.amountEur ? otherHalf(operations, existing) : undefined;
  const next = (existing ? operations.map((o) => (o.id === op.id ? op : o === half ? { ...o, amountEur: op.amountEur, updatedAt: stamp() } : o)) : [...operations, op])
    .map((o) => (order.has(o.id) ? { ...o, dayOrder: order.get(o.id)! } : o));
  assertLedger(next);
  operations = next;
  ensureInstrument(data.ticker, body.instrument);
  return op;
}

const NOT_IN_DEMO = 'No disponible en la demo: crea una cuenta para usarlo con tus datos.';

function handle(method: string, url: URL, body: unknown): unknown {
  const path = decodeURIComponent(url.pathname);
  const query = Object.fromEntries(url.searchParams);
  const route = `${method} ${path}`;
  const numeric = (prefix: string, suffix = '') => {
    const match = new RegExp(`^${prefix}/(\\d+)${suffix}$`).exec(path);
    return match ? Number(match[1]) : null;
  };
  const symbolsOf = (value?: string) => [...new Set((value ?? '').split(',').map((x) => x.trim().toUpperCase()).filter(Boolean))];

  switch (route) {
    case 'GET /api/health': return { ok: true, version: 'demo' };
    case 'GET /api/auth/config': return { googleClientId: null, registrationEnabled: false };
    case 'GET /api/users/me': return { id: 'demo', email: 'demo@portfolio-tracker.example', googleLinked: false, hasPassword: true };
    case 'POST /api/auth/session/refresh': return { accessToken: 'demo' };
    case 'POST /api/auth/session/logout': return undefined;
    case 'GET /api/settings': return settings;
    case 'PATCH /api/settings': return (settings = mergeSettings(body as Partial<Settings>));
    case 'GET /api/prefs': return prefs;
    case 'PATCH /api/prefs': {
      const next = { ...prefs };
      for (const [k, v] of Object.entries((body ?? {}) as Record<string, unknown>)) {
        if (v === null) delete next[k];
        else next[k] = v;
      }
      return (prefs = next);
    }
    case 'GET /api/lists': return lists.map(listView);
    case 'GET /api/visited': return visited;
    case 'GET /api/visited/watchlist': return visitedView();
    case 'POST /api/visited': {
      const hit = body as SymbolSearchResult;
      const symbol = String(hit?.symbol ?? '').trim().toUpperCase();
      if (!symbol) throw new DemoError(400, 'Falta el valor');
      const entry: VisitedSymbol = {
        symbol, name: hit.name ?? '', exchange: hit.exchange ?? null, type: hit.type ?? null,
        isin: hit.isin ?? null, visitedAt: new Date().toISOString(),
      };
      return (visited = [entry, ...visited.filter((v) => v.symbol !== symbol)].slice(0, 30));
    }
    case 'POST /api/lists': {
      const { name } = listInputSchema.parse(body);
      if (lists.some((l) => l.name === name)) throw new DemoError(409, 'Ya existe una lista con ese nombre');
      const list = { id: Math.max(...lists.map((l) => l.id)) + 1, name };
      lists = [...lists, list];
      return listView(list);
    }
    case 'GET /api/items': return items;
    case 'POST /api/items': {
      const data = itemInputSchema.parse(body);
      if (!lists.some((l) => l.id === data.listId)) throw new DemoError(404, 'Lista no encontrada');
      if (items.some((i) => i.listId === data.listId && i.symbol === data.symbol)) throw new DemoError(409, 'Ya existe uno con ese nombre o símbolo');
      const item: Item = { ...data, id: id(), createdAt: stamp(), updatedAt: stamp() };
      items = [...items, item];
      return item;
    }
    case 'GET /api/portfolio': return portfolioView();
    case 'GET /api/portfolio/quotes': {
      const { quotes, fx, generatedAt } = portfolioView();
      return { quotes, fx, generatedAt };
    }
    case 'GET /api/portfolio/history': return portfolioHistory(query);
    case 'GET /api/portfolio/splits': return [];
    case 'GET /api/portfolio/composition': return portfolioComposition();
    case 'GET /api/portfolio/dividends': return portfolioDividends();
    case 'POST /api/operations': return saveOperation(body as { operation?: unknown; instrument?: unknown });
    case 'POST /api/operations/broker': {
      const { ids, broker, needsReview } = bulkBrokerSchema.parse(body);
      operations = operations.map((o) => (ids.includes(o.id) ? { ...o, broker, needsReview, updatedAt: stamp() } : o));
      return { updated: ids.length };
    }
    case 'POST /api/portfolio/import': {
      const data = carteraImportSchema.parse(body);
      const seen = seenOperations(operations);
      const additions = data.operations.filter((op) => {
        if (!data.allowDuplicates && seen.has(op)) return false;
        seen.add(op);
        return true;
      });
      if (!additions.length) return { imported: 0, skipped: data.operations.length, savedTo: null };
      const created: Operation[] = additions.map((op) => ({ ...op, source: 'excel', id: id(), createdAt: stamp(), updatedAt: stamp() }));
      assertLedger([...operations, ...created]);
      operations = [...operations, ...created];
      for (const i of data.instruments) if (created.some((op) => op.ticker === i.ticker) && !instruments.some((x) => x.ticker === i.ticker)) instruments = [...instruments, i];
      instruments = instruments.map((x) => data.renewed?.includes(x.ticker) ? { ...x, isin: data.instruments.find((i) => i.ticker === x.ticker)?.isin ?? x.isin } : x);
      for (const op of created) ensureInstrument(op.ticker);
      return { imported: created.length, skipped: data.operations.length - created.length, savedTo: null };
    }
    case 'GET /api/market/search': return matches(query.q ?? '').map(asResult);
    case 'GET /api/market/instruments': return matches(query.q ?? '').map((s) => ({ isin: s.isin, name: s.name, type: s.kind }));
    case 'GET /api/market/listings': return [...CATALOG.values()].filter((s) => s.isin === (query.isin ?? '').toUpperCase())
      .map((s) => ({ ...asResult(s), currency: s.currency, price: s.price, priceOnly: false }));
    case 'GET /api/market/quotes': return symbolsOf(query.symbols).map(quoteOf).filter(Boolean);
    case 'GET /api/market/fx': return FX;
    // La demo solo tiene dólares.
    case 'GET /api/market/fx/days': return Object.fromEntries((query.currency === 'USD' ? (query.dates ?? '').split(',') : [])
      .map((date) => [date, round(fxAt(dayDiff(date, today())), 4)]));
    case 'GET /api/market/sparklines': return sparklines(symbolsOf(query.symbols), query.range ?? '3m');
    case 'GET /api/alerts': return demoAlerts();
    case 'POST /api/alerts/check': return { alerts: 0 };
    case 'GET /api/push/key': return { publicKey: null, enabled: false };
    case 'GET /api/push/devices': return [];
    case 'GET /api/snapshots': return [];
    case 'POST /api/push/unsubscribe': return { ok: true };
    case 'POST /api/push/subscribe':
    case 'POST /api/push/test':
    case 'POST /api/backup':
    case 'POST /api/auth/password/login':
    case 'POST /api/auth/password/register':
    case 'POST /api/auth/google/login':
    case 'POST /api/users/me/google':
      throw new DemoError(403, NOT_IN_DEMO);
  }

  // Un aviso de precio suelto, como en el servidor: se crea o cambia por su id y los demás se quedan como estén.
  const alertId = /^\/api\/settings\/price-alerts\/([^/]+)$/.exec(path)?.[1];
  if (alertId && (method === 'PUT' || method === 'DELETE')) {
    const list = settings.priceAlerts;
    const alert = { ...(body as Settings['priceAlerts'][number] | undefined), id: alertId };
    const priceAlerts = method === 'DELETE' ? list.filter((a) => a.id !== alertId)
      : list.some((a) => a.id === alertId) ? list.map((a) => (a.id === alertId ? alert : a)) : [...list, alert];
    return (settings = settingsSchema.parse({ ...settings, priceAlerts }));
  }

  const listId = numeric('/api/lists');
  if (listId != null) {
    if (!lists.some((l) => l.id === listId)) throw new DemoError(404, 'Lista no encontrada');
    if (method === 'PATCH') {
      const { name } = listInputSchema.parse(body);
      lists = lists.map((l) => (l.id === listId ? { ...l, name } : l));
      return listView(lists.find((l) => l.id === listId)!);
    }
    if (method === 'DELETE') {
      if (lists.length <= 1) throw new DemoError(400, 'Debe quedar al menos una lista');
      lists = lists.filter((l) => l.id !== listId);
      items = items.filter((i) => i.listId !== listId);
      return undefined;
    }
  }
  const watchlistId = numeric('/api/lists', '/watchlist');
  if (watchlistId != null && method === 'GET') return watchlistView(watchlistId);
  const importId = numeric('/api/lists', '/import');
  if (importId != null && method === 'POST') {
    if (!lists.some((l) => l.id === importId)) throw new DemoError(404, 'Lista no encontrada');
    let created = 0;
    let updated = 0;
    for (const row of importRequestSchema.parse(body).items) {
      const current = items.find((i) => i.listId === importId && i.symbol === row.symbol);
      if (current) {
        const { id: itemId, createdAt, updatedAt: _updatedAt, ...rest } = current;
        const next: Item = { ...itemInputSchema.parse({ ...rest, ...row, listId: importId }), id: itemId, createdAt, updatedAt: stamp() };
        items = items.map((i) => (i.id === itemId ? next : i));
        updated++;
      } else {
        items = [...items, { ...itemInputSchema.parse({ ...row, listId: importId }), id: id(), createdAt: stamp(), updatedAt: stamp() }];
        created++;
      }
    }
    return { created, updated };
  }
  const itemId = numeric('/api/items');
  if (itemId != null) {
    const current = items.find((i) => i.id === itemId);
    if (!current) throw new DemoError(404, 'Valor no encontrado');
    if (method === 'PATCH') {
      const { id: _id, createdAt, updatedAt: _updatedAt, ...rest } = current;
      const next: Item = { ...itemInputSchema.parse({ ...rest, ...itemPatchSchema.parse(body) }), id: itemId, createdAt, updatedAt: stamp() };
      items = items.map((i) => (i.id === itemId ? next : i));
      return next;
    }
    if (method === 'DELETE') {
      items = items.filter((i) => i.id !== itemId);
      return undefined;
    }
  }
  const operationId = numeric('/api/operations');
  if (operationId != null) {
    if (method === 'PUT') return saveOperation(body as { operation?: unknown; instrument?: unknown }, operationId);
    if (method === 'DELETE') {
      if (!operations.some((o) => o.id === operationId)) throw new DemoError(404, 'Operación no encontrada');
      const next = operations.filter((o) => o.id !== operationId);
      assertLedger(next);
      operations = next;
      return undefined;
    }
  }
  if (method === 'PUT' && path.startsWith('/api/instruments/')) {
    const ticker = path.slice('/api/instruments/'.length).toUpperCase();
    if (!instruments.some((i) => i.ticker === ticker)) throw new DemoError(404, 'Valor no encontrado');
    ensureInstrument(ticker, body);
    return instruments.find((i) => i.ticker === ticker);
  }
  if (method === 'GET' && (path.startsWith('/api/market/quote/') || path.startsWith('/api/market/live/'))) {
    const symbol = path.slice(path.lastIndexOf('/') + 1).toUpperCase();
    return quoteOf(symbol) ?? (() => { throw new DemoError(404, `Símbolo ${symbol} no encontrado en la demo`); })();
  }
  if (method === 'GET' && path.startsWith('/api/market/targets/')) {
    return { targets: targetsOf(decodeURIComponent(path.slice('/api/market/targets/'.length)).toUpperCase()) };
  }
  if (method === 'GET' && path.startsWith('/api/market/history/')) {
    return history(path.slice('/api/market/history/'.length).toUpperCase(), query.range ?? '1y');
  }
  // Ni composición de fondos: la ficha no muestra la pestaña.
  if (method === 'GET' && path.startsWith('/api/market/composition/')) return undefined;
  // La demo no tiene dividendos: el ajuste deja las velas como están.
  if (method === 'GET' && path.startsWith('/api/market/dividends/')) return { dividends: [], stale: false };
  if (method === 'GET' && path.startsWith('/api/market/candles/')) {
    const symbol = path.slice('/api/market/candles/'.length).toUpperCase();
    return query.interval && query.interval !== '1d' ? intradayCandles(symbol, query.interval) : candles(symbol);
  }
  if (path.startsWith('/api/drawings/')) {
    const symbol = path.slice('/api/drawings/'.length).toUpperCase();
    if (method === 'PUT') demoDrawings.set(symbol, body);
    return demoDrawings.get(symbol) ?? [];
  }
  const unvisit = /^\/api\/visited\/([^/]+)$/.exec(path);
  if (unvisit && method === 'DELETE') {
    const symbol = unvisit[1]!.toUpperCase();
    return (visited = visited.filter((v) => v.symbol !== symbol));
  }
  if (method !== 'GET') throw new DemoError(403, NOT_IN_DEMO);
  throw new DemoError(404, 'No encontrado');
}

/** Sustituto de `fetch` para el modo demo: misma forma de respuesta que la API real. */
export async function demoFetch(method: string, url: string, body?: unknown): Promise<Response> {
  const json = (status: number, data: unknown) => new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } });
  const parsed = new URL(url, window.location.origin);
  const interval = parsed.searchParams.get('interval');
  const chartSymbol = method === 'GET' && parsed.pathname.startsWith('/api/market/candles/')
    ? parsed.pathname.slice('/api/market/candles/'.length).toUpperCase()
    : null;
  // Las velas diarias del gráfico se piden ya, sin esperar a los cierres de la cartera: el gráfico no los necesita.
  const daily = chartSymbol && (!interval || interval === '1d') ? realDaily(chartSymbol) : null;
  if (daily) {
    const real = await daily;
    if (real) return json(200, real);
  }
  await (NEEDS_HISTORY.test(parsed.pathname) ? withHistory : ready);
  if (chartSymbol && interval && interval !== '1d') {
    const real = await realIntraday(chartSymbol, interval);
    if (real) return json(200, real);
  }
  try {
    const data = handle(method, parsed, body);
    return data === undefined ? new Response(null, { status: 204 }) : json(200, data);
  } catch (error) {
    if (error instanceof DemoError) return json(error.status, { error: error.message });
    const issues = (error as { issues?: { path: PropertyKey[]; message: string }[] }).issues;
    if (Array.isArray(issues)) return json(400, { error: 'Datos no válidos', issues: issues.map((i) => ({ path: i.path.join('.'), message: i.message })) });
    console.error(error);
    return json(500, { error: 'Error interno' });
  }
}
