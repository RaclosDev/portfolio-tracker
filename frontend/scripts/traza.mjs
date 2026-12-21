// Traduce la traza de un error del navegador (Sentry o el registro) a archivo y línea del código.
//   git checkout <versión que daba el error>; npm ci; pbpaste | node scripts/traza.mjs   (o: node scripts/traza.mjs traza.txt)
// Compila con mapas en una carpeta temporal: los mapas no se publican, y los nombres de los trozos salen iguales.
import { execSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { SourceMap } from 'node:module';
import { join } from 'node:path';

const trace = readFileSync(process.argv[2] ?? 0, 'utf8').replaceAll(' ⏎ ', '\n');
const out = mkdtempSync(join('node_modules', '.traza-'));
try {
  execSync(`npx vite build --sourcemap hidden --logLevel error --emptyOutDir --outDir "${out}"`, { stdio: ['ignore', 'ignore', 'inherit'] });
  const maps = new Map();
  console.log(trace.replace(/(?:https?:\/\/[^\s()]*)?\/assets\/([\w.-]+\.js):(\d+):(\d+)/g, (all, file, line, column) => {
    const path = join(out, 'assets', `${file}.map`);
    if (!existsSync(path)) return `${all} [no está en esta versión]`;
    if (!maps.has(file)) maps.set(file, new SourceMap(JSON.parse(readFileSync(path, 'utf8'))));
    const at = maps.get(file).findEntry(Number(line) - 1, Number(column) - 1);
    return at.originalSource ? `${at.originalSource.replace(/^(\.\.\/)+/, '')}:${at.originalLine + 1}:${at.originalColumn + 1}` : all;
  }));
} finally {
  rmSync(out, { recursive: true, force: true });
}
