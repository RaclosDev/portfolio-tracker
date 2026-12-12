import { useEffect, useEffectEvent, useRef, useState, type CSSProperties, type FormEvent, type ReactNode } from 'react';
import { Link, useLocation, useNavigate, useSearchParams, type Location } from 'react-router';
import { ApiError, api, reloadSession } from '../../api/client.ts';
import { Brand, EnterSplash } from './brand.tsx';
import { ENTERING, reducedMotion } from './entering.ts';
import { GoogleSignInButton } from './GoogleSignInButton.tsx';
import {
  nativeGoogleSignInAvailable,
  onNativeGoogleResult,
  startNativeGoogleSignIn,
  takeNativeGoogleResult,
} from '../../lib/androidGoogleSignIn.ts';
import { safeNext } from './safeNext.ts';
import { continueWithEmail, MIN_PASSWORD } from './continueWithEmail.ts';
import { deviceHasPasskey, PASSKEY_TRIED_STATE } from './passkeyDevice.ts';
import { usePasskeyAutoSignIn, useConditionalPasskey, usePasskeyButton } from './usePasskeys.ts';
import { passkeyButtonLabel, passkeysSupported } from './webauthn.ts';
import './landing.css';

const icon = (d: ReactNode) => (
  <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">{d}</svg>
);

const PERKS = [
  {
    title: 'Precios de compra por niveles. ',
    text: 'Ves de un vistazo qué valores se acercan a tu zona.',
    icon: icon(<><circle cx="12" cy="12" r="9" /><circle cx="12" cy="12" r="5" /><circle cx="12" cy="12" r="1" /></>),
  },
  {
    title: 'Avisos en el móvil. ',
    text: 'Te llega uno cuando un valor entra en zona de compra.',
    icon: icon(<><path d="M6 8a6 6 0 0 1 12 0c0 7 3 9 3 9H3s3-2 3-9" /><path d="M10.3 21a1.94 1.94 0 0 0 3.4 0" /></>),
  },
  {
    title: 'Cartera y operaciones. ',
    text: 'Posiciones, rentabilidad y el registro de cada compra y venta.',
    icon: icon(<><path d="M3 3v18h18" /><path d="m7 14 4-4 3 3 5-6" /></>),
  },
];

interface AccessProps { googleClientId: string | null; registrationEnabled: boolean }

/** Tras entrar: la vista se recoge hacia el logo y se recarga ya con la sesión abierta, en `?next=` si es de esta web. */
function useFinish() {
  const [params] = useSearchParams();
  const [leaving, setLeaving] = useState(false);
  const finish = () => {
    sessionStorage.setItem(ENTERING, '1');
    setLeaving(true);
    const to = safeNext(params.get('next'));
    window.setTimeout(() => reloadSession(to), reducedMotion() ? 0 : 560);
  };
  return { leaving, finish };
}

/**
 * Página de acceso sola: quien abre /login o /registro directamente (un enlace, la app instalada). Las dos son la
 * misma puerta: con un correo que ya tiene cuenta se entra y, si no, se crea. Titular junto a la tarjeta en escritorio.
 */
export function AuthPage({ googleClientId, registrationEnabled }: AccessProps) {
  const { leaving, finish } = useFinish();

  useEffect(() => {
    const previous = document.title;
    document.title = 'Entrar · Portfolio Tracker';
    window.scrollTo(0, 0);
    return () => { document.title = previous; };
  }, []);

  return (
    <div className={`lp lp--auth${leaving ? ' lp--leaving' : ''}`}>
      <header className="lp-top">
        <Brand />
        <nav className="lp-top__nav" aria-label="Acceso">
          <Link className="btn btn--ghost" to="/">
            <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="m15 18-6-6 6-6" /></svg>
            Volver
          </Link>
        </nav>
      </header>
      <main className="lp-auth" inert={leaving}>
        <div className="lp-auth__copy">
          <h1 className="lp-intro">Tu cartera, en una cuenta privada</h1>
          <p className="lp-intro" style={{ '--d': '80ms' } as CSSProperties}>
            Empiezas con una cuenta vacía: añade los valores que sigues y ponles precio.
          </p>
          <ul className="lp-auth__perks">
            {PERKS.map((perk, i) => (
              <li key={perk.title} className="lp-intro" style={{ '--d': `${180 + i * 90}ms` } as CSSProperties}>
                <span className="lp-auth__icon" aria-hidden="true">{perk.icon}</span>
                <span><strong>{perk.title}</strong>{perk.text}</span>
              </li>
            ))}
          </ul>
          <p className="lp-auth__demo lp-intro" style={{ '--d': '480ms' } as CSSProperties}>
            ¿Prefieres verla antes con datos? <a href="/demo">Abre la demo</a>
          </p>
        </div>
        <div className="login__card">
          <AccessForm active={!leaving} onDone={finish} googleClientId={googleClientId}
            registrationEnabled={registrationEnabled} />
        </div>
      </main>
      {leaving && <EnterSplash />}
    </div>
  );
}

/**
 * El acceso abierto encima de la portada (ver authOverlay.ts). Cerrarlo vuelve atrás en el historial, como el botón
 * «Atrás»; si se llegó sin historial (un enlace con el estado guardado), deja la portada sin el acceso.
 */
export function AuthDialog({ background, googleClientId, registrationEnabled }: AccessProps & { background: Location }) {
  const ref = useRef<HTMLDialogElement>(null);
  const navigate = useNavigate();
  const location = useLocation();
  const { leaving, finish } = useFinish();

  useEffect(() => {
    const el = ref.current!;
    if (!el.open) el.showModal();
    return () => el.close();
  }, []);

  const close = () => {
    if (leaving) return;
    if (location.key !== 'default') navigate(-1);
    else navigate(background, { replace: true });
  };

  return (
    <dialog
      ref={ref}
      className="dialog auth-dialog"
      aria-labelledby="auth-title"
      onCancel={(e) => { e.preventDefault(); close(); }}
      onMouseDown={(e) => { if (e.target === ref.current) close(); }}
    >
      <header className="dialog__header">
        <span />
        <button type="button" className="icon-btn" onClick={close} aria-label="Cerrar">✕</button>
      </header>
      <div className="dialog__body login__card" inert={leaving}>
        <AccessForm active={!leaving} onDone={finish} googleClientId={googleClientId}
          registrationEnabled={registrationEnabled} titleId="auth-title" />
      </div>
      {leaving && <EnterSplash />}
    </dialog>
  );
}

/**
 * Puerta única: llave de acceso, correo y contraseña («Continuar» entra si la cuenta existe y, si no, la crea) y
 * Google. Si el dispositivo ya entró con una llave, su botón va el primero y se abre solo donde el navegador lo permite.
 */
export function AccessForm({ active, onDone, googleClientId, registrationEnabled, titleId }: AccessProps & {
  active: boolean; onDone: () => void; titleId?: string;
}) {
  const location = useLocation();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // App de Android: selector de cuentas nativo; si falla, el botón de Google de la web.
  const [nativeGoogle] = useState(nativeGoogleSignInAvailable);
  const [nativeFailed, setNativeFailed] = useState(false);

  // Llaves de acceso. Si ya se pidió al tocar «Iniciar sesión» en la portada, no se vuelve a abrir sola.
  const [withPasskeys] = useState(passkeysSupported);
  const [passkeyFirst] = useState(deviceHasPasskey);
  const tried = (location.state as Record<string, unknown> | null)?.[PASSKEY_TRIED_STATE] === true;
  const passkeyVisible = active && withPasskeys && !busy;
  usePasskeyAutoSignIn(active && withPasskeys && !tried, onDone);
  const stopPasskeyAutofill = useConditionalPasskey(passkeyVisible, onDone);
  const passkey = usePasskeyButton(passkeyVisible);

  useEffect(() => {
    document.getElementById('login-email')?.focus({ preventScroll: true });
  }, []);

  const enterWithGoogle = async (credential: string) => {
    setBusy(true);
    setError(null);
    try {
      await api.loginWithGoogle(credential);
      onDone();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'No se pudo entrar con Google. Vuelve a intentarlo.');
      setBusy(false);
    }
  };

  const takeNativeResult = useEffectEvent(() => {
    const result = takeNativeGoogleResult();
    if (!result) return;
    if ('credential' in result) {
      void enterWithGoogle(result.credential);
      return;
    }
    setNativeFailed(true);
    setError(result.error === 'unavailable'
      ? 'El selector de cuentas de Google no está disponible en este móvil. Prueba con este botón de Google.'
      : 'No se pudo entrar con Google. Vuelve a intentarlo.');
  });
  useEffect(() => {
    if (!nativeGoogle) return;
    takeNativeResult();
    return onNativeGoogleResult(takeNativeResult);
  }, [nativeGoogle]);

  // Sin nada que esperar antes: Safari solo abre Face ID si se pide en el mismo toque.
  const enterWithPasskey = async () => {
    setError(null);
    const result = await passkey.signIn();
    if (result.ok) onDone();
    else if (result.error) setError(result.error);
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!email || !password) return;
    stopPasskeyAutofill();
    setBusy(true);
    setError(null);
    try {
      await continueWithEmail(email, password, registrationEnabled);
      onDone();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'No se pudo conectar. Inténtalo de nuevo.');
      setBusy(false);
    }
  };

  const passkeyButton = withPasskeys && (
    <button type="button" className={`btn login__passkey${passkeyFirst ? ' btn--primary' : ''}`}
      aria-busy={passkey.busy} disabled={busy} onClick={() => void enterWithPasskey()}>
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M2.586 17.414A2 2 0 0 0 2 18.828V21a1 1 0 0 0 1 1h3a1 1 0 0 0 1-1v-1a1 1 0 0 1 1-1h1a1 1 0 0 0 1-1v-1a1 1 0 0 1 1-1h.172a2 2 0 0 0 1.414-.586l.814-.814a6.5 6.5 0 1 0-4-4z" /><circle cx="16.5" cy="7.5" r=".5" fill="currentColor" />
      </svg>
      {passkey.busy ? 'Esperando a la llave… Toca para cancelar' : passkeyButtonLabel()}
    </button>
  );

  return (
    <form className="login__form" onSubmit={submit} aria-labelledby={titleId ?? 'login-title'}>
      <h2 id={titleId ?? 'login-title'} className="login__title">Entra en Portfolio Tracker</h2>
      <p className="muted small login__lede">
        {registrationEnabled
          ? 'Si es tu primera vez, se crea tu cuenta. Tu cartera y tus listas son privadas.'
          : 'Entra con tu cuenta.'}
      </p>
      {passkeyFirst && passkeyButton}
      <fieldset className="login__fields" disabled={busy}>
        <label htmlFor="login-email">Correo electrónico</label>
        <input
          id="login-email"
          name="email"
          type="email"
          inputMode="email"
          maxLength={254}
          autoComplete={withPasskeys ? 'username webauthn' : 'username'}
          autoCapitalize="none"
          spellCheck={false}
          value={email}
          onChange={(e) => setEmail(e.target.value)}
          required
        />
        <label htmlFor="login-pass">Contraseña</label>
        <span className="login__password">
          <input
            id="login-pass"
            name="password"
            type={showPassword ? 'text' : 'password'}
            autoComplete="current-password"
            maxLength={200}
            aria-describedby={registrationEnabled ? 'password-help' : undefined}
            value={password}
            onChange={(e) => setPassword(e.target.value)}
            required
          />
          <button type="button" className="btn btn--ghost login__show" aria-pressed={showPassword}
            aria-label={showPassword ? 'Ocultar contraseña' : 'Mostrar contraseña'}
            onClick={() => setShowPassword((shown) => !shown)}>
            {showPassword ? 'Ocultar' : 'Mostrar'}
          </button>
        </span>
        {registrationEnabled && (
          <p id="password-help" className="muted small">Para una cuenta nueva, entre {MIN_PASSWORD} y 72 caracteres. Puedes usar una frase.</p>
        )}
      </fieldset>
      {error && <p className="error-box" role="alert">{error}</p>}
      <button type="submit" className="btn btn--primary" disabled={busy || !email || !password}>
        {busy ? 'Un momento…' : 'Continuar'}
      </button>
      {googleClientId && nativeGoogle && !nativeFailed ? (
        <button type="button" className="btn login__google-native" disabled={busy}
          onClick={() => startNativeGoogleSignIn(googleClientId)}>
          <GoogleMark />
          Continuar con Google
        </button>
      ) : googleClientId && (
        <GoogleSignInButton
          clientId={googleClientId}
          text="continue_with"
          onCredential={(credential) => void enterWithGoogle(credential)}
          onError={() => setError('No se pudo entrar con Google. Vuelve a intentarlo.')}
        />
      )}
      {!passkeyFirst && passkeyButton}
      <p className="muted small login__terms">
        Al continuar aceptas las <a href="/condiciones.html">condiciones de uso</a> y la <a href="/privacidad.html">privacidad</a>.
      </p>
    </form>
  );
}

/** La «G» de Google para el botón del selector de cuentas nativo (como el botón de la web). */
function GoogleMark() {
  return (
    <svg width="18" height="18" viewBox="0 0 48 48" aria-hidden="true">
      <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z" />
      <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z" />
      <path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z" />
      <path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z" />
    </svg>
  );
}
