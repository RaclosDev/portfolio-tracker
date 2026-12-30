import { useQuery, useQueryClient } from '@tanstack/react-query';
import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { Navigate, Route, Routes, useLocation, useSearchParams } from 'react-router';
import { invalidateUserData, LS_PAGE, seedFirstScreen, seedFromSnapshot } from '../../api/bootstrap.ts';
import { AppSkeleton } from '../../components/Skeleton.tsx';
import { AUTH_CHANGED, DEMO, SESSION_LOST, SESSION_MOVED, api, forgetSavedData, reloadSession, sessionHinted, type Session } from '../../api/client.ts';
import { ENTERING, reducedMotion } from './entering.ts';
import { forgetPushAccount, rememberPushAccount } from '../../lib/pushAccount.ts';
import { EnterSplash } from './brand.tsx';
import { AUTH_PATHS, RECOVERY_PATHS, safeNext } from './safeNext.ts';
import { keptSearch } from '../../lib/valueParam.ts';
import { parseRoute, rememberRoute } from '../../routes.ts';
import { AppLock } from './AppLock.tsx';
import { offerReload, preloadQuietly, withdrawReload } from '../../lib/missingChunk.ts';
import { isSaving, savedInTime } from '../../lib/saving.ts';
import { retryableLazy, SectionBoundary } from '../../lib/sectionBoundary.tsx';
import { authBackground } from './authOverlay.ts';

// La portada y las páginas de acceso (con el botón de Google) van aparte: quien ya tiene sesión no las descarga.
const loadLanding = () => import('./Landing.tsx');
const loadAuthPage = () => import('./AuthPage.tsx');
const Landing = lazy(() => loadLanding().then((m) => ({ default: m.Landing })));
const AuthPage = lazy(() => loadAuthPage().then((m) => ({ default: m.AuthPage })));
const AuthDialog = lazy(() => loadAuthPage().then((m) => ({ default: m.AuthDialog })));
const loadExpired = () => import('./SessionExpiredDialog.tsx').then((m) => ({ default: m.SessionExpiredDialog }));
const SessionExpiredDialog = retryableLazy(loadExpired);
/** Lo que se espera, con la sesión abierta, para bajar en un rato libre el aviso de sesión caducada. */
const EXPIRED_DELAY = 4_000;
const loadRecovery = () => import('./PasswordRecovery.tsx');
const ForgotPasswordPage = lazy(() => loadRecovery().then((m) => ({ default: m.ForgotPasswordPage })));
const ResetPasswordPage = lazy(() => loadRecovery().then((m) => ({ default: m.ResetPasswordPage })));
// Sin una cuenta conocida en este navegador, lo más probable es que toque la portada: se pide ya, a la vez que la sesión.
// También en la app de Android y en la web instalada: la portada es la entrada en todos los sitios.
if ((localStorage.getItem(AUTH_CHANGED) ?? 'anonymous') === 'anonymous' && !DEMO) {
  const { pathname } = window.location;
  const toAuth = pathname.endsWith('/login') || pathname.endsWith('/registro');
  const toRecovery = RECOVERY_PATHS.includes(pathname);
  void (toRecovery ? loadRecovery() : toAuth ? loadAuthPage() : loadLanding()).catch(() => undefined);
}

/** Cada cuánto se vuelve a probar si el servidor no contesta al arrancar. */
const RETRY_MS = 5_000;
const RETRY_MAX_MS = 30_000;

/** Lo que se espera a saber qué cuenta ha entrado en otra pestaña; sin respuesta, se recarga. */
const CHECK_MS = 5_000;

/** ¿Hay algo que se perdería al quitar la app? Un diálogo abierto (el bloqueo no cuenta), la ficha en edición, un precio a medio escribir en la tabla, el formulario del valor o algo aún sin guardar. */
const somethingOpen = () => isSaving() || document.querySelector('dialog[open]:not(.app-lock), .sheet--editing, .cell-input, .xp form.form') !== null;

/**
 * Muestra la app solo con la sesión iniciada. Sin sesión, la entrada es la portada (en la web, la web instalada y la
 * app de Android). /login y /registro son la misma puerta de acceso: encima de la portada si se abren desde ella
 * (ver authOverlay.ts) o sola si se entra directamente (cualquier otra ruta enseña la portada).
 */
export function Gate({ children }: { children: ReactNode }) {
  const qc = useQueryClient();
  const location = useLocation();
  const { pathname } = location;
  const [params] = useSearchParams();
  /** La sesión ha caducado con algo a medio escribir: la app sigue montada debajo del aviso para volver a entrar. */
  const [expired, setExpired] = useState(false);
  const expiredRef = useRef(false);
  /** El aviso de sesión caducada no se ha podido bajar: la pantalla se queda como está. */
  const [noDialog, setNoDialog] = useState(false);
  /** La cuenta cuya copia guardada se está viendo mientras no llega la sesión. */
  const copyShown = useRef<string | null>(null);
  /**
   * La sesión se pide siempre con esta, que además pone y quita el aviso de sesión caducada; el resto de la app solo la
   * mira (`useSession`).
   */
  const loadSession = useCallback(async () => {
    const next = await api.session();
    let previous = qc.getQueryData<Session>(['session']);
    // Se estaba viendo la copia guardada con el servidor sin contestar, y al volver dice que la sesión ha caducado: con
    // algo a medio escribir se trata como cualquier otra sesión caducada, sin quitar la pantalla.
    const known = copyShown.current;
    if (!previous && known && !next.authenticated && somethingOpen()) {
      previous = { ...next, authenticated: true, user: { id: known, email: '', googleLinked: false } };
    }
    if (next.authenticated && expiredRef.current) {
      // Ha vuelto a entrar: la misma cuenta sigue donde estaba; con otra, se empieza de cero.
      if (next.user?.id !== previous?.user?.id) reloadSession('/');
      else setExpired(expiredRef.current = false);
    }
    // Sin sesión pero con la misma cuenta apuntada: así el efecto de abajo no recarga la página.
    if (next.authenticated || !previous?.user || !(expiredRef.current || (previous.authenticated && somethingOpen()))) return next;
    setExpired(expiredRef.current = true);
    return { ...next, user: previous.user };
  }, [qc]);
  const session = useQuery({
    queryKey: ['session'],
    queryFn: loadSession,
    staleTime: Infinity, retry: 2,
    // Al volver a la app, salvo que se acabe de mirar (ver `comeBack.ts`).
    refetchOnWindowFocus: (query) => (Date.now() - query.state.dataUpdatedAt > 5_000 ? 'always' : false),
    // Sin poder conectar al arrancar, se vuelve a probar solo hasta que el servidor conteste.
    refetchInterval: (query) => (query.state.data === undefined && query.state.errorUpdateCount > 0 ? Math.min(RETRY_MS * query.state.errorUpdateCount, RETRY_MAX_MS) : false),
  });
  // Quien ya entró en este navegador ve al instante su última pantalla mientras llegan la sesión y los datos.
  const [snapshotAccount] = useState(() => {
    // La pantalla de la URL pasa a ser «la última vista» antes de pintar nada: así la copia guardada y la primera
    // petición traen sus datos (un enlace a /cartera no arranca con la lista que se vio la última vez).
    rememberRoute(parseRoute(pathname));
    const known = localStorage.getItem(AUTH_CHANGED);
    return sessionStorage.getItem(ENTERING) === null && seedFromSnapshot(qc, known) ? known : null;
  });
  copyShown.current = snapshotAccount;
  const [initialAccount, setInitialAccount] = useState<string>();
  const accountId = session.data ? session.data.user?.id ?? 'anonymous' : undefined;
  /** La cuenta ha cambiado con el enlace del correo abierto: se recarga al salir de ahí, que antes perdería el enlace. */
  const [stale, setStale] = useState(false);
  const recovering = RECOVERY_PATHS.includes(pathname) && !DEMO;
  useEffect(() => { if (stale && !recovering) window.location.reload(); }, [stale, recovering]);
  useEffect(() => {
    // La demo no es una cuenta: si anotase su usuario, las pestañas abiertas de la app de verdad se recargarían.
    if (!accountId || DEMO) return;
    if (accountId === 'anonymous') forgetSavedData();
    const pinned = initialAccount ?? (snapshotAccount && accountId !== 'anonymous' ? snapshotAccount : undefined);
    if (pinned && pinned !== accountId) {
      if (recovering) {
        setStale(true);
        return;
      }
      localStorage.setItem(AUTH_CHANGED, accountId);
      window.location.reload();
      return;
    }
    setInitialAccount(accountId);
    if (localStorage.getItem(AUTH_CHANGED) !== accountId) localStorage.setItem(AUTH_CHANGED, accountId);
  }, [accountId, initialAccount, snapshotAccount, recovering]);

  // El service worker solo enseña los avisos push de la cuenta con la sesión abierta aquí (ver lib/pushAccount.ts).
  const sessionOpen = session.data?.authenticated === true;
  useEffect(() => {
    if (DEMO || !session.data) return;
    if (sessionOpen && accountId && accountId !== 'anonymous') void rememberPushAccount(accountId);
    else if (!sessionOpen) void forgetPushAccount();
  }, [accountId, sessionOpen, session.data]);

  // Ha vuelto a entrar desde otra pestaña.
  useEffect(() => {
    if (expired || !noDialog) return;
    setNoDialog(false);
    withdrawReload();
  }, [expired, noDialog]);

  // Cuando haga falta puede que ya no esté: si se publica otra versión, el servidor deja de tener el trozo de esta.
  useEffect(() => {
    if (DEMO || !sessionOpen) return;
    const load = () => void preloadQuietly(loadExpired);
    const idle = window.requestIdleCallback ?? load;
    const id = window.setTimeout(() => idle(load, { timeout: 5_000 }), EXPIRED_DELAY);
    return () => window.clearTimeout(id);
  }, [sessionOpen]);

  /** Tras volver a entrar con el aviso puesto: la misma cuenta sigue donde estaba; con otra, se empieza de cero. */
  const resume = useCallback(async () => {
    const next = await qc.fetchQuery<Session>({ queryKey: ['session'], queryFn: loadSession, staleTime: 0, retry: 5 }).catch(() => null);
    if (!next?.authenticated || !next.user) return;
    // Otra pestaña sin nada a medias ha podido apuntar que ya no hay cuenta: sin esto, aquí no se guardaría lo pendiente.
    if (localStorage.getItem(AUTH_CHANGED) !== next.user.id) localStorage.setItem(AUTH_CHANGED, next.user.id);
    // Lo que quedó sin guardar, ya: su siguiente intento podía tardar un minuto.
    void savedInTime();
    void invalidateUserData(qc);
    // Lo que se pidió con la sesión caducada y no son datos del usuario (velas, histórico) se quedaba en error.
    void qc.refetchQueries({ type: 'active', predicate: (query) => query.state.status === 'error' });
  }, [qc, loadSession]);

  useEffect(() => {
    const lost = () => {
      if (qc.getQueryData<Session>(['session'])?.authenticated && somethingOpen()) setExpired(expiredRef.current = true);
      qc.setQueryData<Session>(['session'], (previous) => previous && { ...previous, authenticated: false });
    };
    window.addEventListener(SESSION_LOST, lost);
    /** Con algo a medio escribir solo se recarga si ya no es la misma cuenta (o no se puede saber). */
    const checkAccount = async (open: string) => {
      const timeout = new Promise<null>((resolve) => { window.setTimeout(() => resolve(null), CHECK_MS); });
      const now = await Promise.race([api.cookieAccount().catch(() => null), timeout]);
      if (now !== open) window.location.reload();
    };
    const changed = (event: StorageEvent) => {
      if (DEMO || event.key !== AUTH_CHANGED) return;
      // Ha entrado en otra pestaña mientras aquí se le pedía: se sigue sin recargar, que perdería lo escrito.
      if (expiredRef.current) void resume();
      else if (recovering) setStale(true);
      // Primero llega el aviso de que la sesión ha cambiado y luego la cuenta: si es la de aquí, no hay nada que hacer.
      else if (accountId && event.newValue === accountId) return;
      // Caducada, y no cerrada a propósito (eso pasa antes por `SESSION_MOVED`): se sigue aquí hasta que haga falta entrar.
      else if (accountId && event.oldValue === accountId && event.newValue === 'anonymous' && somethingOpen()) return;
      else if (accountId && event.newValue?.startsWith(SESSION_MOVED) && somethingOpen()) void checkAccount(accountId);
      else window.location.reload();
    };
    window.addEventListener('storage', changed);
    return () => {
      window.removeEventListener(SESSION_LOST, lost);
      window.removeEventListener('storage', changed);
    };
  }, [qc, resume, accountId, recovering]);

  const authenticated = session.data?.authenticated === true;
  // Con sesión, la primera pantalla llega en una sola petición y la app se monta con todo ya en la caché.
  const firstScreen = useQuery({
    queryKey: ['bootstrap', accountId],
    queryFn: () => seedFirstScreen(qc, accountId),
    enabled: authenticated && !DEMO,
    staleTime: Infinity,
    gcTime: Infinity,
    retry: false,
    refetchOnWindowFocus: false,
  });
  useLayoutEffect(() => {
    if (!authenticated || sessionStorage.getItem(ENTERING) === null) return;
    sessionStorage.removeItem(ENTERING);
    if (reducedMotion()) return;
    const root = document.documentElement;
    root.classList.add('is-entering');
    const t = window.setTimeout(() => root.classList.remove('is-entering'), 900);
    return () => { window.clearTimeout(t); root.classList.remove('is-entering'); };
  }, [authenticated]);

  // Recuperar la contraseña no depende de la sesión: el enlace del correo vale con ella o sin ella.
  if (recovering) {
    return (
      <Suspense fallback={null}>
        {pathname === '/recuperar' ? <ForgotPasswordPage /> : <ResetPasswordPage signedIn={authenticated} />}
      </Suspense>
    );
  }
  if (stale) return null;
  const lastPage = localStorage.getItem(LS_PAGE) === 'cartera' ? 'cartera' : 'lista';
  const { data } = session;
  // Con el acceso abierto encima, debajo sigue la página de la que salió, montada tal cual.
  const background = authBackground(location);
  // Quien llega por primera vez ve la portada sin esperar al servidor (no enseña nada de ninguna cuenta). Si abre el
  // acceso antes de que conteste, la espera o el error salen ahí. Es el mismo árbol de abajo: al llegar no se remonta.
  const early = !data && !DEMO && !snapshotAccount && !sessionHinted() && (localStorage.getItem(AUTH_CHANGED) ?? 'anonymous') === 'anonymous'
    && sessionStorage.getItem(ENTERING) === null && ['/', '/login', '/registro'].includes((background ?? location).pathname);
  if (early || (data && !data.authenticated && !expired)) {
    const { googleClientId, registrationEnabled } = data ?? { googleClientId: null, registrationEnabled: true };
    const waiting = early ? { failed: session.errorUpdateCount > 0, retry: () => void session.refetch() } : undefined;
    const access = { googleClientId, registrationEnabled, waiting };
    const home = <Landing canRegister={registrationEnabled} />;
    return (
      <Suspense fallback={early ? <EnterSplash label="Cargando…" /> : null}>
        <Routes location={background ?? location}>
          <Route path="/login" element={<AuthPage {...access} />} />
          <Route path="/registro" element={registrationEnabled
            ? <AuthPage {...access} />
            : <Navigate to={{ pathname: '/login', search: params.toString() && `?${params}` }} replace />} />
          {/* Una notificación de un valor sin lista llega a «/?valor=…»: también se guarda para después de entrar. */}
          <Route path="/" element={keptSearch(location.search)
            ? <Navigate to={{ pathname: '/login', search: `?next=${encodeURIComponent('/' + keptSearch(location.search))}` }} replace />
            : home} />
          {/* Un enlace a una pantalla de la app pide entrar y, después, vuelve a ella. */}
          <Route path="*" element={parseRoute(pathname)
            ? <Navigate to={{ pathname: '/login', search: `?next=${encodeURIComponent(pathname + keptSearch(location.search))}` }} replace />
            : home} />
        </Routes>
        {background && <AuthDialog background={background} {...access} />}
      </Suspense>
    );
  }
  // Solo sin datos: con la sesión ya cargada, volver a la app con mala red no puede quitar la pantalla ni lo escrito en
  // ella. Se mira la cuenta de fallos y no `isError`: durante cada reintento el estado vuelve a «cargando».
  // Con la copia guardada a la vista tampoco: la cabecera ya dice que no hay conexión y de cuándo son los precios.
  if (!data && !snapshotAccount && session.errorUpdateCount > 0) {
    return (
      <main className="login">
        <div className="login__card">
          <h1>Portfolio Tracker</h1>
          <p className="error-box">No se puede conectar con el servidor. Reintentando…</p>
          <button type="button" className="btn btn--primary" onClick={() => void session.refetch()}>
            Reintentar
          </button>
        </div>
      </main>
    );
  }
  const notice = expired && data && !noDialog && (
    <SectionBoundary label="el acceso" asToast onReset={() => {
      SessionExpiredDialog.retry();
      setNoDialog(true);
      // Sin límite de tiempo: hasta recargar no se puede volver a entrar ni guardar.
      offerReload('Tu sesión ha caducado. Recarga para volver a entrar.', 86_400_000);
    }}>
      <Suspense fallback={null}>
        <SessionExpiredDialog googleClientId={data.googleClientId} onSignedIn={() => void resume()}
          onLeave={() => setExpired(expiredRef.current = false)} />
      </Suspense>
    </SectionBoundary>
  );
  const app = (
    <>
      {children}
      {DEMO ? notice : <AppLock>{notice}</AppLock>}
    </>
  );
  if (!data && snapshotAccount) return app;
  if (!data) {
    // Quien ya entró otras veces ve la app tomando forma; la pantalla del logo queda para el paso desde la portada.
    const known = (localStorage.getItem(AUTH_CHANGED) ?? 'anonymous') !== 'anonymous';
    if (known && sessionStorage.getItem(ENTERING) === null) return <AppSkeleton page={lastPage} />;
    return <EnterSplash label="Cargando…" instant={sessionStorage.getItem(ENTERING) !== null} />;
  }
  // Con la sesión ya abierta, las páginas de acceso llevan a su destino.
  if (AUTH_PATHS.includes(pathname)) {
    const to = safeNext(params.get('next'));
    return to === '/' ? <Navigate to="/" replace /> : <FullRedirect to={to} />;
  }
  if (!DEMO && firstScreen.isPending && !snapshotAccount) return <AppSkeleton page={lastPage} />;
  return app;
}

/** Fuera de la portada de la app (p. ej. /demo, que decide su modo al cargar) el destino se abre con una carga completa. */
function FullRedirect({ to }: { to: string }) {
  useEffect(() => { window.location.replace(to); }, [to]);
  return null;
}
