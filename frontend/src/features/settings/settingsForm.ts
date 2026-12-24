import { DEFAULT_COLORS, DEFAULT_SETTINGS, DEFAULT_TAG_NAMES, type Settings } from '@/shared';
import type { SettingsPatch } from '../../api/client.ts';

const str = (n: number) => String(n).replace('.', ',');

/** Los ajustes guardados, como los enseña el formulario. */
export const toForm = (s: Settings) => ({
  invest: str(s.defaultInvest), baseCurrency: s.baseCurrency, refresh: String(s.refreshSeconds), bands: s.bands, names: s.statusNames,
  tagNames: s.tagNames ?? DEFAULT_TAG_NAMES, blink: s.blinkReached, theme: s.theme, density: s.density, fontSize: s.fontSize,
  hidden: s.hiddenColumns, extra: s.extraColumns ?? [], colors: { ...DEFAULT_COLORS, ...s.colors },
  notif: s.notifications ?? DEFAULT_SETTINGS.notifications,
});
export type SettingsForm = ReturnType<typeof toForm>;

const same = (a: unknown, b: unknown) => JSON.stringify(a) === JSON.stringify(b);
/** Lo de `value` que no está igual en `before`, clave a clave. */
const changes = (value: object, before: object) =>
  Object.fromEntries(Object.entries(value).filter(([k, v]) => !same(v, (before as Record<string, unknown>)[k])));

const sameSet = (a: string[], b: string[]) => a.length === b.length && a.every((x) => b.includes(x));
const SELL = { sellReached: 'reached', sellNear: 'near', sellOrders: 'orders' } as const;

/**
 * Lo que se ha tocado y ha vuelto a quedar como en `from`, tal cual estaba: las columnas en otro orden (son un conjunto,
 * la tabla tiene el suyo) y los avisos de venta que siguen al de compra (`null`) y se quedaron con su mismo valor.
 */
export function settleForm(form: SettingsForm, from: SettingsForm): SettingsForm {
  const notif = { ...form.notif };
  for (const [sell, buy] of Object.entries(SELL) as [keyof typeof SELL, 'reached' | 'near' | 'orders'][]) {
    if (from.notif[sell] == null && notif[sell] === notif[buy]) notif[sell] = from.notif[sell];
  }
  return {
    ...form, notif,
    hidden: sameSet(form.hidden, from.hidden) ? from.hidden : form.hidden,
    extra: sameSet(form.extra, from.extra) ? from.extra : form.extra,
  };
}

/** Han llegado otros ajustes (`to`) con el formulario abierto sobre `from`: lo escrito se queda y lo demás se pone al día. */
export function rebaseForm(form: SettingsForm, from: SettingsForm, to: SettingsForm): SettingsForm {
  const block = <K extends 'names' | 'tagNames' | 'colors' | 'notif'>(k: K) => ({ [k]: { ...to[k], ...changes(form[k], from[k]) } });
  return { ...to, ...changes(form, from), ...block('names'), ...block('tagNames'), ...block('colors'), ...block('notif') };
}

/** Bloques que el servidor mezcla clave a clave. Los umbrales van enteros: los tres tienen que ir en orden. */
const BLOCKS = new Set(['statusNames', 'tagNames', 'colors', 'notifications']);

/**
 * Solo lo que cambia respecto a lo guardado, también dentro de cada bloque: con el bloque entero se deshacía lo
 * cambiado mientras tanto en otro dispositivo.
 */
export function settingsPatch(next: Partial<Settings>, saved: Settings): SettingsPatch {
  const { tagNames, colors, notif: notifications } = toForm(saved);
  const before = { ...saved, tagNames, colors, notifications };
  return Object.fromEntries(Object.entries(changes(next, before))
    .map(([k, v]) => [k, BLOCKS.has(k) ? changes(v as object, before[k as 'colors']) : v])) as SettingsPatch;
}
