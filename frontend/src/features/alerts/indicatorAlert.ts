import { parseDecimal } from '../../lib/format.ts';
import type { Settings } from '@/shared';

type Ind = NonNullable<Settings['priceAlerts'][number]['ind']>;
export type AlertIndKind = Ind['kind'];
export type AlertIndLine = Ind['line'];

/** Indicadores con aviso (los que calcula el servidor) y el nombre de sus líneas. */
export const ALERT_INDICATORS: Record<string, [string, string][]> = {
  sma: [['v', 'Media']], ema: [['v', 'Media']], wma: [['v', 'Media']],
  rsi: [['v', 'RSI'], ['ma', 'Media del RSI']],
  macd: [['macd', 'MACD'], ['signal', 'Señal'], ['hist', 'Histograma']],
  bb: [['upper', 'Banda superior'], ['mid', 'Base'], ['lower', 'Banda inferior']],
};

/** Escala de cada indicador: solo se cruzan líneas que van en la misma (las medias y Bollinger, con el precio). */
export const ALERT_SCALE: Record<string, string> = { sma: 'price', ema: 'price', wma: 'price', bb: 'price', rsi: 'rsi', macd: 'macd' };

/** Nombre y parámetros, los mismos de serie que el gráfico (que no se importa aquí: pesa mucho para un formulario). */
export const ALERT_KINDS: Record<AlertIndKind, { name: string; short: string; params: { key: string; label: string; def: number; decimal?: boolean }[] }> = {
  sma: { name: 'Media simple', short: 'SMA', params: [{ key: 'n', label: 'Periodo', def: 20 }] },
  ema: { name: 'Media exponencial', short: 'EMA', params: [{ key: 'n', label: 'Periodo', def: 20 }] },
  wma: { name: 'Media ponderada', short: 'WMA', params: [{ key: 'n', label: 'Periodo', def: 20 }] },
  bb: { name: 'Bandas de Bollinger', short: 'BB', params: [{ key: 'n', label: 'Periodo', def: 20 }, { key: 'k', label: 'Desviaciones', def: 2, decimal: true }] },
  rsi: { name: 'RSI', short: 'RSI', params: [{ key: 'n', label: 'Periodo', def: 14 }, { key: 'ma', label: 'Media del RSI', def: 14 }] },
  macd: { name: 'MACD', short: 'MACD', params: [{ key: 'fast', label: 'Rápida', def: 12 }, { key: 'slow', label: 'Lenta', def: 26 }, { key: 'signal', label: 'Señal', def: 9 }] },
};
export const KIND_ORDER = Object.keys(ALERT_KINDS) as AlertIndKind[];

/** Un indicador a medio escribir: los números van como se teclean. `extra`: parámetros que este formulario no enseña (el desplazamiento). */
export interface IndDraft {
  kind: AlertIndKind;
  line: AlertIndLine;
  text: Record<string, string>;
  extra: Record<string, number>;
}

const typed = (n: number) => String(n).replace('.', ',');

export function indDraft(kind: AlertIndKind, line?: AlertIndLine, params: Record<string, number> = {}): IndDraft {
  const defs = ALERT_KINDS[kind].params;
  return {
    kind,
    line: line ?? (ALERT_INDICATORS[kind]![0]![0] as AlertIndLine),
    text: Object.fromEntries(defs.map((d) => [d.key, typed(params[d.key] ?? d.def)])),
    extra: Object.fromEntries(Object.entries(params).filter(([k]) => !defs.some((d) => d.key === k))),
  };
}

/** Los parámetros escritos, o null si alguno no vale (los mismos límites que en el gráfico). */
export function draftParams(d: IndDraft): Record<string, number> | null {
  const out: Record<string, number> = { ...d.extra };
  for (const p of ALERT_KINDS[d.kind].params) {
    const v = parseDecimal(d.text[p.key] ?? '');
    if (v == null || (p.decimal ? v < 0.5 || v > 5 : !Number.isInteger(v) || v < 1 || v > 500)) return null;
    out[p.key] = v;
  }
  return out;
}

/** «SMA 200», «RSI 14», «Señal del MACD 12 26 9», «Banda superior 20 2». */
export function draftLabel(d: IndDraft, params: Record<string, number>): string {
  const show = (...keys: string[]) => keys.map((k) => typed(params[k]!)).join(' ');
  const off = params.off ? ` (${params.off > 0 ? '+' : ''}${params.off})` : '';
  const line = ALERT_INDICATORS[d.kind]!.find(([k]) => k === d.line)?.[1] ?? '';
  const text = d.kind === 'rsi' ? (d.line === 'ma' ? `Media ${show('ma')} del RSI ${show('n')}` : `RSI ${show('n')}`)
    : d.kind === 'macd' ? `${d.line === 'macd' ? '' : `${line} del `}MACD ${show('fast', 'slow', 'signal')}`
      : d.kind === 'bb' ? `${d.line === 'mid' ? 'Base de Bollinger' : line} ${show('n', 'k')}`
        : `${ALERT_KINDS[d.kind].short} ${show('n')}`;
  return (text + off).slice(0, 40);
}

export type IndTarget = Ind['target'];

/** El indicador del aviso tal como se guarda, o null si falta algo o se cruza una línea consigo misma. */
export function buildInd(a: IndDraft, target: IndTarget, b: IndDraft): Ind | null {
  const params = draftParams(a);
  if (!params || (target === 'price' && ALERT_SCALE[a.kind] !== 'price')) return null;
  const ind: Ind = { kind: a.kind, params, line: a.line, target, label: draftLabel(a, params) };
  if (target !== 'line') return ind;
  const other = draftParams(b);
  if (!other || ALERT_SCALE[a.kind] !== ALERT_SCALE[b.kind]) return null;
  const label = draftLabel(b, other);
  if (a.kind === b.kind && a.line === b.line && label === ind.label) return null;
  return { ...ind, other: { kind: b.kind, params: other, line: b.line, label } };
}

/** Con qué se cruza por defecto: una media, con otra más larga; un oscilador, con su propia media o señal. */
export function defaultOther(a: IndDraft): IndDraft {
  if (a.kind === 'rsi' || a.kind === 'macd') {
    const line = a.kind === 'rsi' ? (a.line === 'ma' ? 'v' : 'ma') : a.line === 'signal' ? 'macd' : 'signal';
    return { ...a, line };
  }
  return indDraft('sma', 'v', { n: a.kind === 'sma' && a.text.n === '200' ? 50 : 200 });
}
