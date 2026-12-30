/**
 * Lo que ha cambiado de un formulario respecto a los datos con los que se abrió. Hay que comparar con esos y no con los
 * de ahora: si otro dispositivo cambia algo mientras se edita, los datos se refrescan solos y el valor viejo del
 * formulario pasaría por un cambio, que al guardar pisaría el del otro. `unsure`: campos que van siempre.
 */
export function changes<T extends object>(opened: Partial<Record<keyof T, unknown>>, data: T, unsure: readonly string[] = []): Partial<T> {
  const touched = new Set(Object.entries(data).filter(([k, v]) => JSON.stringify(v ?? null) !== JSON.stringify(opened[k as keyof T] ?? null) || unsure.includes(k)).map(([k]) => k));
  for (const order of ORDERS) if (order.some((k) => touched.has(k))) order.forEach((k) => touched.add(k));
  return Object.fromEntries(Object.entries(data).filter(([k]) => touched.has(k))) as Partial<T>;
}

/** Una orden es una sola cosa: suelto, su precio se guardaba en una orden que el otro dispositivo ya había quitado. */
const ORDERS = [['orderActive', 'orderPrice', 'orderUntil'], ['sellOrderActive', 'sellOrderPrice', 'sellOrderUntil']];

type Fields = Record<string, unknown>;

/** ¿Lo tiene la cuenta? De una lista de precios, los que se pusieron están y los que se quitaron no: el otro ha podido cambiar los demás. */
function landed(before: unknown, sent: unknown, now: unknown): boolean {
  if (![before, sent, now].every(Array.isArray)) return JSON.stringify(sent ?? null) === JSON.stringify(now ?? null);
  const [was, mine, is] = [before, sent, now] as number[][];
  return mine!.every((p) => was!.includes(p) || is!.includes(p)) && was!.every((p) => mine!.includes(p) || !is!.includes(p));
}

/**
 * Lo que ha mandado un formulario mientras sigue abierto. Qué ha cambiado se decide contra lo último guardado; de lo que
 * se mandó y no contestó no se sabe si llegó, así que va siempre. Contra lo que había al abrir, volver atrás enseguida
 * no mandaba nada y en la cuenta se quedaba lo que se acababa de corregir.
 */
export class Attempts {
  private saved: Fields = {};
  private unanswered: Fields[] = [];
  private last: Fields = {};

  changes<T extends object>(opened: Partial<Record<keyof T, unknown>>, data: T): Partial<T> {
    return changes({ ...opened, ...this.saved }, data, this.unanswered.flatMap(Object.keys));
  }

  sent = (patch: object) => { this.last = { ...patch }; };
  answered() {
    this.saved = { ...this.saved, ...this.last };
    this.unanswered = [];
  }
  lost() { this.unanswered.push(this.last); }
  /** Lo de la cuenta se ha vuelto a leer. */
  forget() { this.saved = {}; this.unanswered = []; }

  /** `seen`, con lo que se mandó sin respuesta y, visto lo que tiene ahora la cuenta, sí llegó: el cambio de ahora parte de ahí. */
  base = <T extends object>(seen: T, now: T): T => {
    const from = { ...seen } as Fields;
    for (const patch of this.unanswered) for (const [k, v] of Object.entries(patch)) if (landed((seen as Fields)[k], v, (now as Fields)[k])) from[k] = v;
    return from as T;
  };
}
