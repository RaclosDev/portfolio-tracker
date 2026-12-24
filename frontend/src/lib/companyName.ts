/** Formas jurídicas que no ayudan a reconocer un valor y gastan una línea entera en el móvil. */
const LEGAL = /[\s,]+(S\.?\s?A\.?(\s?U\.?)?|S\.?\s?p\.?\s?A\.?|N\.?\s?V\.?|Inc\.?|Incorporated|Corp\.?|Corporation|Ltd\.?|Limited|plc|AG|SE|ASA|AB|Oyj|GmbH|KGaA|SOCIMI)$/i;

/** El nombre sin su forma jurídica: «Colonial SFL, Socimi S. A.» → «Colonial SFL». */
export function shortCompany(name: string | null | undefined): string {
  if (!name) return '';
  let out = name.trim();
  while (LEGAL.test(out)) out = out.replace(LEGAL, '').trim();
  return out || name;
}
