/**
 * Motor de la cartera: recorre el registro de operaciones en orden y calcula lotes, ventas (FIFO) y cobros.
 *
 * Lleva dos costes por lote:
 *  - económico (`costEur`): lo que costó de verdad. Es el que se usa para «cuánto he ganado».
 *  - fiscal (`taxCostEur`): el de Hacienda. Le restan las primas de emisión y las ventas de derechos de
 *    antes de 2017, y le suman las pérdidas aplazadas por la regla de los dos meses.
 *
 * Reglas fiscales (IRPF, España):
 *  - FIFO por valor (art. 37.2 LIRPF): se venden primero las acciones compradas antes, en cualquier bróker.
 *  - Scrip / acciones liberadas: las nuevas reparten el coste de las antiguas y conservan su antigüedad,
 *    así que se reparten entre los lotes abiertos en proporción a sus acciones.
 *  - Venta de derechos: desde 2017, ganancia patrimonial; antes, reducía el coste de las acciones.
 *  - Prima de emisión: reduce el coste fiscal hasta cero; lo que pase de cero es rendimiento del capital.
 *  - Regla de recompra (art. 33.5.f y g): una pérdida no se computa si se compran valores homogéneos en los
 *    dos meses anteriores o posteriores (admitidos a negociación) o en el año anterior o posterior (no admitidos:
 *    los fondos de inversión) y siguen en cartera; se integra al venderlos.
 *  - Traspaso con diferimiento (art. 94.1.a LIRPF): solo entre fondos de inversión que no son ETF ni acciones.
 *
 * Identidad del valor: el ISIN. Los tickers con el mismo ISIN (un ETF comprado en dos bolsas) forman una
 * sola posición, con un único FIFO y una única regla de los dos meses. Se agrupa al calcular, sin tocar el
 * registro: cada operación y cada lote conservan su ticker (el del extracto del bróker), que solo sirve para
 * pedir la cotización.
 */
import { isIncome, type OperationType } from './operations.ts';
import type { Instrument, Operation } from './schemas.ts';
import { cents, formatNumber, splitCents } from './money.ts';
import { fundByTransfer, instrumentKindInfo, type InstrumentKind, type KindSource } from './kind.ts';

const EPS = 1e-6;
/** Parte de un importe del lote: entero si se toma todo, si no en céntimos (los importes se guardan con céntimos). */
const portion = (amount: number, f: number, whole: boolean) => (whole ? amount : cents(amount * f));
/** Pérdida que aplazan `take` de las `left` acciones que quedan por asignar: la última se lleva los céntimos que falten. */
const lossPart = (loss: number, take: number, left: number) => (take >= left - EPS ? loss : cents((loss * take) / left));
/** Meses de la regla de recompra: dos para lo que cotiza en bolsa, doce para lo que no (fondos de inversión). */
export const REPURCHASE_MONTHS_LISTED = 2;
export const REPURCHASE_MONTHS_UNLISTED = 12;
/** Plazo de recompra según el tipo: un año en los fondos y en lo que no está en un mercado regulado (art. 33.5.g). */
export const repurchaseMonths = (kind: InstrumentKind): number => (kind === 'FUND' || kind === 'GROWTH' ? REPURCHASE_MONTHS_UNLISTED : REPURCHASE_MONTHS_LISTED);
/** Cambio de normativa de la venta de derechos (Ley 26/2014). */
export const RIGHTS_GAIN_FROM = '2017-01-01';

export interface LotMatch {
  saleId: number;
  date: string;
  shares: number;
  costEur: number;
  proceedsEur: number;
}

export interface Lot {
  /** Id de la compra; negativo para fragmentos procedentes de un traspaso. */
  id: number;
  ticker: string;
  /** Fecha de compra (antigüedad fiscal). */
  date: string;
  broker: string | null;
  /** Acciones de la compra original. */
  sharesBought: number;
  /** Coste de la compra original. */
  costBought: number;
  /** Acciones que quedan (con scrip y splits). */
  shares: number;
  costEur: number;
  /**
   * Coste en la divisa del valor al cambio de cada compra (para el precio medio en esa divisa).
   * null si la compra no lo permite saber (sin cambio ni precio): entonces se usa el cambio de hoy.
   */
  costNative: number | null;
  /** Divisa de `costNative` si el lote es en euros o el valor cotiza en bolsas de distinta divisa; sin ella, es la de la cotización. */
  nativeCurrency?: string;
  taxCostEur: number;
  /** Pérdidas aplazadas por la regla de los dos meses que lleva este lote y aún no se han integrado. */
  deferredLossEur: number;
  matches: LotMatch[];
}

export interface SaleMatch {
  lotId: number;
  buyDate: string;
  shares: number;
  costEur: number;
  taxCostEur: number;
  /** Pérdida de este lote sujeta a la regla de recompra (≥ 0): la suya más la aplazada antes que traía. */
  lossEur: number;
}

export interface Sale {
  id: number;
  ticker: string;
  date: string;
  year: number;
  broker: string | null;
  shares: number;
  /** Lo recibido, sin comisiones. */
  proceedsEur: number;
  costEur: number;
  /** Resultado económico. */
  gainEur: number;
  taxCostEur: number;
  /** Resultado fiscal (con el coste fiscal). */
  taxGainEur: number;
  /** Parte de la pérdida que no se puede computar este año por la regla de los dos meses (≥ 0). */
  deferredLossEur: number;
  /** Ids de las compras que aplazan la pérdida. */
  deferredBy: number[];
  /** Pérdidas aplazadas antes que se integran en esta venta (incluidas en su coste fiscal). */
  releasedLossEur: number;
  /** Lo que se declara: resultado fiscal menos la pérdida aplazada. */
  computableEur: number;
  /**
   * Retención española de la venta (0 si no la hay). Solo la llevan los reembolsos de fondos de inversión: la
   * gestora retiene el 19 % de la ganancia (art. 101.6 LIRPF; art. 96 y 97 RIRPF) y se descuenta de la cuota
   * como las demás. Un traspaso no lleva retención.
   */
  withholdingEs: number;
  matches: SaleMatch[];
}

export interface IncomeItem {
  id: number;
  ticker: string;
  /** ISIN del valor (null si no lo tiene): su prefijo da el país de origen y, con él, el tipo del convenio. */
  isin: string | null;
  date: string;
  year: number;
  type: OperationType;
  broker: string | null;
  grossEur: number;
  feesEur: number;
  withholdingEs: number | null;
  withholdingForeign: number | null;
  /** Lo que se gana a efectos de la rentabilidad: bruto − comisiones − retención extranjera. */
  econEur: number;
  /** Reparto fiscal del bruto menos comisiones. */
  rcmEur: number;
  gainEur: number;
  costReductionEur: number;
  source: Operation['source'];
}

export interface LedgerIssue {
  opId: number;
  ticker: string;
  date: string;
  message: string;
}

export interface TickerLedger {
  /** Ticker de la posición: el canónico de su ISIN (ver `identityByTicker`) o el suyo si no tiene ISIN. */
  ticker: string;
  /** ISIN que agrupa la posición (null si el valor no lo tiene). */
  isin: string | null;
  /** Tickers del registro que forman la posición (más de uno si el mismo ISIN cotiza en varias bolsas). */
  members: string[];
  shares: number;
  costEur: number;
  taxCostEur: number;
  openLots: Lot[];
  closedLots: Lot[];
  sales: Sale[];
  income: IncomeItem[];
  /** Resultado económico de todas las ventas. */
  realizedEur: number;
  /** Dividendos y primas de asistencia (bruto − comisiones − retención extranjera). */
  dividendsEur: number;
  /** Primas de emisión y venta de derechos. */
  otherIncomeEur: number;
  /** Fecha desde la que se tiene la posición actual (null si está cerrada). */
  cycleStart: string | null;
  /** Cobros desde que se abrió la posición actual. */
  incomeSinceOpenEur: number;
  /** Acciones en cada bróker (aproximado: compras − ventas de cada uno, con scrip y splits). */
  sharesByBroker: Record<string, number>;
  /** Acciones vendidas en total. */
  soldShares: number;
  /** Lo invertido en compras en total. */
  boughtEur: number;
  /**
   * Base del porcentaje del «Total» de la posición: lo que ha costado todo lo que ha pasado por ella. Son las
   * compras, más el coste de los lotes recibidos por traspaso, menos el coste de los que salieron por traspaso.
   * Un fondo que llega por traspaso trae su coste (y con él la plusvalía acumulada en el fondo de origen), así que
   * dividir solo entre lo comprado aquí daba porcentajes disparatados. El dinero de un traspaso cuenta una vez, en
   * el fondo donde está: la suma de todas las posiciones sigue siendo la de las compras (menos lo que va en camino).
   */
  investedEur: number;
  /** Tipo de la posición (el de su ticker canónico): decide el plazo de la regla de recompra y los traspasos. */
  kind: InstrumentKind;
  /**
   * El tipo se ha deducido del nombre o del símbolo: el valor no tiene tipo guardado ni cotización. Puede estar mal
   * (un fondo sin «FI» en el nombre pasa por acción), y la Renta lo avisa para que se confirme en la ficha del valor.
   */
  kindGuessed: boolean;
  firstDate: string;
  lastDate: string;
  opCount: number;
}

export interface Ledger {
  cashFlows: { date: string; amount: number }[];
  inTransitEur: number;
  inTransitCostEur: number;
  /** Traspasos que han salido y no han llegado, por el ticker del que salieron. */
  inTransit: { ticker: string; amountEur: number; costEur: number }[];
  tickers: TickerLedger[];
  /** Posición de cada ticker, también de los que se agrupan en otro por compartir ISIN. */
  byTicker: Map<string, TickerLedger>;
  sales: Sale[];
  income: IncomeItem[];
  issues: LedgerIssue[];
}

/** Fecha AAAA-MM-DD ± meses (si el día no existe, el último del mes). */
export function addMonths(date: string, months: number): string {
  const y = +date.slice(0, 4);
  const m = +date.slice(5, 7) - 1 + months;
  const d = +date.slice(8, 10);
  const yy = y + Math.floor(m / 12);
  const mm = ((m % 12) + 12) % 12;
  const last = new Date(Date.UTC(yy, mm + 1, 0)).getUTCDate();
  return `${yy}-${String(mm + 1).padStart(2, '0')}-${String(Math.min(d, last)).padStart(2, '0')}`;
}

const RANK: Record<OperationType, number> = {
  split: 0,
  buy: 1,
  scrip: 1,
  dividend: 2,
  attendance_premium: 2,
  issue_premium: 2,
  rights_sale: 2,
  sell: 3,
  transfer_out: 4,
  transfer_in: 5,
};

/**
 * Orden de proceso: fecha; el mismo día, primero las que tienen «orden del día» (1, 2, 3…) y en ese orden;
 * después las que no lo tienen: compras antes que ventas y, a igualdad, por orden de alta.
 */
export function sortOperations<T extends Pick<Operation, 'date' | 'type' | 'id'> & { dayOrder?: number | null }>(ops: T[]): T[] {
  const ord = (o: T) => o.dayOrder ?? Number.POSITIVE_INFINITY;
  return [...ops].sort(
    (a, b) => a.date.localeCompare(b.date) || (ord(a) === ord(b) ? 0 : ord(a) < ord(b) ? -1 : 1) || RANK[a.type] - RANK[b.type] || a.id - b.id,
  );
}

/**
 * «Orden en el día» que hay que dar para que `op`, borrada y recuperada con otro número, vuelva a ir delante de las que
 * tenía detrás (`before`). Vacío si ya queda delante. Lo mismo que hace el servidor (`OperationService.putBack`).
 */
export function putBackOrder<T extends Pick<Operation, 'date' | 'type' | 'id'> & { dayOrder?: number | null }>(ops: readonly T[], op: T, before: readonly number[]): Map<number, number> {
  const day = sortOperations(ops.filter((o) => o.date === op.date && o.id !== op.id).concat(op));
  const at = day.findIndex((o) => before.includes(o.id));
  if (at < 0 || day.indexOf(op) < at) return new Map();
  day.splice(day.indexOf(op), 1);
  day.splice(at, 0, op);
  const last = Math.max(at, day.findLastIndex((o) => o.dayOrder != null));
  if (last >= 99) return new Map();
  return new Map(day.slice(0, last + 1).map((o, i) => [o.id, i + 1]));
}

/**
 * Lo que el motor necesita de un valor: su ISIN para agrupar y su tipo para la recompra y los traspasos.
 * `kindSource`: de dónde sale el tipo (ver `instrumentKindInfo`); sin él, se da por guardado si hay tipo.
 */
export type LedgerInstrument = Pick<Instrument, 'ticker' | 'symbol' | 'isin'> & { currency?: string | null; name?: string | null; kind?: InstrumentKind | null; kindSource?: KindSource };

/** Valores con su tipo: el guardado; si no hay, el de la cotización; si tampoco, el que se deduce del símbolo y el nombre. */
export function withKinds(
  instruments: readonly Instrument[],
  quotes: Record<string, { quoteType?: string | null } | undefined>,
): LedgerInstrument[] {
  return instruments.map((i) => {
    const { kind, source } = instrumentKindInfo(i, i.symbol ? quotes[i.symbol]?.quoteType : null);
    return { ...i, kind, kindSource: source };
  });
}

interface Pending {
  saleId: number;
  until: string;
  /** Pérdida que aplazarían entre todas las `sharesLeft`. */
  lossLeft: number;
  sharesLeft: number;
}

interface TickerState {
  t: TickerLedger;
  pending: Pending[];
  /** Plazo de la regla de recompra de este valor, en meses. */
  repurchaseMonths: number;
  fund: boolean;
  /** Fecha de cada compra (para la excepción de la compra única, ver `soleEarlierPurchase`). */
  buyDates: string[];
  /** Acciones que quedan tras cada operación, en orden: dicen si se tenían acciones al empezar un plazo. */
  heldAfter: { date: string; shares: number }[];
}

/**
 * Excepción a la regla de recompra por compras anteriores (art. 33.5.f LIRPF, valores cotizados). La DGT, en la
 * consulta vinculante V0279-25 (13-3-2025), apartado «A) Compras efectuadas en los dos meses anteriores a la
 * transmisión», tras las tres reglas para contar como recompra las compras de los dos meses previos:
 *   «No obstante, esta regla no resulta de aplicación cuando dentro del plazo de los dos meses anteriores a la
 *   transmisión sólo se hubiera efectuado una operación de compra y, además, al inicio de ese período no se
 *   tuvieran acciones o participaciones homogéneas.»
 * El Manual práctico de Renta 2025 de la AEAT (cap. 11, «Pérdidas patrimoniales que no se computan fiscalmente como
 * tales», letra E) dice lo mismo. Es el caso de comprar 100 y vender 50 con pérdida al mes: lo que queda de esa compra
 * no es una recompra, es lo que no se ha vendido de la misma compra.
 * Las compras de los dos meses posteriores siguen contando (la misma consulta: «sin perjuicio de que las recompras
 * efectuadas en el plazo de los dos meses posteriores a la transmisión impidan también la imputación»).
 * Solo para lo que cotiza: la DGT y el Manual la formulan para los dos meses del 33.5.f, y no hay fuente que la
 * extienda al año de los fondos (33.5.g); aplicarla allí adelantaría pérdidas sin base.
 */
function soleEarlierPurchase(st: TickerState, saleDate: string): boolean {
  if (st.repurchaseMonths !== REPURCHASE_MONTHS_LISTED) return false;
  const from = addMonths(saleDate, -st.repurchaseMonths);
  const purchases = st.buyDates.filter((d) => d >= from && d <= saleDate).length;
  if (purchases !== 1) return false;
  // Acciones al inicio del plazo: las que quedaban tras la última operación anterior a ese día.
  return (st.heldAfter.findLast((h) => h.date < from)?.shares ?? 0) <= EPS;
}

function newTicker(ticker: string, isin: string | null, date: string, kind: { kind: InstrumentKind; source: KindSource }): TickerLedger {
  return {
    ticker,
    isin,
    members: [],
    shares: 0,
    costEur: 0,
    taxCostEur: 0,
    openLots: [],
    closedLots: [],
    sales: [],
    income: [],
    realizedEur: 0,
    dividendsEur: 0,
    otherIncomeEur: 0,
    cycleStart: null,
    incomeSinceOpenEur: 0,
    sharesByBroker: {},
    soldShares: 0,
    boughtEur: 0,
    investedEur: 0,
    kind: kind.kind,
    kindGuessed: kind.source === 'guess',
    firstDate: date,
    lastDate: date,
    opCount: 0,
  };
}

/**
 * Coste de una compra en la divisa del valor: con el cambio del día de la compra o, si no se indicó
 * (cambio 1 en un valor extranjero importado), con su precio y comisiones. null si no se puede saber.
 */
function nativeCost(op: Pick<Operation, 'shares' | 'price' | 'fees' | 'amountEur' | 'fxRate'>): number | null {
  if (op.fxRate !== 1) return op.amountEur * op.fxRate;
  if (op.price != null && op.shares) return op.shares * op.price + op.fees;
  return null;
}

/** ¿Es `paid` lo que cuesta `total`, con la comisión sumada, restada o sin contar? Muchos brókeres redondean el precio: hasta un 0,5 %. */
export const paidFor = (paid: number, total: number, fee: number) => Math.abs(paid - total) <= total * 0.005 + Math.abs(fee) * 1.1 + 0.02;

/**
 * ¿Es una compra en euros de un valor guardado en euros? Sin cambio y con un total que es acciones × precio
 * (`paidFor`). Si no cuadra, el precio está en la divisa de la cotización y solo el total va en euros.
 */
function inEuros(op: Pick<Operation, 'shares' | 'price' | 'fees' | 'amountEur' | 'fxRate'>, currency: string | null | undefined): boolean {
  return currency === 'EUR' && op.fxRate === 1 && op.price != null && !!op.shares
    && paidFor(op.amountEur, op.shares * op.price, op.fees);
}

/** Divisas que cotizan en centésimas (peniques de Londres, agorots, céntimos de rand), como en `MarketService.java`. */
export const MINOR_CURRENCIES: Readonly<Record<string, string>> = { GBp: 'GBP', GBX: 'GBP', ILA: 'ILS', ZAc: 'ZAR' };
/**
 * Unidades por 1 € que separan la divisa de su centésima: un euro son 0,8 £, 4 ILS o 20 ZAR, pero 80 peniques,
 * 400 agorots o 2.000 céntimos de rand.
 */
export const MINOR_RATE_FROM = 40;

/**
 * Coste de un lote en la unidad de la cotización. Londres cotiza en peniques, pero el bróker y el registro suelen
 * apuntar libras: una compra a 5,20 £ salía con un precio medio de 5,20 junto a una cotización de 530. En qué unidad
 * está el lote lo dice el cambio con el que se compró (coste en divisa / coste en euros).
 */
function costInQuoteUnit(l: Pick<Lot, 'costNative' | 'costEur'>, currency: string): number {
  const native = l.costNative!;
  if (!(l.costEur > 0)) return native;
  const inMinor = native / l.costEur >= MINOR_RATE_FROM;
  if (Object.hasOwn(MINOR_CURRENCIES, currency)) return inMinor ? native : native * 100;
  return inMinor && Object.values(MINOR_CURRENCIES).includes(currency) ? native / 100 : native;
}

/** Libras y peniques son la misma divisa: `averageNativePrice` ya las pasa a la unidad de la cotización. */
export const majorOf = (currency: string) => MINOR_CURRENCIES[currency] ?? currency;

/**
 * Precio medio de las acciones que quedan, en la divisa de la cotización y con el cambio de cada compra.
 * `fxToday` (unidades por 1 €) solo se usa para los lotes cuyo coste en esa divisa no se conoce (o es de
 * otra: el mismo ISIN comprado en euros y cotizando en dólares).
 */
export function averageNativePrice(t: Pick<TickerLedger, 'openLots'>, currency: string, fxToday: number | null): number | null {
  const shares = t.openLots.reduce((s, l) => s + l.shares, 0);
  if (shares <= EPS) return null;
  if (currency === 'EUR') return t.openLots.reduce((s, l) => s + l.costEur, 0) / shares;
  let native = 0;
  for (const l of t.openLots) {
    if (l.costNative != null && (!l.nativeCurrency || majorOf(l.nativeCurrency) === majorOf(currency))) native += costInQuoteUnit(l, currency);
    else if (fxToday) native += l.costEur * fxToday;
    else return null;
  }
  return native / shares;
}

/**
 * El precio medio que quedaría tras una compra, con la cuenta de `averageNativePrice` y el lote que crearía el registro.
 * null si no se puede saber o si la compra va antes que otra operación del valor: ahí manda el orden (FIFO, splits).
 */
export function averageAfterBuy(t: Pick<TickerLedger, 'openLots' | 'lastDate'>, currency: string, fxToday: number | null,
  buy: Pick<Operation, 'date' | 'shares' | 'price' | 'fees' | 'amountEur' | 'fxRate'> & { currency: string }): number | null {
  if (!buy.shares || buy.shares <= 0 || !(buy.amountEur > 0) || buy.date < t.lastDate) return null;
  const euros = inEuros(buy, buy.currency);
  if (!euros && majorOf(buy.currency) !== majorOf(currency)) return null;
  const lot = { shares: buy.shares, costEur: buy.amountEur, costNative: nativeCost(buy), nativeCurrency: euros ? 'EUR' : undefined } as Lot;
  return averageNativePrice({ openLots: [...t.openLots, lot] }, currency, fxToday);
}

/** Clave de `sharesByBroker` para las acciones sin bróker apuntado. */
export const NO_BROKER = 'Sin bróker';
const brokerKey = (b: string | null) => b?.trim() || NO_BROKER;
/**
 * Acciones en cada bróker para repartir la posición. Vender desde un bróker lo comprado en otro (un cambio de bróker sin
 * apuntar) deja a uno en negativo y al otro con de más: se descuenta en proporción y la suma es siempre lo que se tiene.
 */
export function brokerShares(t: Pick<TickerLedger, 'shares' | 'sharesByBroker'>): [string, number][] {
  const own = Object.entries(t.sharesByBroker).filter(([, n]) => n > EPS);
  const sum = own.reduce((s, [, n]) => s + n, 0);
  return Math.abs(sum - t.shares) <= EPS ? own : own.map(([b, n]) => [b, (n * t.shares) / sum]);
}
/**
 * Las que se proponen para vender o traspasar desde `broker`: las que constan en él, sin pasar del total. Sin bróker o si ahí
 * no consta ninguna, todas. Sin el reparto de `brokerShares`: con una venta sin bróker salían 93,333333 donde hay 100.
 */
export function sharesAt(t: Pick<TickerLedger, 'shares' | 'sharesByBroker'>, broker: string): number {
  const own = t.sharesByBroker[broker] ?? 0;
  return own > EPS ? Math.min(own, t.shares) : t.shares;
}
const held = (t: TickerLedger) => t.openLots.reduce((s, l) => s + l.shares, 0);

/**
 * Resta `amount` (prima de emisión o venta de derechos anterior a 2017) del coste fiscal de los lotes abiertos.
 * Art. 33.3.a LIRPF: el importe se reparte POR ACCIÓN, de modo que cada lote baja lo mismo por acción; ningún lote
 * baja de cero y lo que no cabe en un lote no pasa a otro: es el exceso, que tributa aparte (como rendimiento
 * del capital mobiliario o, en los derechos, como ganancia). Devuelve ese exceso.
 */
function reduceTaxCost(t: TickerLedger, amount: number): number {
  const shares = t.openLots.reduce((s, l) => s + l.shares, 0);
  if (amount <= 0 || shares <= EPS) return Math.max(0, amount);
  const parts = splitCents(amount, t.openLots.map((l) => l.shares / shares));
  let applied = 0;
  t.openLots.forEach((l, i) => {
    const part = Math.min(parts[i]!, Math.max(0, l.taxCostEur));
    l.taxCostEur = cents(l.taxCostEur - part);
    applied += part;
  });
  return cents(amount - applied);
}

const normIsin = (isin: string | null | undefined) => {
  const v = isin?.trim().toUpperCase();
  return v && v.length === 12 ? v : null;
};

/**
 * Orden de los tickers por código de carácter, el mismo que `String.compareTo` en el servidor (`Ledger.java`).
 * No vale `localeCompare`: depende del idioma y salta los signos (`A_B` iba antes que `AA`), así que con `_ ^ = -`
 * el navegador y el servidor elegían distinto ticker canónico y agrupaban la posición con otro nombre.
 */
export const compareTickers = (a: string, b: string) => (a < b ? -1 : a > b ? 1 : 0);

/**
 * Ticker canónico de cada ticker con ISIN: el mismo para todos los que comparten ISIN. Se prefiere el que
 * tiene símbolo de Yahoo y, a igualdad, el primero por orden de código de carácter (estable entre cálculos e igual
 * que en el servidor). Los tickers sin ISIN no aparecen: son su propia posición.
 */
export function identityByTicker(instruments: readonly Pick<Instrument, 'ticker' | 'symbol' | 'isin'>[]): Map<string, { key: string; isin: string }> {
  const groups = new Map<string, Pick<Instrument, 'ticker' | 'symbol'>[]>();
  for (const i of instruments) {
    const isin = normIsin(i.isin);
    if (isin) groups.set(isin, [...(groups.get(isin) ?? []), i]);
  }
  const out = new Map<string, { key: string; isin: string }>();
  for (const [isin, list] of groups) {
    const key = [...list].sort((a, b) => Number(!a.symbol) - Number(!b.symbol) || compareTickers(a.ticker, b.ticker))[0]!.ticker;
    for (const i of list) out.set(i.ticker, { key, isin });
  }
  return out;
}

/** El aviso de vender de más con su fecha: al apuntar una venta antigua, «solo hay 0» no casa con lo que se tiene hoy. */
export const datedIssue = (i: LedgerIssue) =>
  i.message.replace(/^Se venden/, `El ${i.date.slice(8, 10)}/${i.date.slice(5, 7)}/${i.date.slice(2, 4)} se venden`);

/** `instruments` da el ISIN de cada ticker: sin él (o sin ISIN), cada ticker es una posición aparte. */
export function computeLedger(operations: Operation[], instruments: readonly LedgerInstrument[] = []): Ledger {
  const identity = identityByTicker(instruments);
  const keyOf = (ticker: string) => identity.get(ticker)?.key ?? ticker;
  const kinds = new Map(instruments.map((i) => [i.ticker,
    i.kind ? { kind: i.kind, source: i.kindSource ?? 'stored' as KindSource } : instrumentKindInfo(i)]));
  // El tipo de la posición es el de su ticker canónico; sin datos del valor, lo que no parece un fondo es una acción.
  const names = new Map(instruments.map((i) => [i.ticker, i.name])), moved = new Set(operations.flatMap((o) => o.transferRef ? [keyOf(o.ticker)] : []));
  const kindOfKey = (key: string) => {
    const info = kinds.get(key) ?? instrumentKindInfo({ ticker: key });
    return moved.has(key) && fundByTransfer(info, names.get(key)) ? { ...info, kind: 'FUND' as const } : info;
  };
  // Divisa de cada bolsa en las posiciones que las mezclan: ahí el coste en divisa de un lote puede no ser el de la cotización.
  const listed = new Map<string, Set<string>>();
  for (const i of instruments) if (i.currency) listed.set(keyOf(i.ticker), (listed.get(keyOf(i.ticker)) ?? new Set()).add(majorOf(i.currency)));
  const currencyByTicker = new Map(instruments.map((i) => [i.ticker, i.currency]));
  const lotCurrency = (op: Operation): string | undefined => {
    const currency = currencyByTicker.get(op.ticker);
    if (inEuros(op, currency)) return 'EUR';
    // Un valor en euros con cambio se apuntó en otra divisa: la de su cotización (como en `operationCurrency`).
    if (!currency || (currency === 'EUR' && op.fxRate !== 1)) return undefined;
    return listed.get(keyOf(op.ticker))!.size > 1 ? currency : undefined;
  };
  const states = new Map<string, TickerState>();
  const sales: Sale[] = [];
  const income: IncomeItem[] = [];
  const issues: LedgerIssue[] = [];
  const transfers = new Map<string, { operation: Operation; lots: Lot[]; received: boolean }>();
  let transferredLotId = 0;
  // Acciones de cada lote que ya sirven de recompra para aplazar una pérdida: no pueden aplazar otra.
  const washUsed = new Map<Lot, number>();
  // Acciones liberadas de cada lote. No son recompra tampoco si caen en un lote reciente: DGT V0679-16 (19-2-2016),
  // «la entrega de acciones totalmente liberadas no constituye un supuesto de adquisición de valores homogéneos de los
  // previstos en el artículo 33.5.f)». Cuentan solo las que se compraron.
  const scripShares = new Map<Lot, number>();
  const washFree = (lot: Lot) => lot.shares - (scripShares.get(lot) ?? 0) - (washUsed.get(lot) ?? 0);

  // Nº del Excel de cada compra → id de su lote (para el scrip que indica a qué lote va).
  const lotBySourceRef = new Map<string, number>();
  for (const o of operations) if (o.type === 'buy' && o.sourceRef != null) lotBySourceRef.set(`${o.ticker}#${o.sourceRef}`, o.id);

  for (const op of sortOperations(operations)) {
    const key = keyOf(op.ticker);
    let st = states.get(key);
    if (!st) {
      const kind = kindOfKey(key);
      const fund = kind.kind === 'FUND';
      states.set(key, (st = { t: newTicker(key, identity.get(op.ticker)?.isin ?? null, op.date, kind), pending: [], fund,
        repurchaseMonths: repurchaseMonths(kind.kind), buyDates: [], heldAfter: [] }));
    }
    const t = st.t;
    if (!t.members.includes(op.ticker)) t.members.push(op.ticker);
    t.lastDate = op.date;
    t.opCount++;
    const issue = (message: string) => issues.push({ opId: op.id, ticker: op.ticker, date: op.date, message });
    const bk = brokerKey(op.broker);
    const shares = op.shares ?? 0;

    switch (op.type) {
      case 'transfer_out': {
        if (!op.transferRef || transfers.has(op.transferRef)) {
          issue('La salida necesita una referencia de traspaso única.');
          break;
        }
        if (!st.fund) {
          issue('Solo los fondos de inversión pueden traspasarse con diferimiento; un ETF o una acción se vende y se compra.');
          break;
        }
        if (shares > held(t) + EPS) {
          issue('El traspaso supera las participaciones disponibles.');
          break;
        }
        const moved: Lot[] = [];
        let left = shares;
        while (left > EPS && t.openLots.length) {
          const lot = t.openLots[0]!;
          const take = Math.min(left, lot.shares);
          const fraction = take / lot.shares;
          const whole = take >= lot.shares - EPS;
          const costEur = portion(lot.costEur, fraction, whole);
          const part: Lot = { ...lot, id: --transferredLotId, shares: take, sharesBought: take,
            costBought: costEur, costEur, costNative: null,
            taxCostEur: portion(lot.taxCostEur, fraction, whole), deferredLossEur: portion(lot.deferredLossEur, fraction, whole), matches: [] };
          moved.push(part);
          for (const count of [washUsed, scripShares]) {
            const n = count.get(lot);
            if (!n) continue;
            count.set(part, n * fraction);
            count.set(lot, n * (1 - fraction));
          }
          lot.shares -= take;
          lot.costEur = cents(lot.costEur - part.costEur);
          if (lot.costNative != null) lot.costNative *= 1 - fraction;
          lot.taxCostEur = cents(lot.taxCostEur - part.taxCostEur);
          lot.deferredLossEur = cents(lot.deferredLossEur - part.deferredLossEur);
          left -= take;
          if (lot.shares <= EPS) {
            lot.shares = 0;
            t.closedLots.push(t.openLots.shift()!);
          }
        }
        transfers.set(op.transferRef, { operation: op, lots: moved, received: false });
        // El coste se va con los lotes: deja de ser base del porcentaje de este fondo.
        t.investedEur -= moved.reduce((sum, lot) => sum + lot.costEur, 0);
        t.sharesByBroker[bk] = (t.sharesByBroker[bk] ?? 0) - shares;
        break;
      }
      case 'transfer_in': {
        const transfer = op.transferRef ? transfers.get(op.transferRef) : undefined;
        if (!transfer || transfer.received) {
          issue('Falta una salida anterior disponible con la misma referencia de traspaso.');
          break;
        }
        if (!st.fund || !states.get(keyOf(transfer.operation.ticker))?.fund) {
          issue('El traspaso con diferimiento solo existe entre fondos de inversión.');
          break;
        }
        if (keyOf(transfer.operation.ticker) === key || Math.abs(transfer.operation.amountEur - op.amountEur) > 0.005) {
          issue('El traspaso debe enlazar fondos distintos con el mismo importe.');
          break;
        }
        if (held(t) <= EPS) {
          t.cycleStart = op.date;
          t.incomeSinceOpenEur = 0;
        }
        const total = transfer.lots.reduce((sum, lot) => sum + lot.shares, 0);
        for (const lot of transfer.lots) {
          const quantity = shares * lot.shares / total;
          const arrived: Lot = { ...lot, ticker: op.ticker, broker: op.broker, shares: quantity, sharesBought: quantity,
            costNative: op.fxRate !== 1 ? lot.costEur * op.fxRate : null, nativeCurrency: lotCurrency(op) };
          // Lo que ya aplazaba una pérdida la sigue aplazando en el otro fondo: no puede aplazar otra.
          for (const count of [washUsed, scripShares]) {
            const n = count.get(lot);
            if (n) count.set(arrived, (n * quantity) / lot.shares);
          }
          t.openLots.push(arrived);
        }
        t.investedEur += transfer.lots.reduce((sum, lot) => sum + lot.costEur, 0);
        // La antigüedad de los lotes traspasados decide el FIFO de futuras ventas.
        t.openLots.sort((a, b) => a.date.localeCompare(b.date));
        t.sharesByBroker[bk] = (t.sharesByBroker[bk] ?? 0) + shares;
        transfer.received = true;
        break;
      }
      case 'buy': {
        if (held(t) <= EPS) {
          t.cycleStart = op.date;
          t.incomeSinceOpenEur = 0;
        }
        const lot: Lot = {
          id: op.id,
          ticker: op.ticker,
          date: op.date,
          broker: op.broker,
          sharesBought: shares,
          costBought: op.amountEur,
          shares,
          costEur: op.amountEur,
          costNative: nativeCost(op),
          nativeCurrency: lotCurrency(op),
          taxCostEur: op.amountEur,
          deferredLossEur: 0,
          matches: [],
        };
        // Regla de recompra (compra posterior a una venta con pérdida). Solo cuentan las compras:
        //  - Scrip: las acciones liberadas no son recompra. DGT V0679-16 (19-2-2016): «no constituye un supuesto de
        //    adquisición de valores homogéneos» del art. 33.5.f, porque no reponen el patrimonio (comparten coste y
        //    fecha con las acciones de las que salen).
        //  - Traspaso de entrada: tampoco cuenta, pero es una duda abierta. Sin consulta de la DGT ni criterio de la
        //    AEAT sobre si recibir participaciones de un fondo por traspaso (art. 94) es «adquirir» participaciones
        //    homogéneas a efectos del art. 33.5.g. El argumento de la V0679-16 (conservan coste y antigüedad) apunta a
        //    que no; no se cambia sin una fuente oficial. Ojo: un lote recibido por traspaso lleva la fecha de la
        //    compra original, y por ella sí puede contar como compra «anterior» a una venta (más abajo, en `sell`).
        let room = lot.shares;
        // Lo caducado o ya repartido no vuelve a contar: con miles de operaciones, repasarlo en cada compra se notaba.
        st.pending = st.pending.filter((p) => p.sharesLeft > EPS && op.date <= p.until);
        for (const p of st.pending) {
          if (room <= EPS) break;
          const take = Math.min(p.sharesLeft, room);
          room -= take;
          const amount = lossPart(p.lossLeft, take, p.sharesLeft);
          p.lossLeft = cents(p.lossLeft - amount);
          lot.taxCostEur += amount;
          lot.deferredLossEur += amount;
          p.sharesLeft -= take;
          const sale = sales.find((s) => s.id === p.saleId)!;
          sale.deferredLossEur = cents(sale.deferredLossEur + amount);
          sale.computableEur = cents(sale.taxGainEur + sale.deferredLossEur);
          sale.deferredBy.push(op.id);
        }
        if (room < lot.shares - EPS) washUsed.set(lot, lot.shares - room);
        t.openLots.push(lot);
        t.boughtEur += op.amountEur;
        t.investedEur += op.amountEur;
        t.sharesByBroker[bk] = (t.sharesByBroker[bk] ?? 0) + shares;
        break;
      }

      case 'scrip': {
        const total = held(t);
        if (total <= EPS) {
          t.cycleStart = op.date;
          t.incomeSinceOpenEur = 0;
          t.openLots.push({
            id: op.id,
            ticker: op.ticker,
            date: op.date,
            broker: op.broker,
            sharesBought: 0,
            costBought: 0,
            shares,
            costEur: 0,
            costNative: 0,
            taxCostEur: 0,
            deferredLossEur: 0,
            matches: [],
          });
        } else {
          // Si el Excel dice de qué compra sale, todo a ese lote (conserva su antigüedad); si no, a todos en proporción.
          const target = op.lotRef != null ? t.openLots.find((l) => l.id === lotBySourceRef.get(`${op.ticker}#${op.lotRef}`)) : undefined;
          for (const l of target ? [target] : t.openLots) {
            const extra = target ? shares : (shares * l.shares) / total;
            l.shares += extra;
            scripShares.set(l, (scripShares.get(l) ?? 0) + extra);
          }
        }
        t.sharesByBroker[bk] = (t.sharesByBroker[bk] ?? 0) + shares;
        break;
      }

      case 'split': {
        const r = op.splitRatio ?? 1;
        for (const l of t.openLots) {
          l.shares *= r;
          for (const count of [washUsed, scripShares]) {
            const n = count.get(l);
            if (n) count.set(l, n * r);
          }
        }
        for (const k of Object.keys(t.sharesByBroker)) t.sharesByBroker[k]! *= r;
        for (const p of st.pending) p.sharesLeft *= r;
        break;
      }

      case 'sell': {
        const available = held(t);
        let want = shares;
        // Se vende más de lo que hay: falta alguna compra en el registro. Se avisa y la venta se casa con las
        // acciones que hay, pero cuenta todo lo cobrado (el exceso sale a coste cero). Así el resultado cuadra con
        // la caja y no se declara de menos; repartir el importe solo entre las acciones que hay escondería parte
        // de lo cobrado. El servidor no deja guardar un registro así: solo se ve en datos antiguos o al previsualizar.
        if (want > available + EPS) {
          issue(`Se venden ${formatNumber(want)} acciones pero solo hay ${formatNumber(available)}.`);
          want = available;
        }
        const sale: Sale = {
          id: op.id,
          ticker: op.ticker,
          date: op.date,
          year: +op.date.slice(0, 4),
          broker: op.broker,
          shares,
          proceedsEur: op.amountEur,
          costEur: 0,
          gainEur: 0,
          taxCostEur: 0,
          taxGainEur: 0,
          deferredLossEur: 0,
          deferredBy: [],
          releasedLossEur: 0,
          computableEur: 0,
          withholdingEs: op.withholdingEs ?? 0,
          matches: [],
        };
        let left = want;
        // Lotes vendidos con pérdida fiscal: cuántas acciones y cuánto pierden entre todos. Cada lote FIFO tiene su
        // propio resultado (lo cobrado por sus acciones menos su coste fiscal) aunque la venta sea una. Lo cobrado se
        // reparte entre las acciones que se casan, como en `lot.matches` (si se vende de más, todo cuenta, ver arriba).
        const proceedsPerShare = want > EPS ? op.amountEur / want : 0;
        let lossShares = 0;
        let lossEur = 0;
        while (left > EPS && t.openLots.length) {
          const lot = t.openLots[0]!;
          const take = Math.min(left, lot.shares);
          const f = take / lot.shares;
          const whole = take >= lot.shares - EPS;
          const cost = portion(lot.costEur, f, whole);
          const taxCost = portion(lot.taxCostEur, f, whole);
          const released = portion(lot.deferredLossEur, f, whole);
          const lotResult = proceedsPerShare * take - taxCost;
          // Si se vuelve a comprar, esta venta no es definitiva: la pérdida aplazada que trae el lote sigue aplazada entera,
          // aunque el lote gane por sí mismo (esa ganancia sí se declara). Manual de Renta 2025 de la AEAT, cap. 11: se imputa
          // al transmitir «de forma definitiva», sin nuevas compras en los dos meses anteriores o posteriores.
          // Un céntimo es el redondeo del coste de un lote vendido al precio de compra: no pierde y no cuenta sus acciones.
          const lost = cents(released + Math.max(0, -(lotResult + released)));
          const lotLoss = lost > 0.01 ? lost : 0;
          if (lotLoss > 0) {
            lossShares += take;
            lossEur += lotLoss;
          }
          sale.costEur += cost;
          sale.taxCostEur += taxCost;
          sale.releasedLossEur += released;
          sale.matches.push({ lotId: lot.id, buyDate: lot.date, shares: take, costEur: cost, taxCostEur: taxCost, lossEur: lotLoss });
          lot.matches.push({ saleId: op.id, date: op.date, shares: take, costEur: cost, proceedsEur: want ? cents((op.amountEur * take) / want) : 0 });
          for (const count of [washUsed, scripShares]) {
            const n = count.get(lot);
            if (n) count.set(lot, n * (1 - f));
          }
          lot.shares -= take;
          lot.costEur = cents(lot.costEur - cost);
          if (lot.costNative != null) lot.costNative *= 1 - f;
          lot.taxCostEur = cents(lot.taxCostEur - taxCost);
          lot.deferredLossEur = cents(lot.deferredLossEur - released);
          left -= take;
          if (lot.shares <= EPS) {
            lot.shares = 0;
            t.closedLots.push(t.openLots.shift()!);
          }
        }
        sale.costEur = cents(sale.costEur);
        sale.taxCostEur = cents(sale.taxCostEur);
        sale.releasedLossEur = cents(sale.releasedLossEur);
        sale.gainEur = cents(sale.proceedsEur - sale.costEur);
        sale.taxGainEur = cents(sale.proceedsEur - sale.taxCostEur);
        sale.computableEur = sale.taxGainEur;
        // Regla de recompra: compras del mismo valor en los 2 meses (12 si es un fondo) anteriores que siguen en cartera…
        //
        // Se mira lote a lote, no el neto de la venta: la regla solo afecta a las pérdidas (art. 33.5.f), y una venta
        // que junta lotes con ganancia y con pérdida tiene pérdidas aunque en total gane. Así lo trata la DGT en la
        // consulta vinculante V0279-25 (13-3-2025): una venta de todas las acciones «con beneficio total» pero con
        // pérdidas en cuatro de sus lotes, seguida de recompras en dos meses, no puede computar «estas pérdidas»
        // hasta la venta definitiva. La recompra cubre como mucho las acciones de los lotes con pérdida, y cada
        // acción recomprada aplaza la pérdida media por acción de esos lotes. Ni la ley ni la DGT dicen a qué lote va
        // una recompra parcial cuando los lotes con pérdida pierden distinto: el reparto medio es el neutro (no
        // elige el más favorable) y, si todos los lotes pierden, da lo mismo que antes.
        lossEur = cents(lossEur);
        if (lossEur > 0.005 && lossShares > EPS) {
          let lossLeft = lossEur;
          let unassigned = lossShares;
          const from = addMonths(op.date, -st.repurchaseMonths);
          // Con una sola compra en el plazo y nada al empezarlo, lo que queda de ella no es recompra (ver arriba).
          const priorCount = !soleEarlierPurchase(st, op.date);
          for (const lot of priorCount ? t.openLots : []) {
            if (unassigned <= EPS) break;
            if (lot.date < from || lot.sharesBought <= 0) continue;
            const take = Math.min(unassigned, washFree(lot));
            if (take <= EPS) continue;
            washUsed.set(lot, (washUsed.get(lot) ?? 0) + take);
            const amount = lossPart(lossLeft, take, unassigned);
            lossLeft = cents(lossLeft - amount);
            lot.taxCostEur += amount;
            lot.deferredLossEur += amount;
            sale.deferredLossEur += amount;
            sale.deferredBy.push(lot.id);
            unassigned -= take;
          }
          sale.deferredLossEur = cents(sale.deferredLossEur);
          sale.computableEur = cents(sale.taxGainEur + sale.deferredLossEur);
          // …y las que se compren en el mismo plazo siguiente.
          if (unassigned > EPS) st.pending.push({ saleId: op.id, until: addMonths(op.date, st.repurchaseMonths), lossLeft, sharesLeft: unassigned });
        }
        t.realizedEur += sale.gainEur;
        t.soldShares += want;
        t.sharesByBroker[bk] = (t.sharesByBroker[bk] ?? 0) - want;
        t.sales.push(sale);
        sales.push(sale);
        break;
      }

      default: {
        if (!isIncome(op.type)) break;
        const fx = op.fxRate || 1;
        const feesEur = cents(op.fees / fx);
        const base = cents(op.amountEur - feesEur);
        const item: IncomeItem = {
          id: op.id,
          ticker: op.ticker,
          isin: t.isin,
          date: op.date,
          year: +op.date.slice(0, 4),
          type: op.type,
          broker: op.broker,
          grossEur: op.amountEur,
          feesEur,
          withholdingEs: op.withholdingEs,
          withholdingForeign: op.withholdingForeign,
          econEur: cents(base - (op.withholdingForeign ?? 0)),
          rcmEur: 0,
          gainEur: 0,
          costReductionEur: 0,
          source: op.source,
        };
        if (op.type === 'dividend' || op.type === 'attendance_premium') {
          item.rcmEur = base;
          t.dividendsEur += item.econEur;
        } else if (op.type === 'issue_premium') {
          const excess = reduceTaxCost(t, base);
          item.costReductionEur = cents(base - excess);
          item.rcmEur = excess;
          t.otherIncomeEur += item.econEur;
        } else if (op.type === 'rights_sale') {
          if (op.date >= RIGHTS_GAIN_FROM || base < 0) item.gainEur = base;
          else {
            const excess = reduceTaxCost(t, base);
            item.costReductionEur = cents(base - excess);
            item.gainEur = excess;
          }
          t.otherIncomeEur += item.econEur;
        }
        t.incomeSinceOpenEur += item.econEur;
        t.income.push(item);
        income.push(item);
      }
    }
    if (op.type === 'buy') st.buyDates.push(op.date);
    const left = held(t);
    st.heldAfter.push({ date: op.date, shares: left });
    // Sin nada en cartera, ningún bróker tiene nada: lo vendido sin bróker o desde otro no pasa a la compra siguiente.
    if (left <= EPS) t.sharesByBroker = {};
  }

  const tickers = [...states.values()].map(({ t }) => {
    t.shares = held(t);
    if (t.shares <= EPS) {
      t.shares = 0;
      t.cycleStart = null;
    }
    t.costEur = cents(t.openLots.reduce((s, l) => s + l.costEur, 0));
    t.taxCostEur = cents(t.openLots.reduce((s, l) => s + l.taxCostEur, 0));
    // Sumas de importes con céntimos: sin el ruido de la coma flotante.
    for (const k of ['boughtEur', 'investedEur', 'realizedEur', 'dividendsEur', 'otherIncomeEur', 'incomeSinceOpenEur'] as const) t[k] = cents(t[k]);
    for (const k of Object.keys(t.sharesByBroker)) if (Math.abs(t.sharesByBroker[k]!) < EPS) delete t.sharesByBroker[k];
    t.members.sort();
    return t;
  });
  const inTransit = [...transfers.values()].filter((transfer) => !transfer.received).map(({ operation, lots }) => ({
    ticker: operation.ticker, amountEur: operation.amountEur, costEur: lots.reduce((n, lot) => n + lot.costEur, 0) }));
  const cashFlows = operations.filter((o) => o.type === 'buy' || o.type === 'sell')
    .map((o) => ({ date: o.date, amount: o.type === 'buy' ? -o.amountEur : o.amountEur }));
  cashFlows.push(...income.map((i) => ({ date: i.date, amount: i.econEur })));
  const byTicker = new Map(tickers.flatMap((t) => [[t.ticker, t] as const, ...t.members.map((m) => [m, t] as const)]));
  return { tickers, byTicker, sales, income, issues, cashFlows, inTransit, ...transitTotals(inTransit) };
}

const transitTotals = (inTransit: Ledger['inTransit']) => ({
  inTransitEur: cents(inTransit.reduce((sum, x) => sum + x.amountEur, 0)),
  inTransitCostEur: cents(inTransit.reduce((sum, x) => sum + x.costEur, 0)),
});

/**
 * El libro con solo algunas posiciones, ya calculadas. No se rehace con menos operaciones: una posición que llegó por
 * traspaso o que junta dos bolsas necesita las de otros tickers. El traspaso con la otra mitad fuera cuenta como compra
 * o venta en la TIR, igual que en el histórico del servidor.
 */
export function pickPositions(ledger: Ledger, operations: readonly Operation[], keep: (t: TickerLedger) => boolean): { ledger: Ledger; operations: Operation[] } {
  const kept = new Set(ledger.tickers.filter(keep));
  const has = (x: { ticker: string }) => kept.has(ledger.byTicker.get(x.ticker)!);
  const ops = operations.filter(has);
  const halves = new Map<string, number>();
  for (const o of ops) if (o.transferRef) halves.set(o.transferRef, (halves.get(o.transferRef) ?? 0) + 1);
  const crosses = (o: Operation) => o.transferRef != null && halves.get(o.transferRef) === 1
    && operations.some((x) => x !== o && x.transferRef === o.transferRef);
  const income = ledger.income.filter(has);
  const cashFlows = ops.flatMap((o) => {
    if (o.type === 'buy' || (o.type === 'transfer_in' && crosses(o))) return [{ date: o.date, amount: -o.amountEur }];
    if (o.type === 'sell' || (o.type === 'transfer_out' && crosses(o))) return [{ date: o.date, amount: o.amountEur }];
    return [];
  });
  cashFlows.push(...income.map((i) => ({ date: i.date, amount: i.econEur })));
  const inTransit = ledger.inTransit.filter(has);
  return { operations: ops, ledger: { ...ledger, cashFlows, inTransit, ...transitTotals(inTransit), income,
    tickers: ledger.tickers.filter((t) => kept.has(t)), byTicker: new Map([...ledger.byTicker].filter(([, t]) => kept.has(t))),
    sales: ledger.sales.filter(has), issues: ledger.issues.filter(has) } };
}
