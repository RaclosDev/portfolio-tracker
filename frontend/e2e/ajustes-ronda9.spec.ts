import { expect, test, type Page } from '@playwright/test';
import { mockServer, USER } from './mockServer';

/* Ajustes y acceso: errores que se van al corregir y dicen lo que se hacía, y un umbral a medio escribir. */
const settings = (page: Page) => page.locator('dialog.dialog--settings');
const top = (page: Page) => page.locator('dialog[open]').last();

async function open(page: Page, section: string) {
  await page.getByRole('button', { name: 'Ajustes', exact: true }).first().click();
  const item = settings(page).locator(`[data-section="${section}"]`);
  await (section === 'cuenta' ? item.or(settings(page).locator('.settings__account')).filter({ visible: true }) : item).first().click();
}

test('el error de recuperar, elegir y cambiar la contraseña se va al corregir', async ({ page }) => {
  await mockServer(page);
  const error = page.locator('.fam-access__error');
  await page.goto('/recuperar');
  await page.getByLabel('Email').fill('ana@');
  await page.keyboard.press('Enter');
  await expect(error).toBeVisible();
  await page.getByLabel('Email').fill('ana@example.com');
  await expect(error).toHaveCount(0);

  await page.goto('/reset-password?token=bueno');
  await page.getByLabel('Contraseña nueva').fill('corta');
  await page.keyboard.press('Enter');
  await expect(error).toBeVisible();
  await page.getByLabel('Contraseña nueva').fill('una-contrasena-larga');
  await expect(error).toHaveCount(0);

  await page.goto('/');
  await open(page, 'cuenta');
  await settings(page).getByRole('button', { name: 'Cambiar contraseña…' }).click();
  await page.getByLabel('Contraseña actual').fill('la-de-siempre-larga');
  await page.getByLabel('Contraseña nueva').fill('corta');
  await page.keyboard.press('Enter');
  await expect(top(page).getByRole('alert')).toBeVisible();
  await page.getByLabel('Contraseña nueva').fill('una-contrasena-larga');
  await expect(top(page).getByRole('alert')).toHaveCount(0);
});

test('con el enlace caducado, escribir no quita el motivo ni «Pedir un enlace nuevo»', async ({ page }) => {
  const s = await mockServer(page);
  s.intercept = async (route, path) => {
    if (path !== '/api/auth/password/reset') return false;
    await route.fulfill({ status: 400, json: { error: 'El enlace no es válido o ha caducado. Pide otro.' } });
    return true;
  };
  await page.goto('/reset-password?token=viejo');
  await page.getByLabel('Contraseña nueva').fill('una-contrasena-larga');
  await page.keyboard.press('Enter');
  await expect(page.getByRole('button', { name: 'Pedir un enlace nuevo' })).toBeVisible();
  await page.getByLabel('Contraseña nueva').fill('otra-contrasena-larga');
  await expect(page.locator('.fam-access__error')).toContainText('El enlace no es válido');
});

test('«Cerrar todas» y borrar la cuenta dicen lo que ha fallado, y nada tras volver a entrar', async ({ page }) => {
  const s = await mockServer(page);
  let mode: 'red' | 'caducada' | 'bien' = 'red';
  s.intercept = async (route, path) => {
    if (path === '/api/auth/password/login') mode = 'bien';
    if (mode === 'red' && /me\/(sessions|delete)$/.test(path)) { await route.abort(); return true; }
    if (mode !== 'caducada' || path === '/api/auth/config') return false;
    await route.fulfill({ status: 401, json: { error: 'Tienes que iniciar sesión' } });
    return true;
  };
  await page.goto('/');
  await open(page, 'cuenta');
  const closeAll = async () => {
    await settings(page).getByRole('button', { name: 'Cerrar todas' }).click();
    await top(page).getByRole('button', { name: 'Cerrar todas' }).click();
  };
  await closeAll();
  await expect(settings(page).getByRole('alert')).toHaveText('No se pudieron cerrar las sesiones. Vuelve a intentarlo.');

  await settings(page).getByRole('button', { name: 'Borrar cuenta…' }).click();
  await page.getByLabel('Tu contraseña, para confirmar').fill('la-de-siempre-larga');
  await page.keyboard.press('Enter');
  await expect(top(page).getByRole('alert')).toHaveText('No se pudo borrar la cuenta. Vuelve a intentarlo.');
  await top(page).getByRole('button', { name: 'Cancelar' }).click();

  mode = 'caducada';
  await closeAll();
  const expired = page.getByRole('dialog', { name: 'Tu sesión ha caducado' });
  await expired.getByLabel('Email', { exact: true }).fill(USER.email);
  await expired.getByLabel('Contraseña', { exact: true }).fill('la-de-siempre-larga');
  await expired.getByRole('button', { name: 'Continuar', exact: true }).click();
  await expect(expired).toBeHidden();
  await expect(settings(page).getByRole('button', { name: 'Cerrar todas' })).toBeEnabled();
  await expect(settings(page).getByRole('alert')).toHaveCount(0);
});

test('un umbral a medio escribir cuenta como cambio: se guarda, y salir pregunta', async ({ page, isMobile }) => {
  const s = await mockServer(page);
  await page.goto('/');
  await open(page, 'estados');
  const field = settings(page).getByLabel('Hasta qué % es «Muy cerca»');
  const save = settings(page).getByRole('button', { name: 'Guardar' });
  await field.fill('7');
  await expect(save).toBeVisible();
  await field.fill('5');
  await expect(save).toHaveCount(0);

  await field.fill('7');
  if (isMobile) {
    // «Atrás» vuelve a los apartados: lo escrito sigue.
    await page.goBack();
    await expect(settings(page).locator('[data-section="estados"]')).toBeVisible();
    await page.goBack();
  } else await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Seguir editando' }).click();
  if (isMobile) await settings(page).locator('[data-section="estados"]').click();
  await expect(field).toHaveValue('7');

  await field.fill('8');
  await save.click();
  await expect(settings(page)).toHaveCount(0);
  expect(s.calls.filter((c) => c.method === 'PATCH' && c.path === '/api/settings').map((c) => c.body)).toEqual([{ bands: { veryNear: 8, near: 10, far: 20 } }]);
});
