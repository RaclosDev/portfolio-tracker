import { useState, type FormEvent } from 'react';
import { ApiError, api } from '../../api/client.ts';
import { Dialog } from '../../components/Dialog.tsx';
import { formError, toast } from '../../components/feedback.tsx';
import { nativeToken } from '../../lib/nativePush.ts';
import { useRefocus } from '../auth/useRefocus.ts';
import { MIN_PASSWORD, newPasswordProblem } from '../auth/passwordRules.ts';

/** Cambiar la contraseña con la sesión abierta. El servidor cierra las demás sesiones y deja abierta la de aquí. */
export function ChangePassword({ email }: { email: string }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" className="btn" onClick={() => setOpen(true)}>Cambiar contraseña…</button>
      {open && <ChangePasswordDialog email={email} onClose={() => setOpen(false)} />}
    </>
  );
}

function ChangePasswordDialog({ email, onClose }: { email: string; onClose: () => void }) {
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [busy, setBusy] = useState(false);
  const refocus = useRefocus(busy);
  const [error, setError] = useState<string | null>(null);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const problem = newPasswordProblem(next);
    if (problem) return setError(problem);
    setBusy(true);
    setError(null);
    try {
      await api.changePassword(current, next, nativeToken());
      onClose();
      toast('Contraseña cambiada. Se han cerrado las sesiones de tus otros dispositivos.');
    } catch (err) {
      setError(err instanceof ApiError && err.status === 403
        ? 'La contraseña actual no es correcta.'
        : formError(err, 'No se pudo cambiar la contraseña. Vuelve a intentarlo.'));
      refocus.current = err instanceof ApiError && err.status === 403 ? 'change-password-current' : 'change-password-next';
      setBusy(false);
    }
  };

  return (
    <Dialog
      title="Cambiar la contraseña"
      busy={busy}
      onClose={onClose}
      footer={
        <>
          <span className="spacer" />
          <button type="button" className="btn" onClick={onClose} disabled={busy}>Cancelar</button>
          <button type="submit" form="change-password-form" className="btn btn--primary" disabled={busy || !current || !next}>
            {busy ? 'Guardando…' : 'Cambiar contraseña'}
          </button>
        </>
      }
    >
      <p>Se cerrará la sesión en tus otros dispositivos; en este sigue abierta.</p>
      <form id="change-password-form" className="form" onSubmit={submit} onInput={() => setError(null)}>
        {/* Para que el gestor de contraseñas sepa de qué cuenta es. */}
        <input type="email" name="email" autoComplete="username" value={email} readOnly hidden />
        <div className="field">
          <label htmlFor="change-password-current">Contraseña actual</label>
          <input id="change-password-current" type="password" autoComplete="current-password" maxLength={200} data-autofocus
            value={current} onChange={(e) => setCurrent(e.target.value)} disabled={busy} />
        </div>
        <div className="field">
          <label htmlFor="change-password-next">Contraseña nueva</label>
          <input id="change-password-next" type="password" autoComplete="new-password" maxLength={200} aria-describedby="change-password-hint"
            value={next} onChange={(e) => setNext(e.target.value)} disabled={busy} />
          <span id="change-password-hint" className="field__help">Al menos {MIN_PASSWORD} caracteres.</span>
        </div>
      </form>
      {error && <p className="error-box" role="alert">{error}</p>}
    </Dialog>
  );
}
