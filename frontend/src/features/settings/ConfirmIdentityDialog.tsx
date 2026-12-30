import { useState, type FormEvent } from 'react';
import { type Session } from '../../api/client.ts';
import { Dialog } from '../../components/Dialog.tsx';
import { formError } from '../../components/feedback.tsx';
import { GoogleSignInButton } from '../auth/GoogleSignInButton.tsx';
import { useRefocus } from '../auth/useRefocus.ts';

interface Props {
  session: Session;
  title: string;
  intro: string;
  confirmLabel: string;
  busyLabel: string;
  /** Hace el cambio con la confirmación. Si falla, su mensaje se enseña aquí y la ventana sigue abierta. */
  onConfirm: (confirmation: { password?: string; credential?: string }) => Promise<void>;
  onClose: () => void;
}

/**
 * Volver a identificarse antes de cambiar cómo se entra en la cuenta (añadir una llave de acceso, vincular Google):
 * con la contraseña o, en las cuentas que solo entran con Google, con Google. Tener la sesión abierta no basta: quien
 * se hiciera con ella unos minutos dejaría una entrada suya para siempre.
 */
export function ConfirmIdentityDialog({ session, title, intro, confirmLabel, busyLabel, onConfirm, onClose }: Props) {
  const withPassword = session.user?.hasPassword !== false;
  const [password, setPassword] = useState('');
  const [busy, setBusy] = useState(false);
  const refocus = useRefocus(busy);
  const [error, setError] = useState<string | null>(null);

  const confirm = async (confirmation: { password?: string; credential?: string }) => {
    setBusy(true);
    setError(null);
    try {
      await onConfirm(confirmation);
      onClose();
    } catch (err) {
      setError(formError(err, 'No se ha podido confirmar. Vuelve a intentarlo.'));
      refocus.current = 'confirm-identity-password';
      setBusy(false);
    }
  };

  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (password) void confirm({ password });
  };

  return (
    <Dialog
      title={title}
      busy={busy}
      onClose={onClose}
      footer={
        <>
          <span className="spacer" />
          <button type="button" className="btn" onClick={onClose} disabled={busy}>
            Cancelar
          </button>
          {withPassword && (
            <button type="submit" form="confirm-identity-form" className="btn btn--primary" disabled={busy || !password}>
              {busy ? busyLabel : confirmLabel}
            </button>
          )}
        </>
      }
    >
      <p>{intro}</p>
      {withPassword ? (
        <form id="confirm-identity-form" className="form" onSubmit={submit} onInput={() => setError(null)}>
          <div className="field">
            <label htmlFor="confirm-identity-password">Tu contraseña</label>
            <input id="confirm-identity-password" type="password" autoComplete="current-password" maxLength={200}
              data-autofocus value={password} onChange={(e) => setPassword(e.target.value)} disabled={busy} />
          </div>
        </form>
      ) : session.googleClientId ? (
        <>
          <p className="small">Tu cuenta entra con Google: confirma con ella.</p>
          <GoogleSignInButton clientId={session.googleClientId} text="continue_with"
            onCredential={(credential) => void confirm({ credential })}
            onError={() => setError('No se pudo confirmar con Google. Vuelve a intentarlo.')} />
        </>
      ) : (
        <p className="error-box">El acceso con Google no está disponible ahora mismo. Inténtalo más tarde.</p>
      )}
      {error && <p className="error-box" role="alert">{error}</p>}
    </Dialog>
  );
}
