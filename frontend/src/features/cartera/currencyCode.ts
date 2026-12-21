/** Divisas en centésimas, tal como las dan las cotizaciones: en ellas las mayúsculas importan. */
const MINOR: Record<string, string> = { GBp: 'GBp', GBX: 'GBp', ZAc: 'ZAc' };

/**
 * La divisa escrita en el formulario. En mayúsculas («usd» → «USD»), salvo los peniques: «GBp» son 100 por libra y
 * pasarlo a «GBP» dejaba el cambio y el total multiplicados o divididos por 100. «gbp» sí son libras.
 */
export function currencyCode(raw: string): string {
  const typed = raw.trim();
  return MINOR[typed] ?? MINOR[typed.toUpperCase()] ?? typed.toUpperCase();
}
