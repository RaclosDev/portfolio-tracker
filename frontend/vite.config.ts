import { fileURLToPath } from 'node:url';
import react from '@vitejs/plugin-react';
import { defineConfig } from 'vitest/config';

// En desarrollo, /api va al backend de Spring Boot (puerto 8080 por defecto).
const apiUrl = process.env.API_URL ?? 'http://127.0.0.1:8080';

export default defineConfig({
  plugins: [react()],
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
      // Medido el 21-dic-2026: líneas 24,7 %, sentencias 24,8 %, ramas 18,7 %, funciones 19,8 %.
      thresholds: { lines: 22, statements: 22, branches: 16, functions: 17 },
    },
  },
});
