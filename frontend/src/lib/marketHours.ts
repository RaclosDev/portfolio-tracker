export interface Session { tz: string; open: number; close: number; everyDay?: boolean }

/**
 * Sesión de cada bolsa por el sufijo del símbolo de Yahoo (minutos del día en su zona); sin sufijo, Estados Unidos. Los
 * índices no llevan sufijo: van con su bolsa. La misma tabla está en el servidor (`TrendTime.java`).
 */
const HOURS: [RegExp, string, number, number][] = [
  [/\.MC$|^\^IBEX$/, 'Europe/Madrid', 540, 1050],
  [/\.(F|SG|MU|HM|DU)$/, 'Europe/Berlin', 480, 1320], // Fráncfort y las otras bolsas regionales
  [/\.DE$|^\^(GDAXI|MDAXI|STOXX|STOXX50E)$/, 'Europe/Berlin', 540, 1050],
  [/\.PA$|^\^FCHI$/, 'Europe/Paris', 540, 1050],
  [/\.AS$|^\^AEX$/, 'Europe/Amsterdam', 540, 1050],
  [/\.MI$/, 'Europe/Rome', 540, 1050],
  [/\.BR$|^\^BFX$/, 'Europe/Brussels', 540, 1050],
  [/\.LS$/, 'Europe/Lisbon', 480, 990],
  [/\.L$|^\^(FTSE|FTMC)$/, 'Europe/London', 480, 990],
  [/\.IR$/, 'Europe/Dublin', 480, 990],
  [/\.SW$|^\^SSMI$/, 'Europe/Zurich', 540, 1050],
  [/\.VI$|^\^ATX$/, 'Europe/Vienna', 540, 1050],
  [/\.CO$/, 'Europe/Copenhagen', 540, 1020],
  [/\.ST$|^\^OMX$/, 'Europe/Stockholm', 540, 1050],
  [/\.HE$|^\^OMXH25$/, 'Europe/Helsinki', 600, 1110],
  [/\.OL$/, 'Europe/Oslo', 540, 980],
  [/\.WA$/, 'Europe/Warsaw', 540, 1025],
  [/\.TO$|^\^GSPTSE$/, 'America/Toronto', 570, 960],
  [/\.T$|^\^N225$/, 'Asia/Tokyo', 540, 930],
  [/\.HK$|^\^HSI$/, 'Asia/Hong_Kong', 570, 960],
  [/\.(NS|BO)$|^\^(NSEI|BSESN)$/, 'Asia/Kolkata', 555, 930],
  [/\.AX$|^\^AXJO$/, 'Australia/Sydney', 600, 970],
  [/\.NZ$|^\^NZ50$/, 'Pacific/Auckland', 600, 1005],
  [/^[A-Z]+(-[A-Z]{1,2})?$|^\^(GSPC|DJI|IXIC|NDX|RUT)$/, 'America/New_York', 570, 960],
];

/** Sesión del valor, o `undefined` si no se conoce (divisas, futuros, otras bolsas). Las criptomonedas, el día UTC entero. */
export function sessionOf(symbol: string): Session | undefined {
  if (/-[A-Z]{3,}$/.test(symbol)) return { tz: 'UTC', open: 0, close: 1440, everyDay: true };
  const hit = HOURS.find(([re]) => re.test(symbol));
  return hit && { tz: hit[1], open: hit[2], close: hit[3] };
}
