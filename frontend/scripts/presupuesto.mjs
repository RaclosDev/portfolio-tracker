// Presupuesto de peso de la web compilada. Falla (y con él la CI) si la carga inicial engorda sin que nadie lo decida.
// Se mide comprimido con gzip, el peor caso (los topes se fijaron así). Se sirve en brotli a quien lo acepta (los .br
// que deja el build): se muestra al lado, solo como dato. Para subir un tope a propósito, se cambia aquí en el mismo PR.
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { gzipSync } from 'node:zlib';

const KB = 1024;
const BUDGET = {
  /** El script de entrada y lo que index.html manda precargar: lo que baja antes de pintar nada. */
  initialJs: 175 * KB,
  /** Las hojas de estilo que enlaza index.html. */
  initialCss: 36 * KB,
  /** Cualquier trozo que se carga después (el mayor es el gráfico de velas, con todo lo de TradingView: solo se baja al abrirlo). */
  lazyChunk: 140 * KB,
};

const dist = new URL('../dist/', import.meta.url);
const gz = (path) => gzipSync(readFileSync(new URL(path.replace(/^\//, ''), dist))).length;
/** El .br que sirve Spring; sin él (fichero de menos de 1 KB), el original. */
const br = (path) => {
  const file = new URL(path.replace(/^\//, ''), dist);
  const compressed = new URL(`${file.href}.br`);
  return readFileSync(existsSync(compressed) ? compressed : file).length;
};
const html = readFileSync(new URL('index.html', dist), 'utf8');
const initialJs = [...html.matchAll(/<(?:script|link rel="modulepreload")[^>]+(?:src|href)="(\/assets\/[^"]+\.js)"/g)].map((m) => m[1]);
const initialCss = [...html.matchAll(/<link rel="stylesheet"[^>]+href="(\/assets\/[^"]+\.css)"/g)].map((m) => m[1]);
const lazy = readdirSync(new URL('assets/', dist)).filter((f) => f.endsWith('.js')).map((f) => `/assets/${f}`).filter((f) => !initialJs.includes(f));
const biggest = lazy.map((f) => [f, gz(f)]).sort((a, b) => b[1] - a[1])[0];

const sum = (files, size) => files.reduce((total, f) => total + size(f), 0);
const checks = [
  ['JavaScript inicial', sum(initialJs, gz), BUDGET.initialJs, sum(initialJs, br)],
  ['Estilos iniciales', sum(initialCss, gz), BUDGET.initialCss, sum(initialCss, br)],
  [`Mayor trozo diferido (${biggest[0].replace('/assets/', '')})`, biggest[1], BUDGET.lazyChunk, br(biggest[0])],
];
let failed = false;
for (const [name, size, max, brotli] of checks) {
  const over = size > max;
  failed ||= over;
  console.log(`${over ? '✗' : '✓'} ${name}: ${(size / KB).toFixed(1)} KB de ${(max / KB).toFixed(0)} KB (brotli: ${(brotli / KB).toFixed(1)} KB)`);
}
if (!initialJs.length || !initialCss.length) {
  console.error('No se encontraron el script o los estilos de entrada en dist/index.html.');
  failed = true;
}
if (failed) {
  console.error('\nLa web compilada pasa del presupuesto de peso (scripts/presupuesto.mjs).');
  process.exit(1);
}
