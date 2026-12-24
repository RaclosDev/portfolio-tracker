import { expect, test, type Page } from '@playwright/test';
import { mockServer } from './mockServer';

/*
 * Recuperar la contraseña: «¿Has olvidado tu contraseña?» en el acceso, /recuperar para pedir el enlace y
 * /reset-password para elegir la nueva. Sin servidor: se simula lo justo de la API.
 */
async function mockApi(page: Page, calls: { url: string; body: unknown }[] = []) {
  await page.route('**/api/**', async (route) => {
    const url = new URL(route.request().url());
    const body = route.request().postDataJSON() as unknown;
    calls.push({ url: url.pathname, body });
    if (url.pathname === '/api/auth/config') return route.fulfill({ json: { googleClientId: null, registrationEnabled: true } });
    if (url.pathname === '/api/auth/session/refresh') return route.fulfill({ status: 401, json: { error: 'Sin sesión' } });
    if (url.pathname === '/api/auth/passkeys/login/options') {
      return route.fulfill({ json: { requestId: 'r1', options: { publicKey: { challenge: 'AQID', rpId: '127.0.0.1' } } } });
    }
    if (url.pathname === '/api/auth/password/forgot') {
      return route.fulfill({ status: 202, json: { message: 'Si la cuenta existe, te hemos enviado un correo.' } });
    }
    if (url.pathname === '/api/auth/password/reset') {
      const token = (body as { token?: string }).token;
      return token === 'bueno'
        ? route.fulfill({ status: 204 })
        : route.fulfill({ status: 400, json: { error: 'El enlace no es válido o ha caducado. Pide otro.' } });
    }
    return route.abort();
  });
}

test('desde el acceso se pide el enlace con el correo ya escrito', async ({ page }) => {
  const calls: { url: string; body: unknown }[] = [];
  await mockApi(page, calls);
  await page.goto('/login');
  await page.getByLabel('Email', { exact: true }).fill('ana@example.com');
  await page.getByRole('button', { name: '¿Has olvidado tu contraseña?' }).click();

  await expect(page).toHaveURL(/\/recuperar$/);
  await expect(page).toHaveTitle('Recuperar la contraseña · Portfolio Tracker');
  await expect(page.getByRole('heading', { level: 1, name: 'Recupera tu contraseña' })).toBeVisible();
  await expect(page.getByRole('link', { name: '← Volver' })).toBeVisible();
  const email = page.getByLabel('Email', { exact: true });
  await expect(email).toHaveValue('ana@example.com');
  await page.getByRole('button', { name: 'Enviar enlace' }).click();

  await expect(page.getByRole('status')).toContainText('te hemos enviado un enlace');
  expect(calls.find((c) => c.url === '/api/auth/password/forgot')?.body).toEqual({ email: 'ana@example.com' });
  await page.getByRole('link', { name: 'Volver a iniciar sesión' }).click();
  await expect(page).toHaveURL(/\/login$/);
});

test('con el enlace del correo se elige la contraseña nueva y el token sale de la dirección', async ({ page }) => {
  const calls: { url: string; body: unknown }[] = [];
  await mockApi(page, calls);
  await page.goto('/reset-password?token=bueno');
  await expect(page.getByRole('heading', { level: 1, name: 'Elige tu contraseña' })).toBeVisible();
  await expect(page).toHaveURL(/\/reset-password$/);

  const password = page.getByLabel('Contraseña nueva');
  await password.fill('corta');
  await page.getByRole('button', { name: 'Cambiar contraseña' }).click();
  await expect(page.getByRole('alert')).toContainText('al menos 12 caracteres');
  expect(calls.some((c) => c.url === '/api/auth/password/reset')).toBe(false);

  await password.fill('una frase bastante larga');
  await page.getByRole('button', { name: 'Mostrar contraseña' }).click();
  await expect(password).toHaveAttribute('type', 'text');
  await page.getByRole('button', { name: 'Cambiar contraseña' }).click();

  await expect(page.getByRole('heading', { level: 1, name: 'Contraseña cambiada' })).toBeVisible();
  expect(calls.find((c) => c.url === '/api/auth/password/reset')?.body)
    .toEqual({ token: 'bueno', newPassword: 'una frase bastante larga' });
  await page.getByRole('link', { name: 'Iniciar sesión' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Entra en Portfolio Tracker' })).toBeVisible();
});

test('un enlace caducado lo dice y ofrece pedir otro', async ({ page }) => {
  await mockApi(page);
  await page.goto('/reset-password?token=caducado');
  await page.getByLabel('Contraseña nueva').fill('una frase bastante larga');
  await page.getByRole('button', { name: 'Cambiar contraseña' }).click();
  await expect(page.getByRole('alert')).toHaveText('El enlace no es válido o ha caducado. Pide otro.');
  await page.getByRole('button', { name: 'Pedir un enlace nuevo' }).click();
  await expect(page).toHaveURL(/\/recuperar$/);
});

test('sin token, /reset-password no enseña el formulario', async ({ page }) => {
  await mockApi(page);
  await page.goto('/reset-password');
  await expect(page.getByRole('heading', { level: 1, name: 'Enlace no válido' })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Pedir un enlace nuevo' })).toHaveAttribute('href', '/recuperar');
});

test('entrar en otra pestaña no pierde el enlace del correo', async ({ page, context }) => {
  const calls: { url: string; body: unknown }[] = [];
  await mockApi(page, calls);
  await page.goto('/reset-password?token=bueno');
  const password = page.getByLabel('Contraseña nueva');
  await password.fill('una frase bastante larga');
  const tab = await context.newPage();
  await tab.goto('/condiciones.html');
  for (const value of ['cambio:1', 'u-1']) await tab.evaluate((v) => localStorage.setItem('watchlist.auth-changed', v), value);
  await page.waitForTimeout(500);
  await expect(password).toHaveValue('una frase bastante larga');
  await page.getByRole('button', { name: 'Cambiar contraseña' }).click();
  await expect(page.getByRole('heading', { name: 'Contraseña cambiada' })).toBeVisible();
  // Al salir sí se recarga: la cuenta de este navegador ya es otra.
  await page.evaluate(() => { (window as unknown as { alive: boolean }).alive = true; });
  await page.getByRole('link', { name: 'Iniciar sesión' }).click();
  await expect.poll(() => page.evaluate(() => (window as unknown as { alive?: boolean }).alive === true).catch(() => true)).toBe(false);
});

test('si falla, el foco vuelve al campo y lo mal escrito queda marcado', async ({ page }) => {
  await mockApi(page);
  await page.route('**/api/auth/password/forgot', (route) => route.fulfill({ status: 429, json: { error: 'x' } }));
  await page.route('**/api/auth/password/login', (route) => route.fulfill({ status: 401, json: { error: 'Correo o contraseña incorrectos' } }));
  await page.goto('/recuperar');
  const email = page.getByLabel('Email', { exact: true });
  await page.getByRole('button', { name: 'Enviar enlace' }).click();
  await expect(email).toBeFocused();
  await expect(email).toHaveAttribute('aria-invalid', 'true');
  await email.fill('ana@example.com');
  await expect(email).not.toHaveAttribute('aria-invalid');
  await page.getByRole('button', { name: 'Enviar enlace' }).click();
  await expect(page.getByRole('alert')).toContainText('Demasiados intentos');
  await expect(email).toBeFocused();
  await expect(email).not.toHaveAttribute('aria-invalid');

  await page.goto('/reset-password?token=caducado');
  const password = page.getByLabel('Contraseña nueva');
  await password.fill('una frase bastante larga');
  await page.getByRole('button', { name: 'Cambiar contraseña' }).click();
  await expect(page.getByRole('alert')).toBeVisible();
  await expect(password).toBeFocused();

  await page.goto('/login');
  await page.getByLabel('Email', { exact: true }).fill('ana@example.com');
  await page.getByLabel('Contraseña', { exact: true }).fill('no es esta');
  await page.getByRole('button', { name: 'Continuar', exact: true }).click();
  await expect(page.getByRole('alert')).toBeVisible();
  await expect(page.getByLabel('Contraseña', { exact: true })).toBeFocused();
});

test('con la sesión abierta, cambiarla con el enlace también lo confirma', async ({ page }) => {
  const s = await mockServer(page);
  let signedIn = true;
  s.intercept = async (route, path) => {
    if (path === '/api/auth/password/reset') {
      signedIn = false;
      await route.fulfill({ status: 204 });
      return true;
    }
    if (signedIn || path === '/api/auth/config' || path.endsWith('/logout')) return false;
    await route.fulfill({ status: 401, json: { error: 'Tienes que iniciar sesión' } });
    return true;
  };
  await page.goto('/reset-password?token=bueno');
  await page.getByLabel('Contraseña nueva', { exact: true }).fill('una-contraseña-larga-9');
  await page.getByRole('button', { name: 'Cambiar contraseña' }).click();
  await expect(page.getByRole('heading', { level: 1, name: 'Contraseña cambiada' })).toBeVisible();
  await page.getByRole('link', { name: 'Iniciar sesión' }).click();
  await expect(page.getByLabel('Email', { exact: true })).toBeVisible();
});
