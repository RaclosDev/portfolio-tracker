import { EMBED } from './demo/embed.ts'; // antes que nada: cambia el almacenamiento si va dentro de la portada
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router';
import { App } from './App.tsx';
import { DEMO } from './api/client.ts';
import { ErrorBoundary } from './components/ErrorBoundary.tsx';
import { FeedbackHost } from './components/feedback.tsx';
import { Gate } from './features/auth/Gate.tsx';
import { installTooltips } from './components/tooltips.ts';
import { installErrorReporting } from './lib/errorReporting.ts';
import { registerServiceWorker } from './lib/push.ts';
import '@fontsource-variable/inter';
import '@fontsource/permanent-marker'; // solo se descargan si se elige la skin «Papel»
import '@fontsource/anton';
import './styles.css';
import './skin-paper.css';

const queryClient = new QueryClient({
  // staleTime corto: lo que trae el arranque conjunto no se vuelve a pedir al montar (los intervalos siguen igual).
  defaultOptions: { queries: { refetchOnWindowFocus: true, retry: 1, staleTime: 5_000 } },
});

if (!EMBED) registerServiceWorker();
installTooltips();
installErrorReporting();

// Tras una publicación los trozos de la versión anterior dejan de existir: si uno no carga, se
// recarga para coger la nueva (una vez por minuto como mucho, para no entrar en bucle).
window.addEventListener('vite:preloadError', () => {
  const last = Number(sessionStorage.getItem('watchlist.chunkReload') ?? 0);
  if (Date.now() - last < 60_000) return;
  sessionStorage.setItem('watchlist.chunkReload', String(Date.now()));
  location.reload();
});

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <ErrorBoundary>
      <QueryClientProvider client={queryClient}>
        {/* La demo vive bajo /demo: sus pantallas son /demo/cartera, /demo/lista/4… */}
        <BrowserRouter basename={DEMO ? '/demo' : undefined}>
          <Gate>
            <App />
          </Gate>
        </BrowserRouter>
        <FeedbackHost />
      </QueryClientProvider>
    </ErrorBoundary>
  </StrictMode>,
);
