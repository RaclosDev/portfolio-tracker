import { expect, test, type Page } from '@playwright/test';
import { mockServer, USER } from './mockServer';

/* Este navegador recibe avisos solo si el servidor lo tiene en esta cuenta, y al salir no deja avisos a la vista. */
const DEVICE = { id: 1, label: 'Windows · Chrome', createdAt: '2026-11-02T10:00:00Z', lastOkAt: null, endpointHost: 'fcm.googleapis.com' };

/** Navegador ya suscrito, con dos avisos en pantalla; `mine`: si el servidor lo tiene en la cuenta (o si no contesta). */
async function subscribed(page: Page, mine: boolean | 'falla') {
  const server = await mockServer(page);
  const state = { devices: mine === true ? [DEVICE] : [], gone: false };
  server.intercept = async (route, path, method) => {
    const json = async (data: unknown, status = 200) => { await route.fulfill({ status, json: data }); return true; };
    if (path === '/api/push/key') return json({ publicKey: 'BAAA', enabled: true, nativeEnabled: false });
    if (path === '/api/push/devices') return json(state.devices);
    if (path === '/api/push/devices/here') return mine === 'falla' ? json({ error: 'No' }, 503) : json({ id: state.devices[0]?.id ?? null });
    if (path === '/api/push/subscribe') { state.devices = [DEVICE]; return json({ ok: true }, 201); }
    if (path === '/api/push/unsubscribe') { state.devices = []; return json({ ok: true }); }
    if (path === '/api/push/test') { state.devices = []; return json({ sent: 0, failed: 1 }); }
    if (path === '/api/push/devices/1' && method === 'DELETE') { state.devices = []; await route.fulfill({ status: 204 }); return true; }
    if (path === '/api/users/me/delete') { await route.fulfill({ status: 204 }); return true; }
    return false;
  };
  await page.addInitScript(() => {
    const KEY = 'prueba.suscripcion';
    if (sessionStorage.getItem('prueba') === null) { sessionStorage.setItem('prueba', '1'); localStorage.setItem(KEY, 'https://fcm.googleapis.com/fcm/send/viejo'); }
    const sub = () => {
      const endpoint = localStorage.getItem(KEY);
      return endpoint && { endpoint, toJSON: () => ({ endpoint, keys: { p256dh: 'a', auth: 'b' } }), unsubscribe: async () => { localStorage.removeItem(KEY); return true; } };
    };
    const registration = {
      pushManager: { getSubscription: async () => sub(), subscribe: async () => { localStorage.setItem(KEY, 'https://fcm.googleapis.com/fcm/send/nuevo'); return sub(); } },
      getNotifications: async () => [1, 2].map(() => ({ close: () => localStorage.setItem('prueba.cerrados', String(Number(localStorage.getItem('prueba.cerrados') ?? 0) + 1)) })),
    };
    const sw = navigator.serviceWorker;
    Object.defineProperties(sw, {
      getRegistration: { value: async () => registration }, register: { value: async () => registration }, ready: { value: Promise.resolve(registration) },
    });
    Object.defineProperty(Notification, 'permission', { get: () => 'granted' });
    Notification.requestPermission = async () => 'granted';
  });
  await page.goto('/lista/1');
  return server;
}

async function openSection(page: Page, name: string | RegExp) {
  await page.getByRole('button', { name: 'Ajustes' }).first().click();
  const dialog = page.getByRole('dialog');
  await dialog.getByRole('button', { name, exact: typeof name === 'string' }).click();
  return dialog;
}
const subscription = (page: Page) => page.evaluate(() => localStorage.getItem('prueba.suscripcion'));
const closed = (page: Page) => page.evaluate(() => localStorage.getItem('prueba.cerrados'));

test('quitado desde otro sitio: se ofrece activarlo, no vuelve solo y se activa a la primera', async ({ page }) => {
  const server = await subscribed(page, false);
  const banner = page.locator('.push-banner');
  await expect(banner).toContainText('Este dispositivo no recibe los avisos.');
  const dialog = await openSection(page, 'Notificaciones');
  const activate = dialog.getByRole('button', { name: 'Activar en este dispositivo', exact: true });
  await expect(activate).toBeVisible();
  expect(server.calls.some((c) => c.path === '/api/push/subscribe')).toBe(false);
  await activate.click();
  await expect(dialog.getByText('Listo: este dispositivo recibirá los avisos.')).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Desactivar en este dispositivo' })).toBeVisible();
  expect(await subscription(page)).toMatch(/nuevo$/);
  // El endpoint nunca viaja en la dirección.
  expect(server.calls.some((c) => c.path.includes('fcm'))).toBe(false);
});

test('si no se puede preguntar al servidor, no dice que faltan', async ({ page }) => {
  const server = await subscribed(page, 'falla');
  await expect.poll(() => server.calls.some((c) => c.path === '/api/push/devices/here')).toBe(true);
  const dialog = await openSection(page, 'Notificaciones');
  await expect(dialog.getByRole('button', { name: 'Desactivar en este dispositivo' })).toBeVisible();
  await expect(page.locator('.push-banner')).toHaveCount(0);
});

test('quitar este mismo dispositivo de la lista lo desactiva también en el navegador', async ({ page }) => {
  await subscribed(page, true);
  const dialog = await openSection(page, 'Notificaciones');
  await dialog.getByRole('listitem').filter({ hasText: DEVICE.label }).getByRole('button', { name: /Quitar/ }).click();
  await expect(dialog.getByRole('button', { name: 'Activar en este dispositivo', exact: true })).toBeVisible();
  expect(await subscription(page)).toBeNull();
});

test('la prueba a un dispositivo caducado lo quita de la lista', async ({ page }) => {
  await subscribed(page, true);
  const dialog = await openSection(page, 'Notificaciones');
  await expect(dialog.getByText(DEVICE.label)).toBeVisible();
  await dialog.getByRole('button', { name: 'Enviar prueba' }).click();
  await expect(dialog.getByText('No se pudo enviar a ningún dispositivo.')).toBeVisible();
  await expect(dialog.getByText(DEVICE.label)).toHaveCount(0);
  await expect(dialog.getByRole('button', { name: 'Activar en este dispositivo', exact: true })).toBeVisible();
});

test('borrar la cuenta quita los avisos ya recibidos', async ({ page }) => {
  await subscribed(page, true);
  const dialog = await openSection(page, /cuenta$/i);
  await dialog.getByRole('button', { name: 'Borrar cuenta…' }).click();
  await page.getByLabel('Tu contraseña, para confirmar').fill('la-de-siempre-larga');
  await page.getByRole('button', { name: 'Borrar definitivamente' }).click();
  await expect(async () => expect(await closed(page)).toBe('2')).toPass();
});

test('cerrar sesión desde el bloqueo quita los avisos ya recibidos', async ({ page }) => {
  await page.addInitScript((account) => {
    if (sessionStorage.getItem('prueba') === null) localStorage.setItem('cartera.bloqueo', JSON.stringify({ credentialId: 'AAAA', account, minutes: 1 }));
  }, USER.id);
  const server = await subscribed(page, true);
  await page.locator('.app-lock').getByRole('button', { name: 'Cerrar sesión' }).click();
  await expect.poll(() => server.calls.some((c) => c.path === '/api/auth/session/logout')).toBe(true);
  await expect(async () => expect(await closed(page)).toBe('2')).toPass();
});

test('en el iPad, que dice ser un Mac, explica cómo tener los avisos', async ({ page }) => {
  const server = await mockServer(page);
  server.intercept = async (route, path) => {
    if (path !== '/api/push/key' && path !== '/api/push/devices') return false;
    await route.fulfill({ json: path.endsWith('key') ? { publicKey: 'BAAA', enabled: true, nativeEnabled: false } : [] });
    return true;
  };
  await page.addInitScript(() => {
    Reflect.deleteProperty(window, 'PushManager');
    Object.defineProperty(navigator, 'maxTouchPoints', { get: () => 5 });
    Object.defineProperty(navigator, 'userAgent', { get: () => 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.5 Safari/605.1.15' });
  });
  await page.goto('/lista/1');
  const dialog = await openSection(page, 'Notificaciones');
  await expect(dialog).toContainText('Añadir a pantalla de inicio');
  await expect(dialog).not.toContainText('no admite notificaciones');
});
