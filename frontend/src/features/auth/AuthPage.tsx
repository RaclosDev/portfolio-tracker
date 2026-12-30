import { emailProblem } from './emailProblem.ts';
import { GoogleLogin, GoogleOAuthProvider } from '@react-oauth/google';
import { useEffect, useEffectEvent, useRef, useState, type FormEvent } from 'react';
import { useLocation, useNavigate, useSearchParams, type Location } from 'react-router';
import { ApiError, api, reloadSession } from '../../api/client.ts';
import { EnterSplash } from './brand.tsx';
import { ENTERING, reducedMotion } from './entering.ts';
import {
  nativeGoogleSignInAvailable,
  onNativeGoogleResult,
  startNativeGoogleSignIn,
  takeNativeGoogleResult,
} from '../../lib/androidGoogleSignIn.ts';
import { RECOVERY_EMAIL, safeNext } from './safeNext.ts';
import { continueWithEmail } from './continueWithEmail.ts';
import { deviceHasPasskey, PASSKEY_ERROR_STATE, PASSKEY_TRIED_STATE } from './passkeyDevice.ts';
import { usePasskeyAutoSignIn, useConditionalPasskey, usePasskeyButton } from './usePasskeys.ts';
import { passkeyButtonLabel, passkeysSupported } from './webauthn.ts';
import { AccessShell, usePageTitle } from './AccessShell.tsx';
import { EyeIcon, EyeOffIcon } from './eyeIcons.tsx';
import { useRefocus } from './useRefocus.ts';
import './family.css';
import './landing.css';
import './landing-fam.css';
import { onOwnCancel } from '../../lib/ownCancel.ts';

interface AccessProps {
  googleClientId: string | null;
  registrationEnabled: boolean;
  /** El servidor aún no ha dicho cómo se entra (o no contesta). */
  waiting?: { failed: boolean; retry: () => void };
}

/** El hueco del formulario mientras no se sabe si hay Google o si se puede registrar. */
function AccessWaiting({ waiting, heading: Heading, titleId }: { waiting: NonNullable<AccessProps['waiting']>; heading: 'h1' | 'h2'; titleId: string }) {
  return (
    <div className="fam-access fam-access--waiting" aria-busy={!waiting.failed}>
      <Heading id={titleId} tabIndex={-1} className="fam-access__title">Entra en Portfolio Tracker</Heading>
      <p className="fam-access__sub" role="status">{waiting.failed ? 'No se puede conectar con el servidor.' : 'Conectando…'}</p>
      {waiting.failed && <button type="button" className="fam-access__btn" onClick={waiting.retry}>Reintentar</button>}
    </div>
  );
}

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
 * misma puerta: con un correo que ya tiene cuenta se entra y, si no, se crea. Con la cabecera y el muro de la portada.
 */
export function AuthPage({ googleClientId, registrationEnabled, waiting }: AccessProps) {
  const { leaving, finish } = useFinish();
  usePageTitle('Entrar · Portfolio Tracker');

  return (
    <AccessShell leaving={leaving} overlay={leaving && <EnterSplash />}>
      {waiting ? <AccessWaiting waiting={waiting} heading="h1" titleId="login-title" /> : (
        <AccessForm active={!leaving} onDone={finish} googleClientId={googleClientId}
          registrationEnabled={registrationEnabled} heading="h1" />
      )}
      <a className="fam-access__btn fam-access-demo" href="/demo">Probar la demo sin registrarte</a>
    </AccessShell>
  );
}

/**
 * El acceso abierto encima de la portada (ver authOverlay.ts). Cerrarlo vuelve atrás en el historial, como el botón
 * «Atrás»; si se llegó sin historial (un enlace con el estado guardado), deja la portada sin el acceso.
 */
export function AuthDialog({ background, googleClientId, registrationEnabled, waiting }: AccessProps & {
  background: Location;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const navigate = useNavigate();
  const location = useLocation();
  const { leaving, finish } = useFinish();

  useEffect(() => {
    const el = ref.current!;
    if (!el.open) el.showModal();
    // El navegador enfoca la ✕, con su aro: mejor el título, que en el móvil tampoco abre el teclado.
    el.querySelector<HTMLElement>('.fam-access__title')?.focus();
    return () => el.close();
  }, []);

  // Al llegar el formulario, el título en el que estaba el foco se cambia por el suyo.
  const pending = !!waiting;
  useEffect(() => {
    if (!pending && document.activeElement === document.body) ref.current?.querySelector<HTMLElement>('.fam-access__title')?.focus();
  }, [pending]);

  const close = () => {
    if (leaving) return;
    if (location.key !== 'default') navigate(-1);
    else navigate(background, { replace: true });
  };

  return (
    <dialog
      ref={ref}
      className="auth-dialog fam-access-dialog"
      aria-labelledby="auth-title"
      onCancel={onOwnCancel(close)}
      onMouseDown={(e) => { if (e.target === ref.current) close(); }}
    >
      {/* La ventana común (family.css, «Acceso único»): la X, la tarjeta y, debajo, la demo. */}
      <div className="fam-access-dialog__body" inert={leaving}>
        <button type="button" className="fam-access__close" onClick={close} aria-label="Cerrar">
          <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" strokeWidth="2"
            strokeLinecap="round" aria-hidden="true"><path d="M18 6 6 18M6 6l12 12" /></svg>
        </button>
        {waiting ? <AccessWaiting waiting={waiting} heading="h2" titleId="auth-title" /> : (
          <AccessForm active={!leaving} onDone={finish} googleClientId={googleClientId}
            registrationEnabled={registrationEnabled} heading="h2" titleId="auth-title" />
        )}
        <a className="fam-access__btn fam-access-demo" href="/demo">Probar la demo sin registrarte</a>
      </div>
      {leaving && <EnterSplash />}
    </dialog>
  );
}

/**
 * Puerta única, la tarjeta de acceso común de las cuatro apps (`.fam-access`, en family.css): Google, correo y
 * contraseña («Continuar» entra si la cuenta existe y, si no, la crea) y llave de acceso. Si el dispositivo ya entró
 * con una llave, su botón va el primero y se abre solo donde el navegador lo permite.
 */
export function AccessForm({ active, onDone, googleClientId, registrationEnabled, heading: Heading, titleId = 'login-title', inert, keepPage }:
AccessProps & {
  active: boolean; onDone: () => void; heading: 'h1' | 'h2'; titleId?: string; inert?: boolean;
  /** Debajo hay algo a medio escribir: recuperar la contraseña se abre en otra pestaña. */
  keepPage?: boolean;
}) {
  const location = useLocation();
  const navigate = useNavigate();
  const [password, setPassword] = useState('');
  const [showPassword, setShowPassword] = useState(false);
  const signingUp = registrationEnabled && location.pathname.endsWith('/registro');
  const entryState = location.state as Record<string, unknown> | null;
  const [email, setEmail] = useState(() => (typeof entryState?.email === 'string' ? entryState.email : ''));
  const [error, setError] = useState<string | null>(() => {
    const rejected = entryState?.[PASSKEY_ERROR_STATE];
    return typeof rejected === 'string' ? rejected : null;
  });
  // Con las cookies bloqueadas (lo está todo el almacenamiento, ver `browserStorage.ts`) se entraba y se volvía a la portada sin decir nada.
  const shownError = localStorage instanceof Storage ? error : 'Tu navegador tiene las cookies bloqueadas. Actívalas para poder entrar.';
  const [busy, setBusy] = useState(false);
  const refocus = useRefocus(busy);
  // App de Android: selector de cuentas nativo; si falla, el botón de Google de la web. Con algo a medio escribir, el
  // de la web: el nativo vuelve recargando la página.
  const [nativeGoogle] = useState(() => !keepPage && nativeGoogleSignInAvailable());
  const [nativeFailed, setNativeFailed] = useState(false);
  const [googleDown, setGoogleDown] = useState(false);

  // Llaves de acceso. Si ya se pidió al tocar «Entrar» en la portada, no se vuelve a abrir sola.
  const [withPasskeys] = useState(passkeysSupported);
  const [passkeyFirst] = useState(deviceHasPasskey);
  const tried = entryState?.[PASSKEY_TRIED_STATE] === true;
  // El aviso ya está en pantalla: fuera del historial, para que no salga otra vez al recargar.
  const forgetRejection = useEffectEvent(() => {
    if (entryState?.[PASSKEY_ERROR_STATE]) navigate(location, { replace: true, state: { ...entryState, [PASSKEY_ERROR_STATE]: undefined } });
  });
  useEffect(() => forgetRejection(), []);
  const passkeyVisible = active && withPasskeys && !busy;
  usePasskeyAutoSignIn(active && withPasskeys && !tried, onDone, setError);
  const passkey = usePasskeyButton(passkeyVisible);
  // El navegador solo admite una petición a la vez: al acabar la del botón, se vuelve a ofrecer en el correo.
  const stopPasskeyAutofill = useConditionalPasskey(passkeyVisible && !passkey.busy, onDone, setError);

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

  const [fieldError, setFieldError] = useState<{ id: string; text: string } | null>(null);
  const invalid = (id: string) => (fieldError?.id === id ? { 'aria-invalid': true, 'aria-describedby': `${id}-error` } as const : {});
  const fieldMessage = (id: string) => fieldError?.id === id && <span id={`${id}-error`} className="fam-access__error" role="alert">{fieldError.text}</span>;
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    // Como en las otras apps: «Continuar» siempre activo; lo que falte se dice al pulsarlo.
    const missing = emailProblem(email);
    if (missing || !password) {
      setError(null);
      setFieldError(missing ? { id: 'login-email', text: missing } : { id: 'login-pass', text: 'Escribe tu contraseña.' });
      document.getElementById(missing ? 'login-email' : 'login-pass')?.focus();
      return;
    }
    stopPasskeyAutofill();
    setBusy(true);
    setError(null);
    try {
      await continueWithEmail(email, password, registrationEnabled);
      onDone();
    } catch (err) {
      setError(err instanceof ApiError ? err.message : 'No se pudo conectar. Inténtalo de nuevo.');
      refocus.current = 'login-pass';
      setBusy(false);
    }
  };

  const passkeyButton = withPasskeys && (
    <button type="button" className="fam-access__btn" aria-busy={passkey.busy} disabled={busy}
      onClick={() => void enterWithPasskey()}>
      <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
        <path d="M2.586 17.414A2 2 0 0 0 2 18.828V21a1 1 0 0 0 1 1h3a1 1 0 0 0 1-1v-1a1 1 0 0 1 1-1h1a1 1 0 0 0 1-1v-1a1 1 0 0 1 1-1h.172a2 2 0 0 0 1.414-.586l.814-.814a6.5 6.5 0 1 0-4-4z" /><circle cx="16.5" cy="7.5" r=".5" fill="currentColor" />
      </svg>
      {passkey.busy ? 'Esperando a la llave… Toca para cancelar' : passkeyButtonLabel()}
    </button>
  );

  const google = googleClientId && (nativeGoogle && !nativeFailed ? (
    <button type="button" className="fam-access__btn" disabled={busy}
      onClick={() => startNativeGoogleSignIn(googleClientId)}>
      <GoogleMark />
      Continuar con Google
    </button>
  ) : googleDown ? (
    <>
      <button type="button" className="fam-access__btn" disabled>
        <GoogleMark />
        Continuar con Google
      </button>
      <p className="fam-access__hint" role="status">Google no está disponible ahora. Entra con tu email.</p>
    </>
  ) : (
    <GoogleOAuthProvider clientId={googleClientId} locale="es" onScriptLoadError={() => setGoogleDown(true)}>
      {/* La cara común del botón; el de Google (un iframe que no se puede retocar) va encima, casi transparente,
          y es el que recibe el clic. */}
      <div className="fam-google">
        <span className="fam-access__btn fam-google__face" aria-hidden="true">
          <GoogleMark />
          Continuar con Google
        </span>
        <div className="fam-google__hit">
          <GoogleLogin
            text="continue_with"
            shape="rectangular"
            size="large"
            width={400}
            onSuccess={({ credential }) => (credential
              ? void enterWithGoogle(credential)
              : setError('No se pudo entrar con Google. Vuelve a intentarlo.'))}
            onError={() => setError('No se pudo entrar con Google. Vuelve a intentarlo.')}
          />
        </div>
      </div>
    </GoogleOAuthProvider>
  ));

  return (
    <div className="fam-access" inert={inert}>
      <Heading id={titleId} tabIndex={-1} className="fam-access__title">Entra en Portfolio Tracker</Heading>
      <p className="fam-access__sub">
        {registrationEnabled ? 'Si es tu primera vez, se crea tu cuenta.' : 'Entra con tu cuenta.'}
      </p>
      {passkeyFirst && passkeyButton}
      {google}
      {(google || passkeyFirst) && <p className="fam-access__divider">o con tu email</p>}
      <form className="fam-access__form" onSubmit={submit} aria-labelledby={titleId} noValidate>
        <label className="fam-access__field">
          <span id={`${titleId}-email`}>Email</span>
          <input
            id="login-email"
            data-autofocus
            aria-labelledby={`${titleId}-email`}
            className="fam-access__input"
            name="email"
            type="email"
            inputMode="email"
            maxLength={254}
            autoComplete={withPasskeys ? 'username webauthn' : 'username'}
            autoCapitalize="none"
            spellCheck={false}
            value={email}
            {...invalid('login-email')}
            onChange={(e) => { setEmail(e.target.value); setFieldError(null); }}
            disabled={busy}
            required
          />
          {fieldMessage('login-email')}
        </label>
        <label className="fam-access__field">
          <span id={`${titleId}-pass`}>Contraseña</span>
          <span className="fam-access__password">
            <input
              id="login-pass"
              className="fam-access__input"
              name="password"
              type={showPassword ? 'text' : 'password'}
              // Una sola puerta para entrar y para crear la cuenta. Quien llega por «Crear mi cuenta» (/registro) recibe
              // del gestor de contraseñas una nueva y segura; desde «Entrar», la que ya tenía guardada.
              autoComplete={signingUp ? 'new-password' : 'current-password'}
              maxLength={200}
              aria-labelledby={`${titleId}-pass`}
              value={password}
              {...invalid('login-pass')}
              onChange={(e) => { setPassword(e.target.value); setFieldError(null); }}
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
          {fieldMessage('login-pass')}
        </label>
        {/* Lleva el correo escrito, para no tener que repetirlo. */}
        {keepPage ? (
          // `opener`: la pestaña nueva recibe una copia de sessionStorage, y con ella el correo.
          <a className="fam-access__forgot" href="/recuperar" target="_blank" rel="opener"
            onClick={() => sessionStorage.setItem(RECOVERY_EMAIL, email.trim())}>
            ¿Has olvidado tu contraseña?
          </a>
        ) : (
          <button type="button" className="fam-access__forgot" disabled={busy}
            onClick={() => {
              const typed = { email: email.trim() };
              // También en esta entrada del historial: «Atrás» vuelve con el correo puesto.
              navigate(location, { replace: true, state: { ...entryState, ...typed } });
              navigate({ pathname: '/recuperar', search: location.search }, { state: typed });
            }}>
            ¿Has olvidado tu contraseña?
          </button>
        )}
        {shownError && <p className="fam-access__error" role="alert">{shownError}</p>}
        <button type="submit" className="fam-access__btn fam-access__btn--primary" disabled={busy}>
          {busy ? 'Un momento…' : 'Continuar'}
        </button>
      </form>
      {!passkeyFirst && passkeyButton}
      <p className="fam-access__legal">
        Al continuar aceptas las <a href="/condiciones.html">condiciones de uso</a> y la <a href="/privacidad.html">privacidad</a>.
      </p>
    </div>
  );
}

/** La «G» de Google de la cara del botón (en la web y con el selector de cuentas nativo de Android). */
function GoogleMark() {
  return (
    <svg width="16" height="16" viewBox="0 0 48 48" aria-hidden="true">
      <path fill="#EA4335" d="M24 9.5c3.54 0 6.71 1.22 9.21 3.6l6.85-6.85C35.9 2.38 30.47 0 24 0 14.62 0 6.51 5.38 2.56 13.22l7.98 6.19C12.43 13.72 17.74 9.5 24 9.5z" />
      <path fill="#4285F4" d="M46.98 24.55c0-1.57-.15-3.09-.38-4.55H24v9.02h12.94c-.58 2.96-2.26 5.48-4.78 7.18l7.73 6c4.51-4.18 7.09-10.36 7.09-17.65z" />
      <path fill="#FBBC05" d="M10.53 28.59c-.48-1.45-.76-2.99-.76-4.59s.27-3.14.76-4.59l-7.98-6.19C.92 16.46 0 20.12 0 24c0 3.88.92 7.54 2.56 10.78l7.97-6.19z" />
      <path fill="#34A853" d="M24 48c6.48 0 11.93-2.13 15.89-5.81l-7.73-6c-2.15 1.45-4.92 2.3-8.16 2.3-6.26 0-11.57-4.22-13.47-9.91l-7.98 6.19C6.51 42.62 14.62 48 24 48z" />
    </svg>
  );
}
