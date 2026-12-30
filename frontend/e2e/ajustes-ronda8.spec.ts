import { expect, test, type Page } from '@playwright/test';
import { mockServer, SETTINGS } from './mockServer';

/* Ajustes y acceso: la llave que ya no vale, el foco tras un fallo, los importes con punto y volver de recuperar. */
const DEVICE = 'cartera.llaveEnDispositivo';
const settings = (page: Page) => page.locator('dialog.dialog--settings');
const top = (page: Page) => page.locator('dialog[open]').last();
const flag = (page: Page) => page.evaluate((k) => localStorage.getItem(k), DEVICE);

async function go(page: Page, section: string) {
  const back = settings(page).getByRole('button', { name: 'Volver', exact: true });
  if (await back.isVisible()) await back.click();
  const item = settings(page).locator(`[data-section="${section}"]`);
  await (section === 'cuenta' ? item.or(settings(page).locator('.settings__account')).filter({ visible: true }) : item).first().click();
}
async function open(page: Page, section: string) {
  await page.getByRole('button', { name: 'Ajustes', exact: true }).first().click();
  await go(page, section);
}

test('con la contraseña equivocada, el foco vuelve al campo al cambiarla y al borrar la cuenta', async ({ page }) => {
  const s = await mockServer(page);
  s.intercept = async (route, path) => {
    if (path !== '/api/users/me/delete') return false;
    await route.fulfill({ status: 403, json: { error: 'La contraseña no es correcta.' } });
    return true;
  };
  await page.goto('/');
  await open(page, 'cuenta');
  await settings(page).getByRole('button', { name: 'Cambiar contraseña…' }).click();
  await page.getByLabel('Contraseña actual').fill('mala');
  await page.getByLabel('Contraseña nueva').fill('otra-contrasena-larga');
  await page.keyboard.press('Enter');
  await expect(top(page).getByRole('alert')).toHaveText('La contraseña actual no es correcta.');
  await expect(page.getByLabel('Contraseña actual')).toBeFocused();
  await top(page).getByRole('button', { name: 'Cancelar' }).click();

  await settings(page).getByRole('button', { name: 'Borrar cuenta…' }).click();
  await page.getByLabel('Tu contraseña, para confirmar').fill('mala');
  await page.keyboard.press('Enter');
  await expect(top(page).getByRole('alert')).toHaveText('La contraseña no es correcta.');
  await expect(page.getByLabel('Tu contraseña, para confirmar')).toBeFocused();
});

test('borrar la cuenta o cambiar la contraseña con el enlace olvida la llave de este dispositivo', async ({ page }) => {
  const s = await mockServer(page);
  s.intercept = async (route, path) => {
    if (path !== '/api/users/me/delete' && path !== '/api/auth/password/reset') return false;
    await route.fulfill({ status: 204 });
    return true;
  };
  await page.goto('/reset-password?token=bueno');
  await page.evaluate((k) => localStorage.setItem(k, '1'), DEVICE);
  await page.getByLabel('Contraseña nueva').fill('una-contrasena-nueva');
  await page.getByRole('button', { name: 'Cambiar contraseña' }).click();
  await expect(page.getByRole('heading', { name: 'Contraseña cambiada' })).toBeVisible();
  expect(await flag(page)).toBeNull();

  await page.goto('/');
  await page.evaluate((k) => localStorage.setItem(k, '1'), DEVICE);
  await open(page, 'cuenta');
  await settings(page).getByRole('button', { name: 'Borrar cuenta…' }).click();
  await page.getByLabel('Tu contraseña, para confirmar').fill('la-de-siempre-larga');
  await page.keyboard.press('Enter');
  // La página se va a la entrada: leer a mitad de la recarga falla.
  await expect(async () => expect(await flag(page)).toBeNull()).toPass();
});

test('al borrar una llave se dice con qué se sigue entrando en esa cuenta', async ({ page }) => {
  const s = await mockServer(page);
  const user = { id: 'u-1', email: 'ana@example.com', googleLinked: false, hasPassword: true };
  s.intercept = async (route, path) => {
    if (path === '/api/auth/session/refresh') await route.fulfill({ json: { accessToken: 't', user } });
    else if (path === '/api/users/me/passkeys') await route.fulfill({ json: [{ id: 1, name: 'Android', createdAt: '2026-12-01T10:00:00Z', lastUsedAt: null }] });
    else return false;
    return true;
  };
  for (const [own, text] of [
    [{}, 'entrando con tu correo.'],
    [{ googleLinked: true }, 'entrando con tu correo o con Google.'],
    [{ googleLinked: true, hasPassword: false }, 'entrando con Google.'],
  ] as const) {
    Object.assign(user, { googleLinked: false, hasPassword: true }, own);
    await page.goto('/');
    await open(page, 'cuenta');
    await settings(page).getByRole('button', { name: /^Borrar la llave «Android»/ }).click();
    await expect(top(page)).toContainText(text);
  }
});

test('«1.500» de importe son mil quinientos y el error se va al corregir', async ({ page }) => {
  const s = await mockServer(page);
  await page.goto('/');
  await open(page, 'general');
  const amount = settings(page).getByLabel('Importe por defecto');
  await amount.fill('0');
  await settings(page).getByRole('button', { name: 'Guardar', exact: true }).click();
  const error = settings(page).getByText('El importe por defecto tiene que ser mayor que cero.');
  await expect(error).toBeVisible();
  await amount.fill('1.500');
  await expect(error).toHaveCount(0);
  await expect(settings(page).getByText('= 1,5')).toHaveCount(0);
  await settings(page).getByRole('button', { name: 'Guardar', exact: true }).click();
  await expect(settings(page)).toHaveCount(0);
  expect(s.calls.filter((c) => c.method === 'PATCH' && c.path === '/api/settings').map((c) => c.body)).toEqual([{ defaultInvest: 1500 }]);
});

test('en una operación, el punto del total es de miles y el del precio, decimal', async ({ page }) => {
  const s = await mockServer(page);
  s.ops.push({
    id: 1, version: 0, date: '2025-01-10', ticker: 'ALFA', type: 'buy', shares: 1000, price: 1, fees: 0, fxRate: 1, amountEur: 1000, withholdingEs: null,
    withholdingForeign: null, needsReview: false, source: 'manual', broker: 'ING', notes: null, dayOrder: null, transferRef: null,
  } as never);
  await page.goto('/cartera/registro');
  await page.locator('tr.row', { hasText: 'ALFA' }).locator('.name-btn').click();
  await page.locator('#op-price').fill('1.500');
  await page.locator('#op-fees').fill('1.250');
  await page.locator('#op-amount').fill('1.501');
  await page.getByRole('dialog').getByRole('button', { name: 'Guardar', exact: true }).click();
  await expect.poll(() => s.ops[0]).toMatchObject({ price: 1.5, fees: 1.25, amountEur: 1501 });
});

test('en Vigilar, «1.500» de importe son mil quinientos al añadir y al editar', async ({ page, isMobile }) => {
  await page.goto('/demo/lista/2');
  await (isMobile ? page.locator('.bottombar').getByRole('button', { name: 'Añadir' }) : page.getByRole('button', { name: 'Añadir valor' }).first()).click();
  await page.getByRole('combobox', { name: 'Nombre, ticker, ISIN o WKN' }).fill('repsol');
  await top(page).getByRole('option').first().click();
  await page.locator('#lvl0').fill('10');
  const more = top(page).locator('summary', { hasText: 'Más datos' });
  if (!(await page.locator('#inv').isVisible())) await more.click();
  await page.locator('#inv').fill('1.500');
  await expect(top(page).getByText('Automático (150,00)')).toBeVisible();
  await top(page).getByRole('button', { name: 'Guardar' }).click();
  await expect(page.locator('dialog[open]')).toHaveCount(0);

  await page.locator('tr.row', { hasText: 'Repsol' }).locator('.name-btn').click();
  await page.getByRole('button', { name: 'Editar precios, orden, objetivos y notas' }).click();
  const invest = page.locator('[data-field="invest"]');
  await expect(invest).toHaveValue('1500');
  await invest.fill('3.000');
  await page.getByRole('button', { name: 'Guardar', exact: true }).click();
  await expect(page.locator('.sheet-kpi, .kpi, dl > div').filter({ hasText: 'Importe' }).first()).toContainText('3.000');
});

test('la etiqueta «Acción» solo tiene nombre: su color no se pintaba en ningún sitio', async ({ page }) => {
  await mockServer(page);
  await page.goto('/');
  await open(page, 'etiquetas');
  await expect(settings(page).getByLabel('Nombre de la etiqueta «Acción»')).toHaveValue(SETTINGS.tagNames.equity);
  await expect(settings(page).getByLabel('Color de la etiqueta «Acción»')).toHaveCount(0);
  await expect(settings(page).getByLabel('Color de la etiqueta «ETF»')).toBeVisible();
});

test('recuperar la contraseña conserva el correo y la pantalla a la que se iba', async ({ page }) => {
  await page.route('**/api/**', (route) => {
    const { pathname } = new URL(route.request().url());
    if (pathname === '/api/auth/config') return route.fulfill({ json: { googleClientId: null, registrationEnabled: true } });
    return route.fulfill({ status: pathname === '/api/auth/session/refresh' ? 401 : 404, json: { error: 'x' } });
  });
  await page.goto('/cartera/renta');
  const email = page.getByLabel('Email', { exact: true });
  await email.fill('ana@example.com');
  await page.getByRole('button', { name: '¿Has olvidado tu contraseña?' }).click();
  await expect(page).toHaveURL(/\/recuperar\?next=%2Fcartera%2Frenta$/);
  await expect(email).toHaveValue('ana@example.com');
  await page.goBack();
  await expect(page).toHaveURL(/\/login\?next=%2Fcartera%2Frenta$/);
  await expect(email).toHaveValue('ana@example.com');
  await page.goForward();
  await page.getByRole('link', { name: 'Volver a iniciar sesión' }).click();
  await expect(page).toHaveURL(/\/login\?next=%2Fcartera%2Frenta$/);
  await expect(email).toHaveValue('ana@example.com');
});

test('en modo privado, lo que se escribe en un importe tapado no se repite debajo', async ({ page }) => {
  const s = await mockServer(page);
  s.ops.push({
    id: 1, version: 0, date: '2025-01-10', ticker: 'ALFA', type: 'buy', shares: 1000, price: 1, fees: 0, fxRate: 1, amountEur: 1000, withholdingEs: null,
    withholdingForeign: null, needsReview: false, source: 'manual', broker: 'ING', notes: null, dayOrder: null, transferRef: null,
  } as never);
  await page.goto('/cartera/registro');
  await page.getByRole('button', { name: /^Modo privado/ }).first().click();
  await page.locator('tr.row', { hasText: 'ALFA' }).locator('.name-btn').click();
  await page.locator('#op-price').fill('1.500');
  await expect(top(page).getByText('= 1,5')).toBeVisible();
  await page.locator('#op-amount').fill('2.501');
  await expect(page.locator('#op-amount')).toHaveAttribute('data-private', /.*/);
  await expect(top(page).getByText(/= 2[.,]501/)).toHaveCount(0);
  await page.goto('/');
  await open(page, 'general');
  await settings(page).getByLabel('Importe por defecto').fill('2.501');
  await expect(settings(page).getByText(/= 2[.,]501/)).toHaveCount(0);
});
