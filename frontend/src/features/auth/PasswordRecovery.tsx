import { emailProblem } from './emailProblem.ts';
import { useEffect, useState, type FormEvent } from 'react';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router';
import { ApiError, api, reloadSession } from '../../api/client.ts';
import { AccessShell, usePageTitle } from './AccessShell.tsx';
import { EyeIcon, EyeOffIcon } from './eyeIcons.tsx';
import { RECOVERY_EMAIL } from './safeNext.ts';
import { forgetDevicePasskey } from './passkeyDevice.ts';
import { useRefocus } from './useRefocus.ts';
import { MIN_PASSWORD, newPasswordProblem } from './passwordRules.ts';

const TOO_MANY = 'Demasiados intentos. Espera un rato e inténtalo de nuevo.';

/** /recuperar: pide el correo con el enlace para elegir una contraseña nueva. */
export function ForgotPasswordPage() {
  usePageTitle('Recuperar la contraseña · Portfolio Tracker');
  const location = useLocation();
  const [email, setEmail] = useState(() => {
    const typed = (location.state as { email?: unknown } | null)?.email;
    return typeof typed === 'string' ? typed : sessionStorage.getItem(RECOVERY_EMAIL) ?? '';
  });
  const [busy, setBusy] = useState(false);
  const refocus = useRefocus(busy);
  const [sent, setSent] = useState(false);
  /** La vuelta al acceso, con el destino que se traía y el correo escrito. */
  const back = { to: `/login${location.search}`, state: { email } };
  const [error, setError] = useState<string | null>(null);
  /** El fallo es de lo escrito en el campo, no de la red ni del enlace. */
  const [invalid, setInvalid] = useState(false);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const problem = emailProblem(email);
    setError(problem);
    setInvalid(!!problem);
    if (problem) { document.getElementById('forgot-email')?.focus(); return; }
    setBusy(true);
    try {
      await api.forgotPassword(email.trim());
      setSent(true);
    } catch (err) {
      setError(err instanceof ApiError && err.status === 429
        ? TOO_MANY
        : 'No se ha podido enviar la petición. Revisa el correo e inténtalo de nuevo.');
      setInvalid(err instanceof ApiError && err.status === 400);
      refocus.current = 'forgot-email';
    } finally {
      setBusy(false);
    }
  };

  return (
    <AccessShell>
      <div className="fam-access">
        <h1 id="forgot-title" className="fam-access__title">Recupera tu contraseña</h1>
        {sent ? (
          <>
            <p className="fam-access__sub" role="status">
              Si hay una cuenta con ese correo, te hemos enviado un enlace para elegir una contraseña nueva. Caduca en
              30 minutos y solo sirve una vez.
            </p>
            <p className="fam-access__hint">Si no llega, mira en el correo no deseado.</p>
            <Link className="fam-access__btn fam-access__btn--primary" to={back.to} state={back.state}>Volver a iniciar sesión</Link>
          </>
        ) : (
          <>
            <p className="fam-access__sub">
              Escribe el correo de tu cuenta y te mandamos un enlace para elegir una contraseña nueva.
            </p>
            <form className="fam-access__form" onSubmit={submit} onInput={() => setError(null)} aria-labelledby="forgot-title" aria-busy={busy} noValidate>
              <label className="fam-access__field">
                Email
                <input
                  id="forgot-email"
                  className="fam-access__input"
                  name="email"
                  type="email"
                  inputMode="email"
                  autoComplete="email"
                  autoCapitalize="none"
                  spellCheck={false}
                  maxLength={254}
                  value={email}
                  aria-invalid={invalid || undefined}
                  aria-describedby={error ? 'forgot-error' : undefined}
                  onChange={(e) => { setEmail(e.target.value); setInvalid(false); }}
                  disabled={busy}
                  required
                />
              </label>
              {error && <p id="forgot-error" className="fam-access__error" role="alert">{error}</p>}
              <button type="submit" className="fam-access__btn fam-access__btn--primary" disabled={busy}>
                {busy ? 'Enviando…' : 'Enviar enlace'}
              </button>
            </form>
            <p className="fam-access__legal"><Link to={back.to} state={back.state}>Volver a iniciar sesión</Link></p>
          </>
        )}
      </div>
    </AccessShell>
  );
}

/**
 * /reset-password?token=…: elige la contraseña nueva con el enlace del correo. El token se lee una vez de la URL y
 * se queda solo en memoria: la dirección se limpia enseguida para que no quede en el historial ni en la barra.
 */
export function ResetPasswordPage({ signedIn }: { signedIn: boolean }) {
  usePageTitle('Nueva contraseña · Portfolio Tracker');
  const [params] = useSearchParams();
  const navigate = useNavigate();
  const [token] = useState(() => params.get('token')?.trim() ?? '');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [busy, setBusy] = useState(false);
  const refocus = useRefocus(busy);
  // Con la sesión abierta se vuelve aquí tras recargar, ya sin ella.
  const [done, setDone] = useState(() => params.has('cambiada'));
  const [error, setError] = useState<string | null>(null);
  /** El fallo es de lo escrito en el campo, no de la red ni del enlace. */
  const [invalid, setInvalid] = useState(false);
  // El servidor no acepta el enlace (caducado, ya usado o desconocido): se ofrece pedir otro.
  const [linkRejected, setLinkRejected] = useState(false);

  useEffect(() => {
    if (params.has('token')) navigate({ pathname: '/reset-password', search: '' }, { replace: true });
  }, [params, navigate]);

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const problem = newPasswordProblem(password);
    setError(problem);
    setInvalid(!!problem);
    if (problem) { document.getElementById('reset-pass')?.focus(); return; }
    setBusy(true);
    setLinkRejected(false);
    try {
      await api.resetPassword(token, password);
      // El servidor ha quitado también las llaves: la de este dispositivo ya no vale.
      forgetDevicePasskey();
      setPassword('');
      if (signedIn) {
        // El servidor ya ha cerrado todas las sesiones: se olvida la de aquí y se vuelve a entrar con la nueva.
        await api.logout().catch(() => undefined);
        reloadSession('/reset-password?cambiada');
        return;
      }
      setDone(true);
    } catch (err) {
      setError(err instanceof ApiError
        ? err.status === 429 ? TOO_MANY : err.message
        : 'No se ha podido cambiar la contraseña. Inténtalo de nuevo.');
      const badLink = err instanceof ApiError && err.status === 400 && err.message.includes('enlace');
      setLinkRejected(badLink);
      setInvalid(err instanceof ApiError && err.status === 400 && !badLink);
      refocus.current = 'reset-pass';
    } finally {
      setBusy(false);
    }
  };

  if (done) {
    return (
      <AccessShell>
        <div className="fam-access">
          <h1 className="fam-access__title">Contraseña cambiada</h1>
          <p className="fam-access__sub" role="status">
            Ya puedes entrar con la contraseña nueva. Por seguridad, se han cerrado las sesiones que hubiera abiertas.
          </p>
          <Link className="fam-access__btn fam-access__btn--primary" to="/login">Iniciar sesión</Link>
        </div>
      </AccessShell>
    );
  }

  if (!token) {
    return (
      <AccessShell>
        <div className="fam-access">
          <h1 className="fam-access__title">Enlace no válido</h1>
          <p className="fam-access__sub" role="alert">
            Este enlace no es válido. Pide uno nuevo para cambiar la contraseña.
          </p>
          <Link className="fam-access__btn fam-access__btn--primary" to="/recuperar">Pedir un enlace nuevo</Link>
        </div>
      </AccessShell>
    );
  }

  return (
    <AccessShell>
      <div className="fam-access">
        <h1 id="reset-title" className="fam-access__title">Elige tu contraseña</h1>
        <p className="fam-access__sub">Al cambiarla se cierran las sesiones abiertas en todos tus dispositivos.</p>
        <form className="fam-access__form" onSubmit={submit} onInput={() => linkRejected || setError(null)} aria-labelledby="reset-title" aria-busy={busy} noValidate>
          <label className="fam-access__field">
            <span id="reset-pass-label">Contraseña nueva</span>
            <span className="fam-access__password">
              <input
                id="reset-pass"
                className="fam-access__input"
                name="password"
                type={showPassword ? 'text' : 'password'}
                autoComplete="new-password"
                maxLength={200}
                aria-labelledby="reset-pass-label"
                aria-invalid={invalid || undefined}
                aria-describedby={error ? 'reset-pass-hint reset-error' : 'reset-pass-hint'}
                value={password}
                onChange={(e) => { setPassword(e.target.value); setInvalid(false); }}
                disabled={busy}
                required
              />
              <button type="button" className="fam-access__btn fam-access__toggle" aria-pressed={showPassword}
                aria-label={showPassword ? 'Ocultar contraseña' : 'Mostrar contraseña'} disabled={busy}
                onClick={() => setShowPassword((shown) => !shown)}>
                {showPassword ? <EyeOffIcon /> : <EyeIcon />}
                {showPassword ? 'Ocultar' : 'Mostrar'}
              </button>
            </span>
          </label>
          <p id="reset-pass-hint" className="fam-access__hint">Al menos {MIN_PASSWORD} caracteres.</p>
          {error && <p id="reset-error" className="fam-access__error" role="alert">{error}</p>}
          {linkRejected && (
            <button type="button" className="fam-access__forgot" onClick={() => navigate('/recuperar')}>
              Pedir un enlace nuevo
            </button>
          )}
          <button type="submit" className="fam-access__btn fam-access__btn--primary" disabled={busy}>
            {busy ? 'Guardando…' : 'Cambiar contraseña'}
          </button>
        </form>
      </div>
    </AccessShell>
  );
}
