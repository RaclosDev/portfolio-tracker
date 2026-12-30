import { expect, test, type Page } from '@playwright/test';

/*
 * Acceso sin sesión: la portada es la entrada en todos los sitios y /login y /registro son la misma puerta, encima de
 * la portada si se abren desde ella. Sin servidor: se simula lo justo de la API.
 */
async function mockApi(page: Page, calls: { url: string; body: unknown }[] = []) {
  await page.route('**/api/**', async (route) => {
    const url = new URL(route.request().url());
    const body = route.request().postDataJSON() as unknown;
    calls.push({ url: url.pathname, body });
    if (url.pathname === '/api/auth/config') return route.fulfill({ json: { googleClientId: null, registrationEnabled: true } });
    if (url.pathname === '/api/auth/session/refresh') return route.fulfill({ status: 401, json: { error: 'Sin sesión' } });
    if (url.pathname === '/api/auth/password/login') return route.fulfill({ status: 401, json: { error: 'Correo o contraseña incorrectos' } });
    if (url.pathname === '/api/auth/password/register') return route.fulfill({ status: 503, json: { error: 'Prueba: alta recibida' } });
    if (url.pathname === '/api/auth/passkeys/login/options') {
      return route.fulfill({ json: { requestId: 'r1', options: { publicKey: { challenge: 'AQID', rpId: '127.0.0.1' } } } });
    }
    return route.abort();
  });
}

const headline = (page: Page) => page.getByRole('heading', { level: 1, name: 'Ponle precio a tus próximas compras.' });

test('«Entrar» abre el acceso encima de la portada, y «Atrás» lo cierra', async ({ page }) => {
  await mockApi(page);
  await page.goto('/');
  await expect(headline(page)).toBeVisible();
  await page.getByRole('link', { name: 'Entrar', exact: true }).first().click();

  await expect(page).toHaveURL(/\/login$/);
  const dialog = page.getByRole('dialog', { name: 'Entra en Portfolio Tracker' });
  await expect(dialog).toBeVisible();
  await expect(dialog.getByLabel('Email', { exact: true })).toBeVisible();
  await expect(dialog.getByRole('button', { name: /^Entrar con .*(huella|llave|Hello|Touch ID|Face ID)/ })).toBeVisible();
  // La portada sigue montada debajo.
  await expect(headline(page)).toBeAttached();

  await page.goBack();
  await expect(page).toHaveURL(/\/$/);
  await expect(dialog).toBeHidden();
  await expect(headline(page)).toBeVisible();
});

test('«Crear mi cuenta gratis» abre la misma puerta y se cierra con ✕', async ({ page }) => {
  await mockApi(page);
  await page.goto('/');
  await page.getByRole('link', { name: 'Crear mi cuenta gratis' }).click();
  await expect(page).toHaveURL(/\/registro$/);
  const dialog = page.getByRole('dialog', { name: 'Entra en Portfolio Tracker' });
  await expect(dialog.getByText('Si es tu primera vez, se crea tu cuenta.')).toBeVisible();
  await dialog.getByRole('button', { name: 'Cerrar' }).click();
  await expect(page).toHaveURL(/\/$/);
  await expect(dialog).toBeHidden();
});

test('entrando directamente en /login se ve la página de acceso sola', async ({ page }) => {
  await mockApi(page);
  await page.goto('/login');
  await expect(page.getByRole('heading', { level: 1, name: 'Entra en Portfolio Tracker' })).toBeVisible();
  await expect(page.getByRole('form', { name: 'Entra en Portfolio Tracker' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Probar la demo sin registrarte' })).toHaveAttribute('href', '/demo');
  await expect(page.getByRole('dialog')).toHaveCount(0);
  await expect(page).toHaveTitle('Entrar · Portfolio Tracker');
});

test('«Continuar» con un correo sin cuenta la crea con esa contraseña', async ({ page }) => {
  const calls: { url: string; body: unknown }[] = [];
  await mockApi(page, calls);
  await page.goto('/login');
  await page.getByLabel('Email', { exact: true }).fill('nueva@example.com');
  await page.getByLabel('Contraseña', { exact: true }).fill('una frase bastante larga');
  await page.getByRole('button', { name: 'Continuar', exact: true }).click();
  await expect(page.getByRole('alert')).toHaveText('Prueba: alta recibida');
  const order = calls.map((c) => c.url).filter((u) => u.startsWith('/api/auth/password/'));
  expect(order).toEqual(['/api/auth/password/login', '/api/auth/password/register']);
  expect(calls.find((c) => c.url === '/api/auth/password/register')?.body)
    .toEqual({ email: 'nueva@example.com', password: 'una frase bastante larga' });
});

test('con una contraseña corta no crea la cuenta y explica el mínimo', async ({ page }) => {
  const calls: { url: string; body: unknown }[] = [];
  await mockApi(page, calls);
  await page.goto('/login');
  await page.getByLabel('Email', { exact: true }).fill('alguien@example.com');
  await page.getByLabel('Contraseña', { exact: true }).fill('corta');
  await page.getByRole('button', { name: 'Continuar', exact: true }).click();
  await expect(page.getByRole('alert')).toContainText('al menos 12 caracteres');
  expect(calls.some((c) => c.url === '/api/auth/password/register')).toBe(false);
});

test('la app de Android también abre en la portada', async ({ page }) => {
  await mockApi(page);
  await page.goto('/?app=android&version=1');
  await expect(headline(page)).toBeVisible();
  await expect(page).toHaveURL(/\/$/);
});

test('sin el botón de Google, se dice y se puede entrar con el email', async ({ page }) => {
  await mockApi(page);
  await page.route('**/api/auth/config', (route) => route.fulfill({ json: { googleClientId: 'x.apps.googleusercontent.com', registrationEnabled: true } }));
  await page.route('https://accounts.google.com/**', (route) => route.abort());
  await page.goto('/login');
  await expect(page.getByText('Google no está disponible ahora. Entra con tu email.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Continuar con Google' })).toBeDisabled();
  await expect(page.getByRole('button', { name: 'Continuar', exact: true })).toBeEnabled();
});

test('una llave borrada se avisa una vez y no se vuelve a pedir en cada visita', async ({ page }) => {
  const calls: { url: string; body: unknown }[] = [];
  await mockApi(page, calls);
  await page.route('**/api/auth/passkeys/login', (route) => {
    calls.push({ url: '/api/auth/passkeys/login', body: null });
    return route.fulfill({ status: 401, json: { error: 'No se ha podido entrar con esta llave de acceso.' } });
  });
  await page.addInitScript(() => {
    if (!sessionStorage.getItem('puesta')) localStorage.setItem('cartera.llaveEnDispositivo', '1');
    sessionStorage.setItem('puesta', '1');
    const bytes = () => new Uint8Array(8).buffer;
    navigator.credentials.get = (async () => ({
      type: 'public-key', id: 'k', rawId: bytes(), getClientExtensionResults: () => ({}),
      response: { clientDataJSON: bytes(), authenticatorData: bytes(), signature: bytes(), userHandle: null },
    })) as unknown as typeof navigator.credentials.get;
    PublicKeyCredential.isConditionalMediationAvailable = () => Promise.resolve(false);
  });
  await page.goto('/');
  await page.waitForLoadState('networkidle');
  await page.getByRole('link', { name: 'Entrar', exact: true }).first().click();
  await expect(page.getByRole('alert')).toHaveText('No se ha podido entrar con esta llave de acceso.');
  await page.goto('/login');
  await expect(page.getByRole('heading', { name: 'Entra en Portfolio Tracker' })).toBeVisible();
  await page.waitForTimeout(500);
  await expect(page.getByRole('alert')).toHaveCount(0);
  expect(calls.filter((c) => c.url === '/api/auth/passkeys/login')).toHaveLength(1);
});

test('con las cookies bloqueadas, el acceso lo dice en vez de volver a la portada sin más', async ({ page }) => {
  await page.addInitScript(() => Object.defineProperty(window, 'localStorage', { configurable: true, get: () => { throw new DOMException('', 'SecurityError'); } }));
  await page.route('**/api/**', (route) => new URL(route.request().url()).pathname === '/api/auth/config'
    ? route.fulfill({ json: { googleClientId: null, registrationEnabled: true } }) : route.fulfill({ status: 401, json: {} }));
  await page.goto('/login');
  await expect(page.getByRole('alert')).toHaveText('Tu navegador tiene las cookies bloqueadas. Actívalas para poder entrar.');
});
