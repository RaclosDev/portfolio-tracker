import { useEffect, useState } from 'react';
import { toast } from '../../components/feedback.tsx';
import { SelectMenu } from '../../components/SelectMenu.tsx';
import { enableLock, lockAvailable, readLock, saveLock, verifyLock } from '../../lib/appLock.ts';
import { isPasskeyCancel } from '../auth/webauthn.ts';

const DELAYS = [{ value: 0, label: 'Siempre' }, { value: 1, label: 'Tras 1 minuto' }, { value: 5, label: 'Tras 5 minutos' }, { value: 30, label: 'Tras 30 minutos' }];

/** Bloqueo de la app con la huella, la cara o el PIN, solo en este dispositivo. */
export function AppLockSettings({ account }: { account: string }) {
  const [available, setAvailable] = useState<boolean | null>(null);
  const [lock, setLock] = useState(readLock);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  useEffect(() => { void lockAvailable().then(setAvailable); }, []);

  const run = async (action: () => Promise<void>, done: string) => {
    setBusy(true);
    setError(null);
    try {
      await action();
      setLock(readLock());
      toast(done);
    } catch (e) {
      if (!isPasskeyCancel(e)) setError('El dispositivo no ha podido comprobar que eres tú.');
    } finally {
      setBusy(false);
    }
  };

  if (!lock && available === null) return null;
  if (!lock && !available) return <span className="muted small">Este dispositivo no tiene huella, cara ni PIN que el navegador pueda pedir.</span>;
  return (
    <div className="passkeys">
      {lock ? (
        <div className="app-lock-settings">
          <SelectMenu label="Cuándo se pide" value={lock.minutes} options={DELAYS}
            onChange={(minutes) => { const next = { ...lock, minutes }; saveLock(next); setLock(next); }} />
          <button type="button" className="btn" disabled={busy}
            onClick={() => void run(async () => { await verifyLock(lock); saveLock(null); }, 'Bloqueo quitado')}>Quitar bloqueo</button>
        </div>
      ) : (
        <button type="button" className="btn" disabled={busy} onClick={() => void run(() => enableLock(account), 'Bloqueo activado')}>
          {busy ? 'Esperando al dispositivo…' : 'Activar bloqueo'}
        </button>
      )}
      {error && <p className="error-box" role="alert">{error}</p>}
    </div>
  );
}
