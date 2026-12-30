import { useState, type FormEvent } from 'react';
import { api, type Session } from '../../api/client.ts';
import { Dialog } from '../../components/Dialog.tsx';
import { formError } from '../../components/feedback.tsx';
import { currentSubscription } from '../../lib/push.ts';
import { leaveAccount } from '../../lib/signOut.ts';
import { forgetDevicePasskey } from '../auth/passkeyDevice.ts';
import { GoogleSignInButton } from '../auth/GoogleSignInButton.tsx';
import { useRefocus } from '../auth/useRefocus.ts';

/**
 * Borrar la cuenta con todos sus datos (lo exige Google Play a las apps que permiten crear cuentas).
 * Se confirma con la contraseña o, en las cuentas que solo entran con Google, con Google.
 */
export function DeleteAccount({ session }: { session: Session }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" className="btn btn--danger-ghost" onClick={() => setOpen(true)}>
        Borrar cuenta…
      </button>
      {open && <DeleteAccountDialog session={session} onClose={() => setOpen(false)} />}
    </>
  );
}

function DeleteAccountDialog({ session, onClose }: { session: Session; onClose: () => void }) {
  const withPassword = session.user?.hasPassword !== false;
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const refocus = useRefocus(busy);
  const [error, setError] = useState<string | null>(null);

  const remove = async (confirmation: { password?: string; credential?: string }) => {
    setBusy(true);
    setError(null);
    try {
      await api.deleteAccount(confirmation);
      // Sus llaves se han borrado con ella: el acceso no vuelve a pedir la huella solo.
      forgetDevicePasskey();
      // Después y no antes: con la contraseña mal escrita, la cuenta seguía pero sin avisos aquí. Los dispositivos
      // guardados se han borrado con la cuenta: solo falta la suscripción de este navegador.
      await currentSubscription().then((s) => s?.unsubscribe()).catch(() => undefined);
      await leaveAccount();
    } catch (err) {
      setError(formError(err, 'No se pudo borrar la cuenta. Vuelve a intentarlo.'));
      refocus.current = 'delete-account-password';
      setBusy(false);
    }
  };

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (password) void remove({ password });
  };

  return (
    <Dialog
      title="Borrar la cuenta"
      busy={busy}
      onClose={onClose}
      footer={
        <>
          <span className="spacer" />
          <button type="button" className="btn" onClick={onClose} disabled={busy}>
            Cancelar
          </button>
          {withPassword && (
            <button type="submit" form="delete-account-form" className="btn btn--danger" disabled={busy || !password}>
              {busy ? 'Borrando…' : 'Borrar definitivamente'}
            </button>
          )}
        </>
      }
    >
      <p>
        Se borrarán <strong>{session.user?.email}</strong> y todos sus datos: listas, cartera, operaciones, notas, ajustes,
        avisos y copias de seguridad. No se puede deshacer.
      </p>
      <p className="muted small">Si quieres conservar algo, descarga antes una copia en Ajustes → Copias y Excel.</p>
      {withPassword ? (
        <form id="delete-account-form" className="form" onSubmit={submit} onInput={() => setError(null)}>
          <div className="field">
            <label htmlFor="delete-account-password">Tu contraseña, para confirmar</label>
            <input id="delete-account-password" type="password" autoComplete="current-password" maxLength={200}
              data-autofocus value={password} onChange={(e) => setPassword(e.target.value)} disabled={busy} />
          </div>
        </form>
      ) : session.googleClientId ? (
        <>
          <p className="small">Confirma con tu cuenta de Google para borrarla:</p>
          <GoogleSignInButton clientId={session.googleClientId} text="continue_with"
            onCredential={(credential) => void remove({ credential })}
            onError={() => setError('No se pudo confirmar con Google. Vuelve a intentarlo.')} />
        </>
      ) : (
        <p className="error-box">El acceso con Google no está disponible ahora mismo. Inténtalo más tarde.</p>
      )}
      {error && <p className="error-box" role="alert">{error}</p>}
    </Dialog>
  );
}
