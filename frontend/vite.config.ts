import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import { join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { brotliCompressSync, constants, gzipSync } from 'node:zlib';
import react from '@vitejs/plugin-react';
import type { Plugin } from 'vite';
import { defineConfig } from 'vitest/config';

// En desarrollo, /api va al backend de Spring Boot (puerto 8080 por defecto).
const apiUrl = process.env.API_URL ?? 'http://127.0.0.1:8080';

/**
 * Deja junto a cada fichero de texto de dist/ un .br y un .gz con la máxima compresión. Spring los sirve tal cual
 * (SpaWebConfig): el servidor no comprime en cada petición con 0,1 CPU, y el navegador recibe brotli, que pesa menos
 * que el gzip que comprimía Tomcat (Cloudflare no recomprime lo que le llega en gzip).
 */
function precompress(): Plugin {
  const TEXT = /\.(?:html|js|mjs|css|svg|json|webmanifest|txt|xml)$/;
  let outDir = 'dist';
  const files = (dir: string): string[] =>
    readdirSync(dir).flatMap((name) => {
      const path = join(dir, name);
      return statSync(path).isDirectory() ? files(path) : [path];
    });
  return {
    name: 'precomprimir',
    apply: 'build',
    configResolved(config) {
      outDir = resolve(config.root, config.build.outDir);
    },
    closeBundle() {
      for (const path of files(outDir).filter((f) => TEXT.test(f))) {
        const data = readFileSync(path);
        // Por debajo de 1 KB no compensa (es el mismo umbral que server.compression).
        if (data.length < 1024) continue;
        writeFileSync(`${path}.br`, brotliCompressSync(data, {
          params: { [constants.BROTLI_PARAM_QUALITY]: 11, [constants.BROTLI_PARAM_SIZE_HINT]: data.length },
        }));
        writeFileSync(`${path}.gz`, gzipSync(data, { level: 9 }));
      }
    },
  };
}

/**
 * La letra de la app (Inter, 48 KB) se pide desde el HTML, a la vez que el JavaScript. Descubierta en la hoja de estilos
 * llegaba después que los datos: los textos cambiaban de ancho y la tabla daba un salto.
 */
function preloadFont(): Plugin {
  return {
    name: 'precargar-letra',
    apply: 'build',
    transformIndexHtml: {
      order: 'post',
      handler(_html, { bundle }) {
        const font = Object.keys(bundle ?? {}).find((f) => /inter-latin-wght-normal[^/]*\.woff2$/.test(f));
        if (!font) throw new Error('No está la letra Inter en la compilación: revisa preloadFont');
        return [{ tag: 'link', attrs: { rel: 'preload', as: 'font', type: 'font/woff2', href: `/${font}`, crossorigin: '' }, injectTo: 'head-prepend' }];
      },
    },
  };
}

export default defineConfig({
  plugins: [react(), preloadFont(), precompress()],
  resolve: { alias: { '@': fileURLToPath(new URL('./src', import.meta.url)) } },
  server: {
    port: 5173,
    strictPort: true,
    // Contra una API remota (p. ej. la demo con precios reales) el Host tiene que ser el suyo.
    proxy: { '/api': { target: apiUrl, changeOrigin: apiUrl.startsWith('https://') } },
  },
  build: {
    rolldownOptions: {
      // El código de src/shared no hace nada al importarse: así lo que la carga inicial no usa (los esquemas de zod)
      // se queda fuera aunque entre por el barril @/shared. Salvo zod.ts, que pone los mensajes en español: sin él
      // la configuración se perdería, porque quien importa `z` de ahí lo recibe directamente de zod.
      treeshake: { moduleSideEffects: (id) => (/[\\/]src[\\/]shared[\\/](?!zod\.ts$)/.test(id) ? false : undefined) },
    },
  },
  test: {
    include: ['src/**/*.test.{ts,tsx}'],
    // npm run test:coverage (lo que corre la CI). Suelos unos puntos por debajo de lo medido: avisan si la cobertura
    // cae sin querer. Cuando suba, se suben aquí en el mismo PR. Solo informes de texto y JSON: el HTML deja .js en
    // coverage/ que luego recogería el lint.
    coverage: {
      provider: 'v8',
      include: ['src/**/*.{ts,tsx}'],
      exclude: ['src/**/*.test.{ts,tsx}', 'src/**/*.d.ts'],
      reporter: ['text-summary', 'json-summary'],
      // Medido el 21-dic-2026, tras los tests de la auditoría: líneas 27,9 %, sentencias 28,0 %, ramas 21,3 %,
      // funciones 22,2 %.
      thresholds: { lines: 25, statements: 25, branches: 19, functions: 20 },
    },
  },
});
