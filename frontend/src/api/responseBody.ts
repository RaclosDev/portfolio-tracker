/**
 * Lectura del cuerpo de las respuestas de la API, sin depender de `window` (se prueba aparte).
 *
 * Antes un 200 que no era JSON entraba como `{}`: con una wifi de hotel o de aeropuerto, su página de acceso (HTML)
 * llegaba como «lista sin filas» o «cartera sin operaciones» y la app se rompía más adelante. Ahora un 200 que no se
 * entiende es un error y la consulta conserva los datos que ya tenía.
 */

/** Respuesta correcta (2xx) cuyo cuerpo no es JSON. */
export const NOT_JSON =
  'El servidor ha respondido algo que no se entiende. Si estás en una wifi con página de acceso, ábrela y vuelve a intentarlo.';
/** JSON, pero sin la forma que espera la pantalla (otra versión del servidor, un proxy que reescribe…). */
export const UNEXPECTED_SHAPE = 'El servidor ha respondido con datos incompletos. Vuelve a intentarlo en un momento.';

export type BodyResult = { ok: true; data: unknown } | { ok: false; message: string };

/**
 * Interpreta el texto de una respuesta. Vacío vale `{}` (como antes: hay respuestas 200 sin cuerpo). En un error
 * (4xx/5xx) un cuerpo que no es JSON no importa: el mensaje sale del código.
 */
export function parseBody(text: string, statusOk: boolean, check?: (data: unknown) => boolean): BodyResult {
  if (!text) return statusOk && check && !check({}) ? { ok: false, message: UNEXPECTED_SHAPE } : { ok: true, data: {} };
  let data: unknown;
  try {
    data = JSON.parse(text);
  } catch {
    return statusOk ? { ok: false, message: NOT_JSON } : { ok: true, data: {} };
  }
  if (statusOk && check && !check(data)) return { ok: false, message: UNEXPECTED_SHAPE };
  return { ok: true, data };
}

const isObj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v != null && !Array.isArray(v);

/**
 * Comprobación mínima de las respuestas de las que vive la pantalla. Es a mano y no con los esquemas de zod:
 * zod no está en el JavaScript inicial y meterlo costaría unos 15 KB (el presupuesto es de 175 KB y van 159).
 */
export const shapes = {
  bootstrap: (d: unknown) => isObj(d) && isObj(d.settings) && Array.isArray(d.lists) && isObj(d.portfolio),
  watchlist: (d: unknown) => isObj(d) && isObj(d.list) && Array.isArray(d.rows),
  portfolio: (d: unknown) => isObj(d) && Array.isArray(d.operations) && Array.isArray(d.instruments) && isObj(d.quotes),
  portfolioQuotes: (d: unknown) => isObj(d) && isObj(d.quotes),
  drawings: (d: unknown) => Array.isArray(d),
};
