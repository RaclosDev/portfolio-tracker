import { expect, test, type Page } from '@playwright/test';
import { mockServer } from './mockServer';

/** Avisos en la app de Android de Google Play: lo que se dice en Ajustes es si el móvil está registrado de verdad. */
const TOKEN = 'dXk3:APA91bFakeTokenForTests_0123456789';

async function openNotifications(page: Page, registers: boolean) {
  const server = await mockServer(page);
  server.intercept = async (route, path, method) => {
    if (path === '/api/push/key') { await route.fulfill({ json: { publicKey: null, enabled: false, nativeEnabled: true } }); return true; }
    if (path === '/api/push/native-devices' && method === 'POST') {
      await route.fulfill(registers ? { status: 201, json: { ok: true } } : { status: 503, json: { error: 'No disponible.' } });
      return true;
    }
    return false;
  };
  await page.addInitScript((token) => localStorage.setItem('watchlist.avisosToken', token), TOKEN);
  const tried = page.waitForResponse((r) => r.url().endsWith('/api/push/native-devices'));
  await page.goto('/?app=android&version=4&avisos=si');
  await tried;
  await page.getByRole('button', { name: 'Ajustes' }).first().click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('button', { name: 'Notificaciones', exact: true }).click();
  await expect(dialog.getByRole('button', { name: 'Enviar prueba' })).toBeVisible();
  if (process.env.CAPTURA) await page.screenshot({ path: process.env.CAPTURA });
  return dialog;
}

test('si el móvil no se ha podido registrar, no dice que recibe los avisos y ofrece activarlos', async ({ page, isMobile }) => {
  test.skip(!isMobile, 'solo en la app de Android');
  await page.setViewportSize({ width: 390, height: 844 });
  const dialog = await openNotifications(page, false);
  await expect(dialog.getByText('Este móvil todavía no recibe los avisos de la app.')).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Activar en este móvil' })).toBeVisible();
});

test('registrado, dice que recibe los avisos', async ({ page, isMobile }) => {
  test.skip(!isMobile, 'solo en la app de Android');
  const dialog = await openNotifications(page, true);
  await expect(dialog.getByText(/Este móvil recibe los avisos en la app/)).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Activar en este móvil' })).toHaveCount(0);
});
