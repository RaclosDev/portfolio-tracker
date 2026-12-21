import type { Bands, Colors, NotificationSettings, Settings, StatusNames, TagNames } from './schemas.ts';

/*
 * Constantes y valores por defecto de los ajustes, sin zod: la app los usa al arrancar y así zod
 * (que solo hace falta al validar formularios e importaciones) no entra en la carga inicial.
 * schemas.test.ts comprueba que los valores por defecto coinciden con los de los esquemas.
 */

export const MAX_BUY_LEVELS = 3;

/** Colores configurables de la interfaz. El orden y los grupos son los del formulario de Ajustes. */
export const COLOR_DEFS = [
  { key: 'reached', label: 'En zona de compra', group: 'Estados', default: '#00ff5e' },
  { key: 'veryNear', label: 'Muy cerca', group: 'Estados', default: '#00ff5e' },
  { key: 'near', label: 'Cerca', group: 'Estados', default: '#ffcb13' },
  { key: 'far', label: 'Lejos', group: 'Estados', default: '#ff0000' },
  { key: 'veryFar', label: 'Muy lejos', group: 'Estados', default: '#000000' },
  { key: 'sell', label: 'En zona de venta', group: 'Estados', default: '#ff7a00' },
  { key: 'equity', label: 'Acción', group: 'Etiquetas', default: '#64748b' },
  { key: 'etf', label: 'ETF', group: 'Etiquetas', default: '#64748b' },
  { key: 'base', label: 'Divisa base', group: 'Etiquetas', default: '#64748b' },
  { key: 'fx', label: 'Otra divisa (USD…)', group: 'Etiquetas', default: '#0284c7' },
  { key: 'order', label: 'Orden activa', group: 'Etiquetas', default: '#001eff' },
  { key: 'expired', label: 'Orden caducada', group: 'Etiquetas', default: '#ff0000' },
  { key: 'muted', label: 'Sin avisos', group: 'Etiquetas', default: '#a1a1aa' },
  { key: 'up', label: 'Sube en el día / potencial', group: 'Tabla', default: '#00ff1e' },
  { key: 'down', label: 'Baja en el día', group: 'Tabla', default: '#ff0000' },
  { key: 'broker', label: 'Objetivo bróker', group: 'Objetivos', default: '#7c3aed' },
  { key: 'consensus', label: 'Consenso analistas', group: 'Objetivos', default: '#2563eb' },
] as const;

export type ColorKey = (typeof COLOR_DEFS)[number]['key'];

/**
 * Tramos según lo que le falta al precio hasta un nivel (caer, en la compra; subir, en la venta):
 * en zona (ya ha llegado) · muy cerca (0–veryNear %) · cerca (–near %) · lejos (–far %) · muy lejos.
 */
export const STATUS_DEFS = [
  { key: 'reached', name: 'En zona' },
  { key: 'veryNear', name: 'Muy cerca' },
  { key: 'near', name: 'Cerca' },
  { key: 'far', name: 'Lejos' },
  { key: 'veryFar', name: 'Muy lejos' },
] as const;

export type StatusKey = (typeof STATUS_DEFS)[number]['key'];

/** Etiquetas de las filas con nombre editable (las de divisa muestran el código: EUR, USD…). */
export const TAG_DEFS = [
  { key: 'equity', name: 'ACC' },
  { key: 'etf', name: 'ETF' },
  { key: 'muted', name: 'Sin avisos' },
] as const;

export type TagKey = (typeof TAG_DEFS)[number]['key'];

/**
 * Ajustes guardados antes de los cinco tramos (umbrales «cerca 5 % / lejos 15 %»):
 * se descartan los colores de los estados antiguos para que entren los nuevos por defecto.
 */
export function upgradeSettings(raw: unknown): unknown {
  if (!raw || typeof raw !== 'object' || 'bands' in raw || !('colors' in raw)) return raw;
  const old = raw as Record<string, unknown>;
  const colors = { ...(old.colors as Record<string, unknown>) };
  for (const k of ['reached', 'near', 'far', 'veryFar']) delete colors[k];
  return { ...old, colors };
}

/** Intervalos intradía del gráfico de velas, con sus minutos. */
export const INTRADAY_MINUTES = { '1m': 1, '5m': 5, '15m': 15, '30m': 30, '1h': 60, '4h': 240 } as const;

export type IntradayInterval = keyof typeof INTRADAY_MINUTES;

export const INTRADAY_INTERVALS = Object.keys(INTRADAY_MINUTES) as [IntradayInterval, ...IntradayInterval[]];

/** Puntos que lleva cada tipo de dibujo. */
/** Puntos de cada dibujo; 0 = los que se hagan (pincel y trayectoria, de 2 a MAX_FREE_POINTS). */
export const DRAWING_POINTS = {
  hline: 1, hray: 1, vline: 1, text: 1, cross: 1, pricelabel: 1, flag: 1, note: 1,
  trend: 2, ray: 2, extended: 2, fib: 2, rect: 2, arrow: 2, info: 2, regression: 2, fibtime: 2, fibfan: 2,
  gannbox: 2, gannfan: 2, gannsquare: 2, anchoredtext: 1, comment: 1, signpost: 1, pricenote: 2, pricerange: 2, daterange: 2, datepricerange: 2, circle: 2, ellipse: 2, callout: 2,
  channel: 3, long: 3, short: 3, pitchfork: 3, fibext: 3, fibchannel: 3, triangle: 3,
  abcd: 4, xabcd: 5, elliott: 6, hs: 7,
  cypher: 5, threedrives: 7, trianglepat: 4, elliottabc: 4, arc: 3, curve: 3, rotrect: 3, emoji: 1,
  brush: 0, path: 0,
} as const;
export const MAX_FREE_POINTS = 400;

export const DEFAULT_COLORS = Object.fromEntries(COLOR_DEFS.map((c) => [c.key, c.default])) as Colors;

export const DEFAULT_NOTIFICATIONS: NotificationSettings = {
  enabled: true,
  reached: true,
  near: true,
  orders: true,
  skipWeekends: true,
  quietHours: true,
  quietFrom: '22:00',
  quietTo: '08:00',
  dailySummary: true,
  dailySummaryAt: '09:15',
  sellReached: null,
  sellNear: null,
  sellOrders: null,
};

export const DEFAULT_BANDS: Bands = { veryNear: 5, near: 10, far: 20 };

export const DEFAULT_STATUS_NAMES = Object.fromEntries(STATUS_DEFS.map((s) => [s.key, s.name])) as StatusNames;

export const DEFAULT_TAG_NAMES = Object.fromEntries(TAG_DEFS.map((t) => [t.key, t.name])) as TagNames;

export const DEFAULT_SETTINGS: Settings = {
  baseCurrency: 'EUR',
  defaultInvest: 2500,
  bands: DEFAULT_BANDS,
  statusNames: DEFAULT_STATUS_NAMES,
  tagNames: DEFAULT_TAG_NAMES,
  blinkReached: true,
  refreshSeconds: 60,
  colors: DEFAULT_COLORS,
  skin: 'classic',
  theme: 'system',
  appIcon: 'ink',
  density: 'normal',
  fontSize: 'normal',
  hiddenColumns: [],
  extraColumns: [],
  notifications: DEFAULT_NOTIFICATIONS,
  priceAlerts: [],
};
