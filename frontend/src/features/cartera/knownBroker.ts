import { KNOWN_BROKERS } from '@/shared';

/** El bróker escrito a mano: «degiro» es el «DEGIRO» que ya tienes. Sin ninguno igual, tal como se escribe. */
export function knownBroker(typed: string, brokers: readonly string[]): string {
  const name = typed.trim();
  if (!name || brokers.includes(name)) return name;
  return [...brokers, ...KNOWN_BROKERS].find((b) => b.toLowerCase() === name.toLowerCase()) ?? name;
}

/** Lo mismo para las filas de un archivo, una tras otra: también se juntan entre sí las que lo escriben distinto. */
export function brokerNames(saved: Iterable<string>): (typed: string) => string {
  const names = [...new Set(saved)];
  return (typed) => {
    const name = knownBroker(typed, names);
    if (name && !names.includes(name)) names.push(name);
    return name;
  };
}
