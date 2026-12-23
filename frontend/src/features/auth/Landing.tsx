import { useEffect, useRef, type MouseEvent, useState } from 'react';
import { Link, useNavigate, type To } from 'react-router';
import { reloadSession } from '../../api/client.ts';
import { applyColors } from '../../lib/theme.ts';
import { useAuthLinkState } from './authOverlay.ts';
import { Brand } from './brand.tsx';
import { ENTERING } from './entering.ts';
import { ScrollArrow } from './ScrollArrow.tsx';
import { TickerWall } from './TickerWall.tsx';
import { DemoProvider, Features, LiveApp, WatchDemo } from './LandingDemos.tsx';
import { PASSKEY_ERROR_STATE, PASSKEY_TRIED_STATE, quickPasskeyWanted } from './passkeyDevice.ts';
import './family.css';
import './landing.css';
import './landing-fam.css';

/*
 * Portada pública: lo que ve quien llega sin sesión. Hermana de las de Ascension, LoopDeck y PorrApp: un muro de
 * valores de ejemplo detrás del titular y, debajo, minidemos que se tocan (LandingDemos.tsx): tu precio sobre la
 * barra, la aplicación en pequeño y lo que lleva dentro. «Entrar» y «Crear cuenta» abren el acceso encima de la portada, sin dejarla (ver authOverlay.ts).
 */

// Las secciones en el orden de la página y después la demo entera, como en las otras tres apps.
const SECTIONS = [
  { href: '#como-funciona', label: 'Cómo funciona' },
  { href: '#pruebalo', label: 'Pruébalo' },
  { href: '#funciones', label: 'Funciones' },
  { href: '/demo', label: 'Demo' },
];

/**
 * «Entrar» en un dispositivo que ya entró con llave: la pide en ese mismo toque, con el reto ya pedido
 * (Safari no abre Face ID si antes hay que esperar al servidor). El código se carga aparte y solo en esos
 * dispositivos. Si la cierran, se abre el acceso de siempre sin volver a pedirla.
 */
function usePasskeyOnTap(to: To, state: object) {
  const navigate = useNavigate();
  const tap = useRef<typeof import('./passkeyOnTap.ts') | null>(null);
  useEffect(() => {
    if (!quickPasskeyWanted()) return;
    let cancelled = false;
    let stop: (() => void) | undefined;
    void import('./passkeyOnTap.ts').then((module) => {
      if (cancelled) return;
      tap.current = module;
      stop = module.preparePasskeyTap();
    }).catch(() => undefined);
    return () => {
      cancelled = true;
      stop?.();
      tap.current = null;
    };
  }, []);
  return (event: MouseEvent) => {
    const module = tap.current;
    const ceremony = module?.takePasskeyTap();
    if (!module || !ceremony) return;
    event.preventDefault();
    void module.signInWithPasskey({ automatic: true, ceremony }).then((result) => {
      if (result.ok) {
        sessionStorage.setItem(ENTERING, '1');
        reloadSession('/');
      } else {
        navigate(to, { state: { ...state, [PASSKEY_TRIED_STATE]: true, [PASSKEY_ERROR_STATE]: result.error } });
      }
    });
  };
}

export function Landing({ canRegister }: { canRegister: boolean }) {
  const demoRef = useRef<HTMLElement>(null);
  /** Primer pintado: lo de abajo se maqueta en el primer rato libre (ver `.pt-page--first`). Con ancla, ya. */
  const [first, setFirst] = useState(() => !window.location.hash);
  useEffect(() => {
    // Al abrir `/#funciones`, el navegador busca la sección antes de que la app la pinte: se baja aquí.
    if (window.location.hash) document.getElementById(window.location.hash.slice(1))?.scrollIntoView();
    const settle = () => setFirst(false);
    if (!('requestIdleCallback' in window)) { const t = setTimeout(settle, 300); return () => clearTimeout(t); }
    const id = requestIdleCallback(settle, { timeout: 2000 });
    return () => cancelIdleCallback(id);
  }, []);
  const signUp = canRegister ? '/registro' : '/login';
  // El acceso se abre encima de la portada: la dirección cambia, la portada sigue debajo.
  const authState = useAuthLinkState();
  const passkeyOnTap = usePasskeyOnTap('/login', authState);
  // Sin sesión no hay ajustes que apliquen los colores: las demos usan los de serie con su contraste calculado.
  useEffect(() => applyColors(undefined), []);
  // La marca sube arriba del todo sin recargar la portada.
  const toTop = (event: MouseEvent) => {
    event.preventDefault();
    const smooth = !window.matchMedia?.('(prefers-reduced-motion: reduce)').matches;
    window.scrollTo({ top: 0, behavior: smooth ? 'smooth' : 'instant' });
    if (window.location.hash) window.history.replaceState(window.history.state, '', window.location.pathname + window.location.search);
  };

  return (
    <div className={`lp pt-page fam${first ? ' pt-page--first' : ''}`}>
      {/* Con el teclado, lo primero: saltar la cabecera hasta el contenido (el héroe, con el título de la página). */}
      <a className="skip-link" href="#contenido">Saltar al contenido</a>
      {/* La misma cabecera que Ascension, LoopDeck y PorrApp: marca; secciones, demo y «Entrar». */}
      <header className="fam-container fam-header">
        <Brand onClick={toTop} />
        <div className="fam-header__end">
          <nav className="fam-nav" aria-label="Secciones">
            {SECTIONS.map((section) => (
              <a key={section.href} className="fam-navlink" href={section.href}>{section.label}</a>
            ))}
          </nav>
          <Link id="lp-login" className="fam-btn fam-btn--ink fam-entrar" to="/login" state={authState} onClick={passkeyOnTap}>Entrar</Link>
        </div>
      </header>

      {/* Todo lo de la página va en <main>, también el héroe con el <h1>: antes quedaba fuera y el lector de pantalla
          que salta al contenido principal se lo perdía. */}
      <main id="contenido" tabIndex={-1}>
      <section className="pt-hero" aria-labelledby="lp-title">
        <TickerWall />
        <div className="pt-hero__copy">
          <h1 id="lp-title" className="fam-h1 pt-hero__title">
            Ponle precio a tus <em>próximas compras.</em>
          </h1>
          <p className="fam-lede">
            Vigila acciones, ETF y fondos con hasta tres precios de compra y tres de venta por valor y mira de un vistazo cuánto le
            falta a cada uno. Cuando compras, la misma aplicación lleva tu cartera.
          </p>
          <div className="fam-cta-row">
            <Link className="fam-btn fam-btn--ink fam-btn--lg" to={signUp} state={authState}>
              {canRegister ? 'Crear mi cuenta gratis' : 'Entrar'}
            </Link>
            <a className="fam-btn fam-btn--lg" href="/demo">Probar la demo</a>
          </div>
        </div>
        <p className="pt-hero__note">Valores y precios de ejemplo</p>
      </section>
      <ScrollArrow sections=".pt-page main > .fam-container > section" />

      <DemoProvider watch={demoRef}>
      <div className="fam-container">
        <section id="como-funciona" className="pt-sec pt-how pt-how--wide" aria-labelledby="lp-how-title" ref={demoRef}>
          <div className="pt-how__head">
            <p className="pt-eyebrow">Cómo funciona</p>
            <h2 id="lp-how-title" className="fam-h2">Marca tu precio.<br />Mira cuánto falta.</h2>
            <p className="pt-lead">
              Hasta tres precios de compra y tres de venta por valor. La lista enseña cuánto le falta a la cotización para llegar a
              cada uno, con lo más cercano arriba, y cuando uno llega te avisa en el móvil sin tener la aplicación abierta.
            </p>
          </div>
          <div><WatchDemo /></div>
        </section>

        <section id="pruebalo" className="pt-sec lp-screens" aria-labelledby="lp-screens-title">
          <div className="lp-screens__head">
            <div>
              <p className="pt-eyebrow">Pruébalo</p>
              <h2 id="lp-screens-title" className="fam-h2">De la vigilancia<br />al registro.</h2>
            </div>
            <a className="fam-btn" href="/demo">
              Abrir la demo completa
              <svg width="14" height="14" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M7 17 17 7M8 7h9v9" /></svg>
            </a>
          </div>
          <LiveApp />
        </section>

        <section id="funciones" className="pt-sec lp-details" aria-labelledby="lp-details-title">
          <p className="pt-eyebrow">Funciones</p>
          <h2 id="lp-details-title" className="fam-h2">Lo que lleva dentro</h2>
          <Features />
          <p className="lp-details__limit">
            Hace seguimiento y nada más: no envía órdenes a ningún bróker ni recomienda qué comprar.
          </p>
        </section>

        <section className="pt-close" aria-labelledby="lp-cta-title">
          <div>
            <h2 id="lp-cta-title" className="fam-h2">Tu cartera,<br /><em>en una cuenta privada.</em></h2>
            <p className="pt-lead">Empiezas con una cuenta vacía: añade los valores que sigues, ponles precio y deja que la lista te diga cuándo mirar.</p>
          </div>
          <div className="fam-cta-row">
            <Link className="fam-btn fam-btn--ink fam-btn--lg" to={signUp} state={authState}>
              {canRegister ? 'Crear cuenta gratis' : 'Entrar'}
            </Link>
            <a className="fam-btn fam-btn--lg" href="/demo">Probar la demo</a>
          </div>
        </section>
      </div>
      </DemoProvider>
      </main>

      <footer className="fam-container fam-footer">
        <span className="fam-brand"><span>Portfolio Tracker</span></span>
        <p className="fam-footer__links">
          <span>Tus precios, a la vista.</span>
          <a className="fam-link" href="/demo">Demo</a>
          <Link className="fam-link" to="/login" state={authState}>Entrar</Link>
          <a className="fam-link" href="/privacidad.html">Privacidad</a>
          <a className="fam-link" href="/condiciones.html">Condiciones de uso</a>
        </p>
      </footer>
    </div>
  );
}
