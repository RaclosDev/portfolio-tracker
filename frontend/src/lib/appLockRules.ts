export interface AppLockSettings {
  credentialId: string;
  /** La cuenta que lo puso: con otra no se aplica. */
  account: string;
  /** Minutos fuera de la app antes de volver a pedirla (0: siempre). */
  minutes: number;
}

/** Si toca pedir la huella: no hay marca en esta ventana o se dejó hace más de lo elegido. */
export function shouldLock(lock: AppLockSettings, seen: number | null, now = Date.now()): boolean {
  // Con el reloj atrasado a mano, una marca del futuro no vale.
  return seen === null || seen > now + 60_000 || now - seen >= lock.minutes * 60_000;
}
