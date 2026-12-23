import { trackKeyboardInset } from "./lib/keyboardInset.ts";
import { trackTyping } from "./lib/rootClass.ts";
import { EMBED } from "./demo/embed.ts"; // antes que nada: cambia el almacenamiento si va dentro de la portada
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { StrictMode } from "react";
import { createRoot } from "react-dom/client";
import { preload } from "react-dom";
import { BrowserRouter } from "react-router";
import { App } from "./App.tsx";
import { DEMO } from "./api/client.ts";
import { ErrorBoundary } from "./components/ErrorBoundary.tsx";
import { FeedbackHost } from "./components/feedback.tsx";
import { Gate } from "./features/auth/Gate.tsx";

// En el móvil, al tocar un campo de cifra que ya tiene un valor se selecciona entero: el cursor iba al final y lo
// tecleado se pegaba detrás («320100» acciones, «16,4217,10» de precio). Con ratón se deja como siempre, para
// poder corregir una cifra a mitad.
if (typeof window !== "undefined") {
  const touch = window.matchMedia?.("(pointer: coarse)");
  document.addEventListener("focusin", (e) => {
    const el = e.target;
    if (
      !touch?.matches ||
      !(el instanceof HTMLInputElement) ||
      !el.value ||
      !/^(decimal|numeric)$/.test(el.inputMode)
    )
      return;
    // Después del toque: si no, el navegador recoloca el cursor y deshace la selección.
    setTimeout(() => {
      if (document.activeElement === el) el.select();
    }, 0);
  });
  // Con el teclado abierto, el campo enfocado no puede quedar tapado por él ni por las barras fijas de abajo:
  // cuando el teclado termina de subir, si el campo está en el tercio de abajo se centra.
  document.addEventListener("focusin", (e) => {
    const el = e.target;
    if (
      !touch?.matches ||
      !(el instanceof HTMLElement) ||
      !el.matches(
        "input:not([type=checkbox], [type=radio], [type=button], [type=submit]), textarea, select",
      )
    )
      return;
    setTimeout(() => {
      if (document.activeElement !== el) return;
      const h = window.visualViewport?.height ?? window.innerHeight;
      if (el.getBoundingClientRect().bottom > h - 140)
        el.scrollIntoView({ block: "center", behavior: scrollBehavior() });
    }, 350);
  });
}
import { installTooltips } from "./components/tooltips.ts";
import { scrollBehavior } from "./lib/motion.ts";
import { installErrorReporting } from "./lib/errorReporting.ts";
import { installWebVitals } from "./lib/webVitals.ts";
import { openPath } from "./lib/openPath.ts";
import { registerServiceWorker } from "./lib/push.ts";
import { rememberAndroidApp } from "./lib/androidApp.ts";
import { initAndroidGoogleSignIn } from "./lib/androidGoogleSignIn.ts";
import { captureNativePushLaunch } from "./lib/nativePush.ts";
import "@fontsource-variable/inter";
import "@fontsource/permanent-marker"; // solo se descargan si se elige la skin «Papel»
import "@fontsource/anton";
import anton from "@fontsource/anton/files/anton-latin-400-normal.woff2?url";
import "./styles.css";
import "./skin-paper.css";
import { watchComeBack } from "./api/comeBack.ts";
import { preventIOSFocusZoom } from "./lib/iosNoFocusZoom.ts";

// Al tocar un campo en el iPhone sale el teclado y ya está: sin el zoom de Safari.
preventIOSFocusZoom();

const queryClient = new QueryClient({
  // staleTime corto: lo que trae el arranque conjunto no se vuelve a pedir al montar (los intervalos siguen igual).
  defaultOptions: {
    // Sin red, leer también falla y se dice: en pausa, la pantalla se quedaba cargando sin fin.
    queries: { refetchOnWindowFocus: true, retry: 1, staleTime: 5_000, networkMode: "always", refetchOnReconnect: true },
    // Sin red, guardar falla al momento y lo dice. Por defecto se quedaba en pausa («Guardando…») y se enviaba al
    // volver la conexión, aunque el formulario ya se hubiera cancelado.
    mutations: { networkMode: "always" },
  },
});
if (!EMBED) watchComeBack(queryClient);

// Dentro de la app de Google Play (android/): antes de pintar se recoge lo que la app manda en la URL
// (versión, resultado del acceso con Google, estado de los avisos) y se limpia la URL.
if (!EMBED && !DEMO) {
  initAndroidGoogleSignIn();
  captureNativePushLaunch();
  rememberAndroidApp();
}
// Sin sesión se abre la portada: la letra de sus títulos se pide ya, que descubierta en la hoja de estilos llegaba tarde
// y el titular cambiaba de tamaño a la vista.
if (location.pathname === "/" && !localStorage.getItem("cartera.session")) {
  preload(anton, { as: "font", type: "font/woff2", crossOrigin: "anonymous" });
}
if (!EMBED) registerServiceWorker((path) => void openPath(path));
installTooltips();
installErrorReporting();
if (!EMBED) installWebVitals();
trackKeyboardInset();
trackTyping();

// Tras una publicación los trozos de la versión anterior dejan de existir: si uno no carga, se
// recarga para coger la nueva (una vez por minuto como mucho, para no entrar en bucle). Sin conexión no: la recarga
// dejaba la pestaña en la página de error del navegador (no se guarda nada en caché) y se perdía lo que hubiera a
// medias. El fallo llega al límite de errores de esa parte, que avisa y deja reintentar (App.tsx).
window.addEventListener("vite:preloadError", () => {
  if (navigator.onLine === false) return;
  const last = Number(sessionStorage.getItem("watchlist.chunkReload") ?? 0);
  if (Date.now() - last < 60_000) return;
  sessionStorage.setItem("watchlist.chunkReload", String(Date.now()));
  location.reload();
});

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <ErrorBoundary>
      <QueryClientProvider client={queryClient}>
        {/* La demo vive bajo /demo: sus pantallas son /demo/cartera, /demo/lista/4… */}
        <BrowserRouter basename={DEMO ? "/demo" : undefined}>
          <Gate>
            <App />
          </Gate>
        </BrowserRouter>
        <FeedbackHost />
      </QueryClientProvider>
    </ErrorBoundary>
  </StrictMode>,
);
