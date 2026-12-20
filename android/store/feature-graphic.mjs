// Gráfico destacado de la ficha de Google Play (1024 × 500): la marca, el nombre, el lema y dos capturas
// reales del móvil (capturas/01-lista-dark.png y 03-cartera-dark.png, de capture-phone.mjs). Uso, desde la raíz:
//      node android/store/feature-graphic.mjs
import { createRequire } from 'node:module';
import { readFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';

const require = createRequire(new URL('../../frontend/package.json', import.meta.url));
const { chromium } = require('@playwright/test');
const here = (path) => fileURLToPath(new URL(path, import.meta.url));
const png = async (path) => `data:image/png;base64,${(await readFile(here(path))).toString('base64')}`;
const mark = `data:image/svg+xml;base64,${(await readFile(here('../../frontend/public/icons/ink.svg'))).toString('base64')}`;
const left = await png('./capturas/01-lista-dark.png');
const right = await png('./capturas/03-cartera-dark.png');

// Misma composición que los gráficos de Ascension y LoopDeck: papel crema, tinta en diagonal y dos móviles.
const html = `<!doctype html>
<link href="https://fonts.googleapis.com/css2?family=Anton&family=Inter:wght@500;700&display=swap" rel="stylesheet">
<style>
  body { margin: 0; width: 1024px; height: 500px; overflow: hidden; position: relative;
         background: #f2ecd9; font-family: Inter, sans-serif; }
  .ink { position: absolute; inset: 0; background: #101827;
         clip-path: polygon(80% 0, 100% 0, 100% 100%, 52% 100%); }
  .text { position: absolute; left: 60px; top: 56px; width: 470px; color: #101827; }
  .brand { display: flex; align-items: center; gap: 18px; margin-bottom: 26px; }
  .brand img { width: 76px; height: 76px; display: block; }
  .brand span { font-family: Anton, sans-serif; font-size: 34px; letter-spacing: .5px; text-transform: uppercase; }
  .brand b { font-weight: 400; color: #2f8f74; }
  h1 { font-family: Anton, sans-serif; font-weight: 400; font-size: 60px; line-height: 1; margin: 0;
       letter-spacing: .5px; text-transform: uppercase; }
  p { font-size: 22px; font-weight: 500; line-height: 1.35; margin: 18px 0 0; max-width: 400px; }
  .phone { position: absolute; width: 176px; height: 313px; border-radius: 22px; overflow: hidden;
           border: 6px solid #05070d; box-shadow: 0 20px 44px rgba(0,0,0,.4); background: #000; }
  .phone img { width: 100%; height: 100%; object-fit: cover; object-position: top; display: block; }
  .a { left: 590px; top: 92px; transform: rotate(-4deg); }
  .b { left: 790px; top: 80px; transform: rotate(4deg); }
</style>
<div class="ink"></div>
<div class="text">
  <div class="brand"><img src="${mark}" alt=""><span>Portfolio <b>Tracker</b></span></div>
  <h1>Tus niveles<br>de compra,<br>tu cartera</h1>
  <p>Avisos en el móvil cuando un valor llega a tu precio.</p>
</div>
<div class="phone a"><img src="${left}" alt=""></div>
<div class="phone b"><img src="${right}" alt=""></div>`;

const browser = await chromium.launch();
try {
  const page = await browser.newPage({ viewport: { width: 1024, height: 500 }, deviceScaleFactor: 1 });
  await page.setContent(html);
  await page.evaluate(async () => {
    await Promise.all(['400 16px Anton', '500 16px Inter'].map((font) => document.fonts.load(font)));
    await Promise.all([...document.images].map((img) => img.decode()));
  });
  await page.screenshot({ path: here('./grafico-destacado-1024x500.png') });
  console.log('Listo: android/store/grafico-destacado-1024x500.png');
} finally {
  await browser.close();
}
