import { instrumentInputSchema, operationInputSchema } from './cartera/schemas.ts';
import {
  COLOR_DEFS, DEFAULT_BANDS, DEFAULT_COLORS, DEFAULT_NOTIFICATIONS, DEFAULT_STATUS_NAMES, DEFAULT_TAG_NAMES, DRAWING_POINTS, MAX_FREE_POINTS,
  MAX_BUY_LEVELS, STATUS_DEFS, TAG_DEFS, upgradeSettings, type ColorKey, type StatusKey, type TagKey,
} from './defaults.ts';
import { z } from './zod.ts';

const price = z.number().positive().finite();
const isoDate = z.string().regex(/^\d{4}-\d{2}-\d{2}$/, 'Fecha AAAA-MM-DD');
const mutedSchema = z.union([isoDate, z.literal('always')]);

export const itemInputSchema = z.object({
  listId: z.number().int().positive(),
  symbol: z
    .string()
    .trim()
    .min(1)
    .max(32)
    .transform((s) => s.toUpperCase()),
  /** Ticker con el que se enseña (SEC0); si falta, se saca del símbolo de cotización. */
  ticker: z.string().trim().max(32).transform((s) => s.toUpperCase() || null).nullable().default(null),
  isin: z.string().trim().max(12).transform((s) => s.toUpperCase() || null).nullable().default(null),
  name: z.string().trim().max(120).nullable().default(null),
  buyPrices: z.array(price).max(MAX_BUY_LEVELS).default([]),
  brokerTarget: price.nullable().default(null),
  brokerName: z.string().trim().max(40).nullable().default(null),
  investAmount: price.nullable().default(null),
  sharesOverride: z.number().int().positive().nullable().default(null),
  orderActive: z.boolean().default(false),
  orderPrice: price.nullable().default(null),
  orderUntil: isoDate.nullable().default(null),
  /** Precios de venta (venta 1, 2, 3): en zona cuando la cotización sube hasta ellos. */
  sellPrices: z.array(price).max(MAX_BUY_LEVELS).default([]),
  /** Orden de venta en el bróker, aparte de la de compra. */
  sellOrderActive: z.boolean().default(false),
  sellOrderPrice: price.nullable().default(null),
  sellOrderUntil: isoDate.nullable().default(null),
  notes: z.string().max(2000).nullable().default(null),
  /** Avisos silenciados hasta esta fecha (incluida) o 'always'. */
  mutedUntil: mutedSchema.nullable().default(null),
});
export type ItemInput = z.input<typeof itemInputSchema>;
export type ItemData = z.output<typeof itemInputSchema>;

/** Para PATCH: sin valores por defecto, solo los campos enviados. */
export const itemPatchSchema = z.object({
  listId: z.number().int().positive(),
  symbol: z
    .string()
    .trim()
    .min(1)
    .max(32)
    .transform((s) => s.toUpperCase()),
  ticker: itemInputSchema.shape.ticker.removeDefault(),
  isin: itemInputSchema.shape.isin.removeDefault(),
  name: z.string().trim().max(120).nullable(),
  buyPrices: z.array(price).max(MAX_BUY_LEVELS),
  brokerTarget: price.nullable(),
  brokerName: z.string().trim().max(40).nullable(),
  investAmount: price.nullable(),
  sharesOverride: z.number().int().positive().nullable(),
  orderActive: z.boolean(),
  orderPrice: price.nullable(),
  orderUntil: isoDate.nullable(),
  sellPrices: z.array(price).max(MAX_BUY_LEVELS),
  sellOrderActive: z.boolean(),
  sellOrderPrice: price.nullable(),
  sellOrderUntil: isoDate.nullable(),
  notes: z.string().max(2000).nullable(),
  mutedUntil: mutedSchema.nullable(),
}).partial();
export type ItemPatch = z.input<typeof itemPatchSchema>;

/** Fila importada desde Excel/CSV: solo los campos que traía el fichero (el resto no se toca). */
export const importRowSchema = itemPatchSchema.omit({ listId: true }).extend({ symbol: itemInputSchema.shape.symbol });
export type ImportRow = z.input<typeof importRowSchema>;
export const importRequestSchema = z.object({ items: z.array(importRowSchema).min(1).max(1000) });

export const listInputSchema = z.object({ name: z.string().trim().min(1).max(60) });

const hexColor = z.string().regex(/^#[0-9a-f]{6}$/i, 'Color #RRGGBB');
export const colorsSchema = z.object(
  Object.fromEntries(COLOR_DEFS.map((c) => [c.key, hexColor.default(c.default)])) as {
    [K in ColorKey]: z.ZodDefault<typeof hexColor>;
  },
);
export type Colors = z.output<typeof colorsSchema>;

const hhmm = z.string().regex(/^\d{2}:\d{2}$/, 'Hora HH:MM');

/** Avisos que manda el servidor (a todos los dispositivos con las notificaciones activadas). */
export const notificationSettingsSchema = z.object({
  enabled: z.boolean().default(true),
  reached: z.boolean().default(true),
  near: z.boolean().default(true),
  orders: z.boolean().default(true),
  /** No comprobar sábados y domingos (las bolsas están cerradas). */
  skipWeekends: z.boolean().default(true),
  /** Sin avisos entre quietFrom y quietTo (hora de España). */
  quietHours: z.boolean().default(true),
  quietFrom: hhmm.default('22:00'),
  quietTo: hhmm.default('08:00'),
  /** Un aviso con el resumen del día a esta hora. */
  dailySummary: z.boolean().default(true),
  dailySummaryAt: hhmm.default('09:15'),
  /** Los mismos tres, para la venta. Null: lo que diga la compra (ajustes de antes de separarlos). */
  sellReached: z.boolean().nullable().default(null),
  sellNear: z.boolean().nullable().default(null),
  sellOrders: z.boolean().nullable().default(null),
});
export type NotificationSettings = z.output<typeof notificationSettingsSchema>;

const bandPct = z.number().min(0).max(100);
export const bandsSchema = z.object({
  veryNear: bandPct.default(5),
  near: bandPct.default(10),
  far: bandPct.default(20),
});
export type Bands = z.output<typeof bandsSchema>;

export const statusNamesSchema = z.object(
  Object.fromEntries(STATUS_DEFS.map((s) => [s.key, z.string().trim().min(1).max(24).catch(s.name)])) as {
    [K in StatusKey]: z.ZodCatch<z.ZodString>;
  },
);
export type StatusNames = z.output<typeof statusNamesSchema>;

export const tagNamesSchema = z.object(
  Object.fromEntries(TAG_DEFS.map((t) => [t.key, z.string().trim().min(1).max(16).catch(t.name)])) as {
    [K in TagKey]: z.ZodCatch<z.ZodString>;
  },
);
export type TagNames = z.output<typeof tagNamesSchema>;

export const settingsSchema = z.object({
  baseCurrency: z.string().length(3).default('EUR'),
  defaultInvest: price.default(2500),
  /** Límites (% que le falta caer) de cada tramo; por encima de `far`, "muy lejos". */
  bands: bandsSchema.default(DEFAULT_BANDS),
  /** Nombre que se muestra para cada estado. */
  statusNames: statusNamesSchema.default(DEFAULT_STATUS_NAMES),
  /** Nombre de las etiquetas de tipo (ACC, ETF) y de «Sin avisos». */
  tagNames: tagNamesSchema.default(DEFAULT_TAG_NAMES),
  /** Hacer parpadear los valores en zona de compra. */
  blinkReached: z.boolean().default(true),
  refreshSeconds: z.number().int().min(15).max(3600).default(60),
  colors: colorsSchema.default(DEFAULT_COLORS),
  theme: z.enum(['system', 'light', 'dark']).default('system'),
  /** Icono de la pestaña y de «Añadir a pantalla de inicio» (el de la app instalada es siempre el de serie). */
  density: z.enum(['compact', 'normal', 'comfortable']).default('normal'),
  fontSize: z.enum(['small', 'normal', 'large', 'xlarge']).default('normal'),
  /** Columnas ocultas de la tabla (ids). */
  hiddenColumns: z.array(z.string().max(30)).max(30).default([]),
  /** Columnas opcionales activadas (datos fundamentales y fechas clave). */
  extraColumns: z.array(z.string().max(30)).max(30).default([]),
  notifications: notificationSettingsSchema.default(DEFAULT_NOTIFICATIONS),
  /** Avisos de precio libres (los vigila el servidor). */
  priceAlerts: z
    .array(
      z.object({
        id: z.string().min(1).max(40),
        symbol: z.string().min(1).max(32),
        name: z.string().max(120).nullable().optional(),
        op: z.enum(['above', 'below']),
        /** Precio del aviso; en los de indicador con nivel, el nivel (puede ser 0 o negativo: MACD). */
        price: z.number().finite(),
        createdAt: z.string().max(40).nullable().optional(),
        note: z.string().max(80).nullable().optional(),
        /** De precio (sin él), al cruzar una línea de tendencia o un indicador. */
        kind: z.enum(['price', 'line', 'indicator']).nullable().optional(),
        line: z
          .object({
            t1: z.string().regex(/^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}Z)?$/),
            p1: z.number().finite(),
            t2: z.string().regex(/^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}Z)?$/),
            p2: z.number().finite(),
            /** Minutos de la vela del gráfico intradía donde se dibujó: la línea avanza por velas. */
            step: z.number().int().min(1).max(1440).nullable().optional(),
            /** Con horario ampliado, velas de fuera de la sesión que pasan entre una y la siguiente. */
            ext: z.number().int().min(0).max(1440).nullable().optional(),
            /** Las velas de cada sesión en su gráfico: por tramos seguidos, el minuto en que empieza cada uno (en `tz`) y cuántas son. */
            grid: z
              .object({ tz: z.string().max(40), slots: z.array(z.number().int().min(0).max(1440)).min(2).max(1440) })
              .nullable()
              .optional(),
            /** En velas de varios días o semanas, las sesiones de cada una: la línea avanza al empezar la vela, contando desde `t2`. */
            every: z.number().int().min(2).max(1000).nullable().optional(),
            /** Dibujada con escala logarítmica: es recta en logaritmos. */
            log: z.boolean().nullable().optional(),
          })
          .nullable()
          .optional(),
        ind: z
          .object({
            kind: z.enum(['sma', 'ema', 'wma', 'rsi', 'macd', 'bb']),
            params: z.record(z.string().max(12), z.number().finite()).optional(),
            line: z.enum(['v', 'ma', 'macd', 'signal', 'hist', 'upper', 'mid', 'lower']),
            target: z.enum(['price', 'level', 'line']),
            label: z.string().max(40).nullable().optional(),
            /** Con target «line»: la otra línea (del mismo indicador o de otro) que tiene que cruzar. */
            other: z
              .object({
                kind: z.enum(['sma', 'ema', 'wma', 'rsi', 'macd', 'bb']),
                params: z.record(z.string().max(12), z.number().finite()).optional(),
                line: z.enum(['v', 'ma', 'macd', 'signal', 'hist', 'upper', 'mid', 'lower']),
                label: z.string().max(40).nullable().optional(),
              })
              .nullable()
              .optional(),
          })
          .nullable()
          .optional(),
      }).refine((a) => (a.kind ?? 'price') !== 'price' || a.price > 0, { message: 'el precio debe ser positivo', path: ['price'] }),
    )
    .max(100)
    .default([]),
});
export type Settings = z.output<typeof settingsSchema>;

/**
 * Para PUT y copias: solo los campos enviados. `settingsSchema.partial()` no sirve: sigue aplicando
 * los valores por defecto, y un cambio parcial restablecería el resto de ajustes.
 */
export const settingsPatchSchema = z.object(
  Object.fromEntries(Object.entries(settingsSchema.shape).map(([k, field]) => [k, field.unwrap().optional()])),
) as unknown as z.ZodType<Partial<Settings>>;

export const backupSchema = z.object({
  version: z.literal(1),
  exportedAt: z.string().optional(),
  settings: z.preprocess(upgradeSettings, settingsPatchSchema).optional(),
  lists: z.array(
    z.object({
      name: z.string().min(1),
      items: z.array(itemInputSchema.omit({ listId: true })),
    }),
  ),
  /** Cartera: valores y registro de operaciones (las copias antiguas no la traen y no la borran). */
  portfolio: z
    .object({ instruments: z.array(instrumentInputSchema), operations: z.array(operationInputSchema) })
    .optional(),
  /** Formato antiguo de la cartera (posiciones con precio medio): se ignora. */
  positions: z.array(z.unknown()).optional(),
});
export type Backup = z.input<typeof backupSchema>;

/** Dibujos del gráfico de velas de un valor (se guardan todos juntos al cambiar uno). */
/** Fecha de sesión, o fecha y hora UTC (YYYY-MM-DDTHH:MMZ) si el punto se dibujó en un intervalo intradía. */
const chartPointSchema = z.object({ t: z.string().regex(/^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}Z)?$/), p: z.number().finite() });

const drawingTypes = Object.keys(DRAWING_POINTS) as [keyof typeof DRAWING_POINTS, ...(keyof typeof DRAWING_POINTS)[]];
/** Las líneas horizontales de antes guardaban `price` en vez de un punto. */
const upgradeDrawing = (v: unknown) => {
  if (v && typeof v === 'object' && 'price' in v && !('points' in v)) {
    const { price, ...rest } = v as Record<string, unknown>;
    return { ...rest, points: [{ t: '1970-01-01', p: price }] };
  }
  return v;
};
export const chartDrawingSchema = z.preprocess(
  upgradeDrawing,
  z
    .object({
      id: z.string().min(1).max(40),
      type: z.enum(drawingTypes),
      points: z.array(chartPointSchema).min(1).max(MAX_FREE_POINTS),
      color: z.string().regex(/^#[0-9a-f]{6}$/i).optional(),
      width: z.number().int().min(1).max(4).optional(),
      style: z.enum(['solid', 'dashed', 'dotted']).optional(),
      locked: z.boolean().optional(),
      text: z.string().max(200).optional(),
      levels: z.array(z.number().finite().min(-10).max(10)).max(24).optional(),
      hideOn: z.array(z.enum(['1m', '5m', '15m', '30m', '1h', '4h', 'D', 'W', 'M'])).max(9).optional(),
    })
    .refine((d) => (DRAWING_POINTS[d.type] === 0 ? d.points.length >= 2 : d.points.length === DRAWING_POINTS[d.type]), { message: 'Número de puntos incorrecto para el dibujo' }),
);
export const chartDrawingsSchema = z.array(chartDrawingSchema).max(200);
