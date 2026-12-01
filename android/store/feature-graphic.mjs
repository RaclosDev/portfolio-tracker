// Gráfico destacado de la ficha de Google Play (1024 × 500): la marca, el nombre, el lema y una captura
// real del móvil (capturas/01-lista-dark.png, de capture-phone.mjs). Uso, desde la raíz:
//      node android/store/feature-graphic.mjs
import { createRequire } from 'node:module';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const require = createRequire(new URL('../../frontend/package.json', import.meta.url));
const { chromium } = require('@playwright/test');
const here = (path) => fileURLToPath(new URL(path, import.meta.url));
const font = (await readFile(here('../../frontend/node_modules/@fontsource-variable/inter/files/inter-latin-wght-normal.woff2'))).toString('base64');
const shot = (await readFile(here('./capturas/01-lista-dark.png'))).toString('base64');

const html = `<!doctype html><html><head><style>
@font-face { font-family: Inter; src: url(data:font/woff2;base64,${font}) format('woff2'); font-weight: 100 900; }
* { margin: 0; box-sizing: border-box; }
body { width: 1024px; height: 500px; overflow: hidden; font-family: Inter, sans-serif; color: #f3ecdc;
  background: radial-gradient(120% 140% at 0% 0%, #1b2742 0%, #0f172a 55%, #0b0e12 100%); position: relative; }
.copy { position: absolute; left: 72px; top: 50%; transform: translateY(-50%); width: 560px; }
.mark { display: flex; align-items: center; gap: 16px; margin-bottom: 28px; }
.mark svg { width: 64px; height: 64px; }
.mark span { font-size: 24px; font-weight: 600; letter-spacing: .2px; color: #cfd6e4; }
h1 { font-size: 58px; line-height: 1.04; font-weight: 750; letter-spacing: -1.2px; }
p { margin-top: 20px; font-size: 22px; line-height: 1.4; color: #c9cfdb; max-width: 470px; }
.phone { position: absolute; right: 70px; top: 46px; width: 270px; height: 480px; border-radius: 34px; padding: 9px;
  background: #1d2230; box-shadow: 0 30px 60px rgba(0,0,0,.45), 0 0 0 1px rgba(255,255,255,.08) inset; }
.phone img { width: 100%; height: 100%; object-fit: cover; object-position: top; border-radius: 26px; display: block; }
</style></head><body>
<div class="copy">
  <div class="mark"><svg viewBox="0 0 32 32"><rect width="32" height="32" rx="7" fill="#f3ecdc"/><path d="M6 21l6-6 5 4 9-9" fill="none" stroke="#0f172a" stroke-width="3" stroke-linecap="round" stroke-linejoin="round"/></svg><span>Portfolio Tracker</span></div>
  <h1>Tus niveles de compra, tu cartera</h1>
  <p>Avisos en el móvil cuando un valor llega a tu precio.</p>
</div>
<div class="phone"><img src="data:image/png;base64,${shot}" alt=""></div>
</body></html>`;

const browser = await chromium.launch();
try {
  const page = await browser.newPage({ viewport: { width: 1024, height: 500 }, deviceScaleFactor: 1 });
  await page.setContent(html);
  await page.evaluate(() => document.fonts.ready);
  await page.screenshot({ path: here('./grafico-destacado-1024x500.png') });
  console.log('Listo: android/store/grafico-destacado-1024x500.png');
} finally {
  await browser.close();
}
