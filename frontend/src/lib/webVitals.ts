/**
 * Tiempos de la visita real: cuánto tarda en verse lo principal (LCP), en responder al tocar (INP) y cuánto se mueve
 * la página (CLS). Se mandan una vez, al salir, sin cuenta ni ruta completa: el servidor solo suma por tramos. INP es
 * la peor respuesta de la visita, que es la definición hasta 50 toques.
 */
const ENDPOINT = '/api/client-errors/vitals';

export function pageGroup(pathname: string): string {
  if (pathname === '/') return 'portada';
  const first = pathname.split('/')[1] ?? '';
  return ['demo', 'lista', 'cartera'].includes(first) ? first : 'otra';
}

/** CLS: el mayor grupo de saltos con menos de 1 s entre ellos y 5 s en total. */
export function clsTracker() {
  let worst = 0, sum = 0, first = 0, last = -Infinity;
  return {
    add(value: number, at: number) {
      if (at - last > 1000 || at - first > 5000) { sum = 0; first = at; }
      sum += value;
      last = at;
      worst = Math.max(worst, sum);
    },
    value: () => worst,
  };
}

type Entry = PerformanceEntry & { value?: number; hadRecentInput?: boolean; interactionId?: number };

export function installWebVitals(): void {
  // Una pestaña abierta en segundo plano no se pinta hasta que se mira: sus tiempos no dicen nada.
  if (!import.meta.env.PROD || typeof PerformanceObserver === 'undefined' || document.visibilityState === 'hidden') return;
  const page = pageGroup(window.location.pathname);
  const cls = clsTracker();
  let lcp: number | null = null, inp: number | null = null, sent = false;
  const kinds = PerformanceObserver.supportedEntryTypes ?? [];
  const watch = (type: string, each: (e: Entry) => void, extra?: object) => {
    if (kinds.includes(type)) new PerformanceObserver((list) => list.getEntries().forEach(each)).observe({ type, buffered: true, ...extra });
  };
  watch('largest-contentful-paint', (e) => { lcp = e.startTime; });
  watch('layout-shift', (e) => { if (!e.hadRecentInput) cls.add(e.value ?? 0, e.startTime); });
  watch('event', (e) => { if (e.interactionId) inp = Math.max(inp ?? 0, e.duration); }, { durationThreshold: 40 });
  document.addEventListener('visibilitychange', () => {
    if (sent || document.visibilityState !== 'hidden') return;
    sent = true;
    const device = window.matchMedia('(pointer: coarse)').matches ? 'movil' : 'escritorio';
    const body = JSON.stringify({ device, page, lcp, inp, cls: kinds.includes('layout-shift') ? cls.value() : null });
    navigator.sendBeacon?.(ENDPOINT, new Blob([body], { type: 'application/json' }));
  });
}
