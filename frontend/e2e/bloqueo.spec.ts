import { expect, test, type Page } from '@playwright/test';
import { mockServer } from './mockServer';

/* Bloqueo de la app con el autenticador simulado de Chrome (el diálogo de huella de verdad no se puede automatizar). */
async function device(page: Page) {
  const cdp = await page.context().newCDPSession(page);
  await cdp.send('WebAuthn.enable');
  const { authenticatorId } = await cdp.send('WebAuthn.addVirtualAuthenticator', {
    options: { protocol: 'ctap2', transport: 'internal', hasResidentKey: true, hasUserVerification: true, isUserVerified: true, automaticPresenceSimulation: true },
  });
  return { finger: (ok: boolean) => cdp.send('WebAuthn.setUserVerified', { authenticatorId, isUserVerified: ok }) };
}

test('con el bloqueo puesto, al abrir la app no se ve nada hasta poner la huella', async ({ page, baseURL }) => {
  // WebAuthn no admite direcciones IP: hace falta un nombre.
  const base = baseURL!.replace('127.0.0.1', 'localhost');
  const phone = await device(page);
  const s = await mockServer(page);
  await page.goto(`${base}/cartera`);
  await page.getByRole('button', { name: 'Ajustes' }).first().click();
  const settings = page.getByRole('dialog');
  await settings.getByRole('button', { name: /cuenta$/i }).click();
  await settings.getByRole('button', { name: 'Activar bloqueo' }).click();
  await expect(settings.getByRole('button', { name: 'Quitar bloqueo' })).toBeVisible();

  // Recargar enseguida no la vuelve a pedir.
  await page.reload();
  await expect(page.getByRole('tab', { name: 'Resumen' })).toBeVisible();
  await expect(page.locator('.app-lock')).toHaveCount(0);

  // Al abrirla de nuevo, con un dedo que no es: sigue tapada, también con «Atrás» o Escape.
  await phone.finger(false);
  await page.evaluate(() => sessionStorage.clear());
  await page.addInitScript(() => sessionStorage.clear());
  await page.reload();
  const lock = page.getByRole('dialog', { name: 'Portfolio Tracker está bloqueada' });
  await expect(lock).toBeVisible();
  await expect(lock.getByRole('status')).toContainText('No se ha podido desbloquear');
  await expect(page.locator('#root')).toBeHidden();
  await page.keyboard.press('Escape');
  await page.keyboard.press('Escape');
  await expect(lock).toBeVisible();

  await phone.finger(true);
  await lock.getByRole('button', { name: 'Desbloquear' }).click();
  await expect(lock).toHaveCount(0);
  await expect(page.getByRole('tab', { name: 'Resumen' })).toBeVisible();

  // Sin la huella siempre queda cerrar la sesión.
  await phone.finger(false);
  await page.reload();
  await lock.getByRole('button', { name: 'Cerrar sesión' }).click();
  await expect.poll(() => s.calls.some((c) => c.path === '/api/auth/session/logout')).toBe(true);
  await expect(lock).toHaveCount(0);
  // La página se recarga al salir: se mira cuando ya ha terminado.
  await expect(async () => {
    expect(await page.evaluate(() => localStorage.getItem('cartera.bloqueo'))).toBeNull();
  }).toPass();
});

test('si la app se recarga sola estando detrás, al volver pide la huella', async ({ page }) => {
  await mockServer(page);
  await page.goto('/cartera');
  await expect(page.getByRole('tab', { name: 'Resumen' })).toBeVisible();
  await page.evaluate(() => {
    localStorage.setItem('cartera.bloqueo', JSON.stringify({ credentialId: 'AAAA', minutes: 5, account: localStorage.getItem('watchlist.auth-changed') ?? '' }));
    Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => 'hidden' });
    document.dispatchEvent(new Event('visibilitychange'));
    // Una página que ya estaba detrás no vuelve a avisar al irse; esta, que en la prueba se ve, sí.
    window.addEventListener('visibilitychange', (e) => e.stopImmediatePropagation(), true);
    // Hace una hora que se dejó.
    sessionStorage.setItem('cartera.bloqueo.visto', String(Date.now() - 3_600_000));
  });
  await page.reload();
  await expect(page.getByRole('dialog', { name: 'Portfolio Tracker está bloqueada' })).toBeVisible();
  // Un aviso flotante con «Deshacer» no se ve ni se puede tocar encima del bloqueo (302).
  await page.evaluate(() => {
    const el = Object.assign(document.createElement('div'), { className: 'toasts', popover: 'manual', textContent: 'Operación borrada' });
    document.body.append(el);
    el.showPopover();
  });
  await expect(page.getByText('Operación borrada')).toBeHidden();
});
