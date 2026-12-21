import { defineConfig, devices } from '@playwright/test';

/**
 * Pruebas de extremo a extremo contra la API y la base reales (e2e-api/): la web compilada dentro del .jar, como en
 * producción, con PostgreSQL. No arranca el servidor: lo levanta antes la CI (trabajo e2e-api de ci.yml, que es la
 * receta) o quien las lance en local: `npx vite build`, copiar dist/ a backend/src/main/resources/static (y borrarlo
 * después: no se sube), `./mvnw package -DskipTests`, arrancar el .jar contra una base vacía y
 * `npx playwright test -c playwright.api.config.ts`. E2E_BASE_URL dice dónde está; por defecto, http://localhost:8080.
 * Cada ejecución crea una cuenta: el límite de altas por IP (RateLimitingFilter) frena a partir de unas pocas seguidas.
 * Solo escritorio: el móvil y el resto de pantallas ya los prueban las de la demo (e2e/).
 */
export default defineConfig({
  testDir: 'e2e-api',
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  reporter: process.env.CI ? [['github'], ['html', { open: 'never', outputFolder: 'playwright-report-api' }]] : 'list',
  use: {
    // localhost y no 127.0.0.1: la cookie de sesión lleva el prefijo __Secure- y el navegador solo la acepta sin
    // HTTPS en localhost.
    baseURL: process.env.E2E_BASE_URL ?? 'http://localhost:8080',
    locale: 'es-ES',
    timezoneId: 'Europe/Madrid',
    serviceWorkers: 'block',
    trace: 'retain-on-failure',
  },
  projects: [{ name: 'escritorio', use: { ...devices['Desktop Chrome'] } }],
});
