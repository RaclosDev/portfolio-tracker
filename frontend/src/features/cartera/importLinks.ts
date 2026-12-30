import type { ImportInstrument, Instrument, OperationData } from '@/shared';
import { LS_IMPORT_LINKS } from '../../api/client.ts';

/**
 * El identificador en la cartera de un valor del archivo, vinculado a mano, y las operaciones que se apuntaron con él: si ya no
 * hay ninguna (se restauró la copia de antes o se borraron), el vínculo se olvida. Solo el identificador: guardado sin ellas.
 */
type Link = string | { ticker: string; ops: string[] };
/** Lo vinculado a mano al importar, por valor del archivo. */
export type ImportLinks = Readonly<Record<string, Link>>;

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

const mark = (o: OperationData) => `${o.date} ${o.type} ${o.shares ?? o.amountEur}`;
const alive = (link: Link, operations: readonly OperationData[]) =>
  typeof link === 'string' || operations.some((o) => o.ticker === link.ticker && link.ops.includes(mark(o)));

/** El cambio recordado de un valor del archivo; ninguno si el de la cartera, o lo que se apuntó con él, ya no existe. */
export function linkedChange(links: ImportLinks, key: string, existing: readonly Instrument[], operations: readonly OperationData[]): Partial<ImportInstrument> | undefined {
  const link = Object.hasOwn(links, key) ? links[key] : undefined;
  return link && alive(link, operations) ? existing.find((i) => i.ticker === (typeof link === 'string' ? link : link.ticker)) : undefined;
}

/**
 * Los vínculos tras importar: lo que hay ahora en cada valor del archivo manda sobre lo recordado. `read`: los valores sin ningún
 * cambio; `operations`: las del archivo; `registered`: las de antes de importarlo.
 */
export function nextLinks(links: ImportLinks, read: readonly ImportInstrument[], used: readonly ImportInstrument[], operations: readonly OperationData[], registered: readonly OperationData[]): ImportLinks {
  const next = new Map(Object.entries(links)), plain = new Map(read.map((i) => [i.key, i.ticker]));
  for (const i of used) {
    if (!i.ticker || i.ticker === plain.get(i.key)) { next.delete(i.key); continue; }
    const old = next.get(i.key), before = old && typeof old !== 'string' && old.ticker === i.ticker && alive(old, registered) ? old.ops : [];
    const ops = [...new Set([...before, ...operations.filter((o) => o.ticker === i.ticker).map(mark)])];
    // Las primeras y las últimas bastan para saber si sigue algo de aquello.
    next.set(i.key, { ticker: i.ticker, ops: ops.length > 40 ? [...ops.slice(0, 20), ...ops.slice(-20)] : ops });
  }
  return Object.fromEntries(next);
}
