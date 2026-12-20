// Capturas de móvil para la ficha de Google Play, del modo demo de la propia aplicación (`/demo`), como
// docs/screenshots/capture.mjs pero a 360 × 640 píxeles CSS con densidad 3 (1080 × 1920, 9:16).
// Uso, con la web servida en local (`npm run dev` o `npm run preview` en frontend/) y desde la raíz:
//      node android/store/capture-phone.mjs [origen] [light|dark]
import { createRequire } from 'node:module';
import { mkdir } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const require = createRequire(process.env.PLAYWRIGHT_PACKAGE_JSON ?? new URL('../../frontend/package.json', import.meta.url));
const { chromium } = require('@playwright/test');
const origin = new URL(process.argv[2] ?? 'http://127.0.0.1:5173').origin;
const output = fileURLToPath(new URL('./capturas/', import.meta.url));
const THEME = process.argv[3] === 'dark' ? 'dark' : 'light';
const PUBLIC = process.env.PUBLIC_ORIGIN ?? 'https://cartera.raclos.es';
const NOW = new Date(process.env.CAPTURE_NOW ?? Date.now());
const CHART_VALUE = process.env.CHART_VALUE ?? 'BBVA';
const INDICATORS = [
  { id: 'ema-50', kind: 'ema', params: { n: 50 }, color: '#2962ff' },
  { id: 'ema-200', kind: 'ema', params: { n: 200 }, color: '#e040fb' },
  { id: 'volume-20', kind: 'volume', params: { n: 20 }, color: '#2962ff' },
];
/** Avisos propios de la demo que no deben salir en las capturas (banda superior y notificaciones). */
const HIDE_CSS = '.demo-banner, .update-banner, .push-banner, [role="status"].toast, .toast { display: none !important; }';

await mkdir(output, { recursive: true });
const browser = await chromium.launch({ args: ['--lang=es-ES'] });
try {
  const context = await browser.newContext({
    viewport: { width: 360, height: 640 },
    deviceScaleFactor: 3,
    isMobile: true,
    hasTouch: true,
    userAgent: 'Mozilla/5.0 (Linux; Android 15; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/140.0 Mobile Safari/537.36',
    colorScheme: THEME,
    locale: 'es-ES',
    timezoneId: 'Europe/Madrid',
    reducedMotion: 'reduce',
    serviceWorkers: 'block',
  });
  await context.addInitScript(({ indicators, css }) => {
    localStorage.setItem('watchlist.tourSeen', '1');
    localStorage.setItem('watchlist.cartera.tourSeen', '1');
    localStorage.setItem('watchlist.velas.indicadores', JSON.stringify(indicators));
    localStorage.setItem('watchlist.velas.volumenAnadido', '1');
    localStorage.setItem('watchlist.velas.periodo', JSON.stringify('1y'));
    localStorage.setItem('watchlist.detalle.vista', 'velas');
    const style = document.createElement('style');
    style.textContent = css;
    document.addEventListener('DOMContentLoaded', () => document.head.append(style));
  }, { indicators: INDICATORS, css: HIDE_CSS });
  const proxied = new Map();
  const fromPublic = (path) => {
    if (!proxied.has(path)) {
      proxied.set(path, context.request.get(PUBLIC + path, { timeout: 30_000 }).then(
        async (res) => (res.ok() ? { body: await res.body(), contentType: res.headers()['content-type'] } : null),
        () => null,
      ));
    }
    return proxied.get(path);
  };
  await context.route('**/*', async (route) => {
    const url = new URL(route.request().url());
    if (url.origin !== origin) return route.abort();
    const isLogo = url.pathname.startsWith('/api/public/logo/');
    if (isLogo || url.pathname.startsWith('/api/public/market/demo')) {
      const res = await fromPublic(isLogo ? url.pathname : url.pathname + url.search);
      return res ? route.fulfill(res) : route.fulfill({ status: 404 });
    }
    if (url.pathname.startsWith('/api/')) return route.abort();
    return route.continue();
  });

  const page = await context.newPage();
  page.setDefaultTimeout(30_000);
  const failures = [];
  page.on('pageerror', (error) => failures.push(error.message));
  await page.clock.setFixedTime(NOW);

  let n = 0;
  const capture = async (name) => {
    await page.evaluate(() => document.fonts.ready);
    await page.waitForFunction(() => !document.querySelector('[class*="skeleton"]')
      && [...document.images].every((img) => img.complete && img.naturalWidth > 0));
    await page.waitForTimeout(1500);
    const overflow = await page.evaluate(() => document.documentElement.scrollWidth > innerWidth + 1);
    if (overflow) failures.push(`Desbordamiento horizontal en ${name}`);
    n += 1;
    const file = `${String(n).padStart(2, '0')}-${name}-${THEME}.png`;
    await page.screenshot({ path: `${output}/${file}`, animations: 'disabled' });
    console.log('Capturada', file);
  };

  await page.goto(`${origin}/demo`);
  await page.locator('button.name-btn').first().waitFor();
  await capture('lista');

  await page.locator('button.name-btn', { hasText: CHART_VALUE }).first().click();
  // En el móvil la ficha abre en «Datos»: el gráfico está en la otra pestaña.
  const chartTab = page.getByRole('button', { name: 'Gráfico', exact: true });
  await chartTab.click();
  await page.locator('.xp-candles canvas').first().waitFor();
  await page.waitForTimeout(1500);
  // El precio arriba del todo y el gráfico debajo. Se llega bajando, para que la cabecera se esconda como al
  // desplazarse con el dedo, y el puntero queda fuera del gráfico, sin la cruz.
  await page.evaluate(() => window.scrollTo(0, 0));
  await page.waitForTimeout(500);
  await chartTab.evaluate((el) => window.scrollBy(0, el.getBoundingClientRect().top - 135));
  await page.mouse.move(2, 2);
  await page.waitForTimeout(800);
  await capture('grafico');
  // En el móvil las secciones de la cartera se eligen en un desplegable: se abre cada una por su ruta.
  for (const [path, name] of [['', 'cartera'], ['/abiertas', 'posiciones'], ['/exposicion', 'exposicion'], ['/renta', 'renta']]) {
    await page.goto(`${origin}/demo/cartera${path}`);
    await page.locator('.content').first().waitFor();
    await page.waitForLoadState('networkidle', { timeout: 8000 }).catch(() => {});
    if (name === 'renta') { // el ejercicio en curso, que es el que tiene ventas
      await page.locator('#renta-year').click();
      await page.getByRole('menuitemradio', { name: new RegExp(`^${NOW.getFullYear()}`) }).click();
    }
    await capture(name);
  }

  if (failures.length) throw new Error(failures.join(' ; '));
} finally {
  await browser.close();
}
