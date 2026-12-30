import type { ImportInstrument, Instrument } from '@/shared';
import { LS_IMPORT_LINKS } from '../../api/client.ts';

/** Lo vinculado a mano al importar: de cada valor del archivo, su identificador en la cartera. */
export type ImportLinks = Readonly<Record<string, string>>;

const all = (): Record<string, ImportLinks> => {
  try {
    const raw: unknown = JSON.parse(localStorage.getItem(LS_IMPORT_LINKS) ?? 'null');
    return raw && typeof raw === 'object' ? raw as Record<string, ImportLinks> : {};
  } catch { return {}; /* El navegador puede impedir el almacenamiento local. */ }
};
/** `source`: el formato del archivo y su bróker, que cada cuenta puede llamar de otra forma al mismo valor. */
export const readImportLinks = (source: string): ImportLinks => all()[source] ?? {};
export const saveImportLinks = (source: string, links: ImportLinks) =>
  localStorage.setItem(LS_IMPORT_LINKS, JSON.stringify({ ...all(), [source]: links }));

/** El cambio recordado de un valor del archivo; ninguno si el de la cartera ya no existe. */
export function linkedChange(links: ImportLinks, key: string, existing: readonly Instrument[]): Partial<ImportInstrument> | undefined {
  const ticker = Object.hasOwn(links, key) ? links[key] : undefined;
  return ticker ? existing.find((i) => i.ticker === ticker) : undefined;
}

/** Los vínculos tras importar: lo que hay ahora en cada valor del archivo manda sobre lo recordado. `read`: los valores sin ningún cambio. */
export function nextLinks(links: ImportLinks, read: readonly ImportInstrument[], used: readonly ImportInstrument[]): ImportLinks {
  const next = new Map(Object.entries(links)), plain = new Map(read.map((i) => [i.key, i.ticker]));
  for (const i of used) if (i.ticker && i.ticker !== plain.get(i.key)) next.set(i.key, i.ticker); else next.delete(i.key);
  return Object.fromEntries(next);
}
