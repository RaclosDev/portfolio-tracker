import { describe, expect, it } from 'vitest';
import { shouldLock, type AppLockSettings } from './appLockRules.ts';

const lock = (minutes: number): AppLockSettings => ({ credentialId: 'x', account: 'u', minutes });
const now = 1_800_000_000_000;

describe('cuándo se pide la huella', () => {
  it('al abrir la app en una ventana nueva, siempre', () => {
    expect(shouldLock(lock(5), null, now)).toBe(true);
  });
  it('al volver, si se dejó hace más de lo elegido', () => {
    expect(shouldLock(lock(1), now - 59_000, now)).toBe(false);
    expect(shouldLock(lock(1), now - 60_000, now)).toBe(true);
    expect(shouldLock(lock(0), now, now)).toBe(true);
  });
  it('una marca del futuro (reloj cambiado) no abre', () => {
    expect(shouldLock(lock(5), now + 3_600_000, now)).toBe(true);
  });
});
