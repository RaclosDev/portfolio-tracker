import { HIDDEN, isPrivate } from './privacy.ts';

const LOCALE = 'es-ES';

const cache = new Map<string, Intl.NumberFormat>();
function nf(key: string, opts: Intl.NumberFormatOptions) {
  let f = cache.get(key);
  // En es-ES Intl no agrupa los números de 4 cifras (1000 en vez de 1.000): forzamos el punto de miles siempre.
  if (!f) cache.set(key, (f = new Intl.NumberFormat(LOCALE, { useGrouping: 'always' as unknown as boolean, ...opts })));
  return f;
}

/** Marca de dato vacío en tablas (guion corto). */
const DASH = '–';

/**
 * Decimales que trae un número (máx. 6): 20.345 → 3. Antes se queda en 7 cifras significativas, las que guarda
 * un float de 32 bits: Yahoo da 22.790000915527344 por 22.79 y no son seis decimales. En precios ínfimos (criptos),
 * los que den tres cifras: 0,0000111 y no 0,000011.
 */
export const decimals = (v: number) => {
  const abs = Math.abs(v);
  const max = abs > 0 && abs < 0.001 ? Math.min(12, 2 - Math.floor(Math.log10(abs))) : 6;
  return Number(v.toPrecision(7)).toFixed(max).replace(/\.?0+$/, '').split('.')[1]?.length ?? 0;
};

/**
 * Precio con decimales adaptados a su magnitud (2,485 vs 276,47). Con `currency` (la de la cotización)
 * añade su símbolo: 276,47 $, 2,485 €. Las libras en peniques (GBp) llevan «p».
 * Nunca redondea: si el precio trae más decimales (20,345 · 1,2345), se muestran todos (hasta 6, o tres cifras en los ínfimos, para no enseñar ruido de coma flotante).
 */
/**
 * Precio calculado (medio de compra, coste por lote): redondeado como una cotización, 3 decimales
 * por debajo de 10 y 2 por encima (tres cifras si no llega a un céntimo). `price` enseñaría todos los decimales de la división (6,828444 €).
 */
export function avgPrice(v: number | null | undefined, currency?: string | null) {
  if (v == null) return DASH;
  const abs = Math.abs(v);
  return price(Number(abs < 0.01 ? v.toPrecision(3) : v.toFixed(abs < 10 ? 3 : 2)), currency);
}

export function price(v: number | null | undefined, currency?: string | null) {
  if (v == null) return DASH;
  const digits = Math.max(Math.abs(v) < 10 ? 3 : 2, decimals(v));
  const opts = { minimumFractionDigits: 2, maximumFractionDigits: digits };
  if (!currency) return nf(`p${digits}`, opts).format(v);
  if (currency === 'GBp') return `${nf(`p${digits}`, opts).format(v)} p`;
  try {
    return nf(`p${digits}${currency}`, { ...opts, style: 'currency', currency, currencyDisplay: 'narrowSymbol' }).format(v);
  } catch {
    return `${nf(`p${digits}`, opts).format(v)} ${currency}`;
  }
}

/** Importe redondeado, con el símbolo corto ($ y no US$), como en los precios. */
export function money(v: number | null | undefined, currency = 'EUR', digits = 0) {
  if (v == null) return DASH;
  if (isPrivate()) return HIDDEN; // modo privado: tus importes no se ven
  const cur = currency === 'GBp' ? 'GBP' : currency;
  try {
    return nf(`m${cur}${digits}`, {
      style: 'currency',
      currency: cur,
      currencyDisplay: 'narrowSymbol',
      minimumFractionDigits: digits,
      maximumFractionDigits: digits,
    }).format(currency === 'GBp' ? v / 100 : v);
  } catch {
    return `${num(v, digits)} ${currency}`;
  }
}

/**
 * Importe en euros para sitios estrechos: sin céntimos desde `cents` y abreviado desde el millón (2,79 M€). El exacto
 * va en la ficha.
 */
export function shortMoney(v: number | null | undefined, { cents = 10_000 }: { cents?: number } = {}) {
  if (v == null) return DASH;
  if (isPrivate()) return HIDDEN;
  if (Math.round(Math.abs(v)) < 1_000_000) return money(v, 'EUR', Math.abs(v) < cents ? 2 : 0);
  return nf('mM', { style: 'currency', currency: 'EUR', notation: 'compact', maximumFractionDigits: 2 }).format(v).replace(/\s€$/, '€');
}

export function num(v: number | null | undefined, digits = 0) {
  if (v == null) return DASH;
  return nf(`n${digits}`, { minimumFractionDigits: digits, maximumFractionDigits: digits }).format(v);
}

/** «1 operación», «1.204 operaciones». */
export const count = (n: number, one: string, many: string) => `${num(n)} ${n === 1 ? one : many}`;

/** Porcentaje con signo: +12,3 % / −4,1 % */
export function pct(v: number | null | undefined, digits = 1) {
  if (v == null) return DASH;
  return nf(`pc${digits}`, {
    style: 'percent',
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
    signDisplay: 'exceptZero',
  }).format(v);
}

/** Porcentaje sin signo, para pesos y repartos: 12,3 % */
export const share = (v: number | null | undefined, digits = 1) => pct(v, digits).replace('+', '');

export function shortDate(iso: string | null | undefined) {
  if (!iso) return DASH;
  const [y, m, d] = iso.slice(0, 10).split('-');
  return `${d}/${m}/${y!.slice(2)}`;
}

/**
 * Fecha del consenso de analistas si es de hace más de dos días. Se renueva cada 12 h, así que uno más viejo es el
 * último que se pudo conseguir (Yahoo limita las consultas) y conviene saber de cuándo es. null si está al día.
 */
export function consensusDate(fetchedAt: string | null | undefined, now = Date.now()) {
  const at = fetchedAt ? Date.parse(fetchedAt) : NaN;
  return now - at > 2 * 24 * 60 * 60 * 1000 ? `dato del ${shortDate(fetchedAt)}` : null;
}

export function timeAgo(iso: string | null | undefined, now = Date.now()) {
  if (!iso) return DASH;
  const s = Math.max(0, Math.round((now - Date.parse(iso)) / 1000));
  if (s < 60) return `hace ${s} s`;
  const m = Math.round(s / 60);
  if (m < 60) return `hace ${m} min`;
  const h = Math.round(m / 60);
  if (h < 48) return `hace ${h} h`;
  return `hace ${Math.round(h / 24)} días`;
}

/**
 * Acepta "8,5", "8.5", "1.234,5" o "1,234.5". Devuelve null si está vacío o no es un número.
 * Con `thousandsDot` (ficheros de datos, no lo que se teclea), un punto seguido de tres cifras
 * justas es separador de miles: «1.500» es 1500 y «1.234.567» es 1234567. «0.500» sigue siendo 0,5.
 *
 * En lo tecleado, un solo punto es decimal aunque le sigan tres cifras: «1.500» es 1,5. El punto es la tecla
 * decimal del teclado numérico y de muchos teclados de móvil, y los precios y las participaciones llevan tres
 * decimales (2.485 €, 3.142 participaciones); leerlo como miles los multiplicaría por mil. «1.500» es ambiguo de
 * verdad y esta función no sabe qué campo lee: el formulario que acepte miles debe enseñar cómo se ha entendido
 * el número (como `understood` en ItemDialog) o pedir `thousandsDot` para sus importes en euros.
 */
export function parseDecimal(input: string, opts: { thousandsDot?: boolean } = {}): number | null {
  const t = input.trim().replace(/\s|€|\$/g, '');
  if (!t) return null;
  if (opts.thousandsDot && /^[+-]?[1-9]\d{0,2}(\.\d{3})+(,\d+)?$/.test(t)) return parseDecimal(t.replace(/\./g, ''));
  const lastComma = t.lastIndexOf(',');
  const lastDot = t.lastIndexOf('.');
  const normalized =
    lastComma > lastDot ? t.replace(/\./g, '').replace(',', '.') : t.replace(/,/g, '');
  const n = Number(normalized);
  return Number.isFinite(n) ? n : null;
}

/** Un importe de dinero (no un precio, una cantidad ni una comisión): «1.500» son mil quinientos. */
export const parseMoney = (input: string) => parseDecimal(input, { thousandsDot: true });

/** El primer texto escrito que no es un número mayor que cero («45,2 USD»), o null si todos valen o están vacíos. */
export function firstInvalidNumber(values: readonly string[]): string | null {
  return values.find((v) => v.trim() && !((parseDecimal(v) ?? 0) > 0)) ?? null;
}

/** Divisas que cotizan en centésimas (Londres en peniques, etc.). */
export const MINOR_CURRENCY: Record<string, string> = {
  GBp: 'Cotiza en peniques: 100 GBp = 1 £',
  GBX: 'Cotiza en peniques: 100 GBX = 1 £',
  ILA: 'Cotiza en agorot: 100 ILA = 1 ₪',
  ZAc: 'Cotiza en céntimos de rand: 100 ZAc = 1 R',
};

export const RECOMMENDATION_ES: Record<string, string> = {
  strong_buy: 'Compra fuerte',
  buy: 'Comprar',
  hold: 'Mantener',
  underperform: 'Infraponderar',
  sell: 'Vender',
  strong_sell: 'Venta fuerte',
};

/** Cifras grandes abreviadas: 195 mil M / 2,5 mil M / 840 M. */
export function compact(v: number | null | undefined, currency?: string | null) {
  if (v == null) return DASH;
  // Escala española: millones, miles de millones y billones (10^12).
  const [div, unit] = v >= 1e12 ? [1e12, 'B'] : v >= 1e9 ? [1e9, 'mil M'] : v >= 1e6 ? [1e6, 'M'] : [1, ''];
  const txt = `${num(v / div, v / div < 100 ? 1 : 0)}${unit ? ` ${unit}` : ''}`;
  return currency ? `${txt} ${currency}` : txt;
}

/** Días naturales desde hoy hasta una fecha AAAA-MM-DD (negativo si ya pasó). */
export function daysUntil(iso: string | null | undefined, today = new Date()) {
  if (!iso) return null;
  const t = Date.UTC(today.getFullYear(), today.getMonth(), today.getDate());
  return Math.round((Date.parse(iso.slice(0, 10)) - t) / 86_400_000);
}

/** ¿Se escribe entero con `d` decimales? Lo que sale de una división (22,2222…) o el ruido de una suma, no. */
const exact = (v: number, d: number) => Math.abs(v - Number(v.toFixed(d))) < 1e-11;

/** Acciones o participaciones: 100 · 12,3456. Con siete u ocho decimales (Bitcoin, un fondo), enteras: 0,05123456. */
export function qty(v: number | null | undefined) {
  if (v != null && isPrivate()) return HIDDEN; // modo privado: cuántas acciones tienes tampoco
  if (v == null) return DASH;
  return num(v, exact(v, 8) && !exact(v, 6) ? (exact(v, 7) ? 7 : 8) : decimals(v));
}
