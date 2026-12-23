import { expect, test, type Page } from '@playwright/test';
import { addOperation } from './helpers';
import { mockServer, USER, TODAY, portfolio, type Op, type Server } from './mockServer';

/*
 * Guardar con mala red, con la app de verdad (no la demo) y la API simulada: reintentos que no duplican, sin conexión,
 * volver a la app con el servidor caído, sesión caducada con un formulario abierto y sesiones en Ajustes → Cuenta.
 */
const dialogOf = (page: Page) => page.getByRole('dialog', { name: 'Nueva operación' });

/** Abre el alta con los campos de una compra sin cotización puestos. */
async function fillBuy(page: Page, price = '5') {
  await page.goto('/cartera/registro');
  await page.getByRole('button', { name: 'Añadir operación' }).first().click();
  const dialog = dialogOf(page);
  await dialog.locator('summary').filter({ hasText: 'Más' }).click();
  await dialog.getByLabel('Ticker en tu cartera').fill('SAN');
  await dialog.getByLabel(/Guardar sin precio actualizado/).check();
  await dialog.getByLabel('Acciones', { exact: true }).fill('100');
  await dialog.getByLabel('Precio por unidad (€)').fill(price);
  return dialog;
}

const posts = (s: Server) => s.calls.filter((c) => c.method === 'POST' && c.path === '/api/operations');

test('repetir «Guardar» tras perder la respuesta no duplica, y lo corregido entre medias queda', async ({ page }) => {
  const s = await mockServer(page);
  const dialog = await fillBuy(page);
  // El servidor guarda y la respuesta no llega.
  s.intercept = async (route, path, method) => {
    if (path !== '/api/operations' || method !== 'POST') return false;
    const body = route.request().postDataJSON() as { clientId: string; operation: object };
    const op = { ...body.operation, id: 1, version: 0 } as Op;
    s.byClient.set(body.clientId, op);
    s.ops.push(op);
    s.intercept = undefined;
    await route.abort('connectionreset');
    return true;
  };
  await dialog.getByRole('button', { name: 'Guardar', exact: true }).click();
  await expect(dialog.getByRole('alert')).toContainText('no se duplicará');
  await dialog.getByLabel('Precio por unidad (€)').fill('6');
  await dialog.getByRole('button', { name: 'Guardar', exact: true }).click();
  await expect(dialog).toBeHidden();

  expect(new Set(posts(s).map((c) => c.body!.clientId)).size).toBe(1);
  expect(s.ops).toHaveLength(1);
  expect(s.ops[0]).toMatchObject({ price: 6, amountEur: 600 });
});

test('sin conexión, «Guardar» falla al momento y lo descartado no se envía al volver', async ({ page, context }) => {
  const s = await mockServer(page);
  const dialog = await fillBuy(page);
  await context.setOffline(true);
  let refused = 0;
  s.intercept = async (route) => { refused++; await route.abort('internetdisconnected'); return true; };
  await dialog.getByRole('button', { name: 'Guardar', exact: true }).click();
  await expect(dialog.getByRole('alert')).toContainText('Sin conexión');
  expect(refused).toBeGreaterThan(0);
  await dialog.getByRole('button', { name: 'Cancelar' }).click();
  await page.getByRole('button', { name: 'Descartar' }).click();
  s.intercept = undefined;
  await context.setOffline(false);
  await page.waitForTimeout(1_000);
  expect(s.ops).toHaveLength(0);
  expect(posts(s)).toHaveLength(1);
});

test('volver a la app con el servidor caído no quita el formulario', async ({ page }) => {
  const s = await mockServer(page);
  const dialog = await fillBuy(page);
  s.intercept = async (route, path) => {
    if (path !== '/api/auth/config') return false;
    await route.fulfill({ status: 503, json: {} });
    return true;
  };
  // La sesión recién mirada (menos de 5 s) no se vuelve a pedir.
  await page.waitForTimeout(5_100);
  await page.evaluate("window.dispatchEvent(new Event('visibilitychange'))");
  // El primer intento y los dos reintentos (1 s y 2 s).
  await expect.poll(() => s.calls.filter((c) => c.path === '/api/auth/config').length, { timeout: 10_000 }).toBeGreaterThanOrEqual(4);
  await page.waitForTimeout(300);
  await expect(dialog.getByLabel('Acciones', { exact: true })).toHaveValue('100');
});

test('la pantalla de error del arranque se quita sola cuando el servidor vuelve', async ({ page }) => {
  test.slow();
  const s = await mockServer(page);
  s.intercept = async (route, path) => {
    if (path !== '/api/auth/config') return false;
    await route.fulfill({ status: 503, json: {} });
    return true;
  };
  await page.goto('/cartera/registro');
  await expect(page.getByText('No se puede conectar con el servidor')).toBeVisible({ timeout: 10_000 });
  s.intercept = undefined;
  await expect(page.getByRole('button', { name: 'Añadir operación' }).first()).toBeVisible({ timeout: 20_000 });
});

for (const fromCopy of [false, true]) test(`si la sesión caduca al guardar, se vuelve a entrar sin perder lo escrito${fromCopy ? ' (arrancando de la copia guardada)' : ''}`, async ({ page }) => {
  const s = await mockServer(page);
  if (fromCopy) {
    await page.goto('/cartera/registro');
    await expect.poll(() => page.evaluate("localStorage.getItem('watchlist.primeraPantalla') != null")).toBe(true);
  }
  const dialog = await fillBuy(page);
  let open = false;
  s.intercept = async (route, path) => {
    if (path === '/api/auth/password/login') open = true;
    if (open || path === '/api/auth/config') return false;
    await route.fulfill({ status: 401, json: { error: 'Tienes que iniciar sesión' } });
    return true;
  };
  await dialog.getByRole('button', { name: 'Guardar', exact: true }).click();
  const expired = page.getByRole('dialog', { name: 'Tu sesión ha caducado' });
  await expect(expired).toBeVisible();
  await expired.getByLabel('Email', { exact: true }).fill(USER.email);
  await expired.getByLabel('Contraseña', { exact: true }).fill('la-de-siempre-larga');
  await expired.getByRole('button', { name: 'Continuar', exact: true }).click();
  await expect(expired).toBeHidden();

  await expect(dialog.getByLabel('Acciones', { exact: true })).toHaveValue('100');
  await dialog.getByRole('button', { name: 'Guardar', exact: true }).click();
  await expect(dialog).toBeHidden();
  expect(s.ops).toHaveLength(1);
});

test('el precio de hoy se quita al poner una fecha pasada; el escrito a mano, no', async ({ page, isMobile }) => {
  const s = await mockServer(page);
  s.ops.push({ id: 1, version: 0, date: '2025-01-10', ticker: 'SAN', type: 'buy', shares: 10, price: 4, fees: 0, fxRate: 1, amountEur: 40, needsReview: false, source: 'manual', broker: null, notes: null });
  s.intercept = async (route, path) => {
    if (path !== '/api/portfolio' && path !== '/api/bootstrap') return false;
    const p = portfolio(s);
    const view = { ...p, instruments: p.instruments.map((i) => ({ ...i, symbol: 'SAN.MC' })) };
    if (path === '/api/portfolio') await route.fulfill({ json: view });
    else await route.fulfill({ status: 500, json: {} });
    return true;
  };
  await page.goto('/cartera/registro');
  await addOperation(page, isMobile);
  const dialog = dialogOf(page);
  await dialog.locator('.op-quick button').first().click();
  const price = dialog.getByLabel('Precio por unidad (€)');
  await expect(price).toHaveValue('11,15');
  const pickPast = async () => {
    await dialog.locator('#op-date').click();
    await page.getByRole('button', { name: /mes anterior/i }).click();
    await page.getByRole('button', { name: /^15 de / }).click();
  };
  await pickPast();
  await expect(price).toHaveValue('');
  await price.fill('9');
  await pickPast();
  await expect(price).toHaveValue('9');
});

test('borrar una operación envía la versión que se abrió', async ({ page }) => {
  const s = await mockServer(page);
  s.ops.push({ id: 1, version: 4, date: TODAY, ticker: 'SAN', type: 'buy', shares: 10, price: 4, fees: 0, fxRate: 1, amountEur: 40, needsReview: false, source: 'manual', broker: null, notes: null });
  await page.goto('/cartera/registro');
  await page.getByRole('button', { name: /^Editar SAN del/ }).first().click();
  await page.getByRole('dialog', { name: 'Editar operación' }).getByRole('button', { name: 'Borrar' }).click();
  await expect.poll(() => s.calls.find((c) => c.method === 'DELETE')?.ifMatch).toBe('"4"');
});

test('Ajustes: «Atrás» pregunta antes de perder los cambios', async ({ page, isMobile }) => {
  await mockServer(page);
  await page.goto('/lista/1');
  await page.getByRole('button', { name: 'Ajustes' }).click();
  const dialog = page.locator('.dialog--settings');
  const general = dialog.getByRole('button', { name: 'General', exact: true });
  await general.click();
  await dialog.getByLabel('Importe por defecto').fill('1234');
  await page.goBack();
  // En el móvil, el primer «Atrás» vuelve a la lista de apartados sin perder nada.
  if (isMobile) {
    await expect(general).toBeFocused();
    await page.goBack();
  }
  await page.getByRole('dialog', { name: '¿Descartar los cambios?' }).getByRole('button', { name: 'Seguir editando' }).click();
  await general.click();
  await expect(dialog.getByLabel('Importe por defecto')).toHaveValue('1234');
});

test('Ajustes → Cuenta: cambiar la contraseña y cerrar todas las sesiones', async ({ page }) => {
  const s = await mockServer(page);
  await page.goto('/lista/1');
  await page.getByRole('button', { name: 'Ajustes' }).click();
  const settings = page.locator('.dialog--settings');
  await settings.getByRole('button', { name: /cuenta$/i }).click();

  await settings.getByRole('button', { name: 'Cambiar contraseña…' }).click();
  const change = page.getByRole('dialog', { name: 'Cambiar la contraseña' });
  await change.getByLabel('Contraseña actual').fill('mal');
  await change.getByLabel('Contraseña nueva').fill('otra-bastante-larga');
  await change.getByRole('button', { name: 'Cambiar contraseña' }).click();
  await expect(change.getByRole('alert')).toHaveText('La contraseña actual no es correcta.');
  await change.getByLabel('Contraseña actual').fill('la-de-siempre-larga');
  await change.getByRole('button', { name: 'Cambiar contraseña' }).click();
  await expect(change).toBeHidden();
  await expect(page.getByText('Contraseña cambiada.')).toBeVisible();

  // Entera en la pantalla: en el móvil salía cortada por la derecha.
  await expect(settings.getByRole('button', { name: 'Cerrar todas' })).toBeInViewport({ ratio: 1 });
  await settings.getByRole('button', { name: 'Cerrar todas' }).click();
  await page.getByRole('dialog', { name: 'Cerrar sesión en todos los dispositivos' }).getByRole('button', { name: 'Cerrar todas' }).click();
  await expect.poll(() => s.calls.some((c) => c.method === 'DELETE' && c.path === '/api/users/me/sessions')).toBe(true);
  await expect.poll(() => s.calls.some((c) => c.path === '/api/auth/session/logout')).toBe(true);
});

test('Ajustes: al importar una copia se dice qué falla', async ({ page }) => {
  const s = await mockServer(page);
  await page.goto('/lista/1');
  await page.getByRole('button', { name: 'Ajustes' }).click();
  const settings = page.locator('.dialog--settings');
  await settings.getByRole('button', { name: 'Copias y Excel' }).click();
  const load = async (content: string) => {
    await settings.locator('input[accept*="json"]').setInputFiles({ name: 'copia.json', mimeType: 'application/json', buffer: Buffer.from(content) });
    await page.getByRole('button', { name: 'Importar y reemplazar' }).click();
  };
  await load('esto no es json');
  await expect(page.getByRole('alert').filter({ hasText: 'no es una copia válida' })).toBeVisible();
  s.intercept = async (route, path) => {
    if (path !== '/api/backup') return false;
    await route.fulfill({ status: 400, json: { error: 'version: la copia debe ser de la versión 1 o 2' } });
    return true;
  };
  await load('{"version":9}');
  await expect(page.getByRole('alert').filter({ hasText: 'la copia debe ser de la versión 1 o 2' })).toBeVisible();
});

test('un valor de Londres propone el cambio en peniques', async ({ page }) => {
  const s = await mockServer(page);
  s.intercept = async (route, path) => {
    if (path === '/api/market/fx') await route.fulfill({ json: { GBP: 0.86, GBp: 86 } });
    else if (path === '/api/market/quotes') await route.fulfill({ json: [{ symbol: 'VOD.L', name: 'Vodafone', price: 520, currency: 'GBp', quoteType: 'EQUITY' }] });
    else if (path === '/api/market/search') await route.fulfill({ json: [{ symbol: 'VOD.L', name: 'Vodafone', exchange: 'LSE', type: 'EQUITY' }] });
    else return false;
    return true;
  };
  await page.goto('/cartera/registro');
  await page.getByRole('button', { name: 'Añadir operación' }).first().click();
  const dialog = dialogOf(page);
  await dialog.getByLabel('Valor', { exact: true }).fill('vodafone');
  await page.getByRole('option', { name: /Vodafone/ }).first().click();
  await expect(dialog.getByLabel('Precio por unidad (GBp)')).toHaveValue('520,00');
  await dialog.getByLabel('Acciones', { exact: true }).fill('100');
  await expect(dialog.getByLabel('Cambio (GBp por 1 €)')).toHaveValue('86');
  await expect(dialog.getByLabel('Total pagado (€)')).toHaveValue('604,65');
});

test('los precios de venta a medio escribir no se pierden con «Atrás» ni con ✕', async ({ page }) => {
  await page.route('**/api/**', (route) => route.abort());
  await page.goto('/demo/cartera/abiertas');
  await page.locator('tr.row--click').first().click();
  await page.getByRole('tab', { name: 'Resumen' }).last().click();
  await page.getByRole('button', { name: 'Editar los precios y la orden de venta' }).click();
  const field = page.locator('.sell-plan input').first();
  await field.fill('999');
  const ask = page.getByRole('dialog', { name: '¿Descartar los cambios?' });
  await page.goBack();
  await ask.getByRole('button', { name: 'Seguir editando' }).click();
  await expect(field).toHaveValue('999');
  await page.getByRole('button', { name: 'Cerrar el detalle' }).click();
  await ask.getByRole('button', { name: 'Descartar' }).click();
  await expect(page.locator('.sell-plan')).toHaveCount(0);
});

test('la ficha de Vigilar: con el lápiz pregunta antes de perder lo escrito; editando un campo, «Atrás» guarda', async ({ page, isMobile }) => {
  test.skip(!!isMobile, 'misma lógica; en el móvil el gráfico empuja la ficha');
  await page.route('**/api/**', (route) => route.abort());
  await page.goto('/demo/lista/1');
  await page.locator('table button[aria-expanded]').first().click();
  await page.getByRole('button', { name: 'Editar precios, orden, objetivos y notas' }).click();
  const notes = page.locator('.sheet [data-field="notes"]');
  await notes.fill('a medias');
  await page.getByRole('button', { name: 'Cerrar el detalle' }).click();
  await page.getByRole('dialog', { name: '¿Descartar los cambios?' }).getByRole('button', { name: 'Seguir editando' }).click();
  await expect(notes).toHaveValue('a medias');
  await page.goBack();
  await page.getByRole('dialog', { name: '¿Descartar los cambios?' }).getByRole('button', { name: 'Descartar' }).click();
  await expect(notes).toHaveCount(0);

  await page.locator('.sheet [data-edit="notes"]').click();
  await notes.fill('nota guardada al volver');
  await page.goBack();
  await expect(page.locator('.sheet [data-edit="notes"]')).toHaveText('nota guardada al volver');
  await expect(page).toHaveURL(/\/demo\/lista\/1$/);
});

test('Escape varias veces seguidas no esconde el formulario', async ({ page }) => {
  const s = await mockServer(page);
  const dialog = await fillBuy(page);
  s.intercept = async (route, path) => {
    if (path !== '/api/operations') return false;
    await new Promise((r) => setTimeout(r, 1_000));
    await route.fulfill({ status: 500, json: {} });
    return true;
  };
  // Guardando: no se cierra, y el error que llega después se ve.
  await dialog.getByRole('button', { name: 'Guardar', exact: true }).click();
  for (let i = 0; i < 3; i++) await page.keyboard.press('Escape');
  await expect(dialog.locator('.error-box')).toBeVisible();
  // Con cambios: pregunta, la quita, vuelve a preguntar; «Seguir editando» devuelve el formulario.
  const ask = page.getByRole('dialog', { name: '¿Descartar los cambios?' });
  await page.keyboard.press('Escape');
  await expect(ask).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(ask).toHaveCount(0);
  await page.keyboard.press('Escape');
  await ask.getByRole('button', { name: 'Seguir editando' }).click();
  await expect(dialog).toBeVisible();
  await expect(dialog.getByRole('button', { name: 'Guardar', exact: true })).toBeEnabled();
});

test('Escape mientras guarda no pregunta si descartar: espera y se cierra sola', async ({ page }) => {
  const s = await mockServer(page);
  const dialog = await fillBuy(page);
  s.intercept = async (_route, path) => {
    if (path === '/api/operations') await new Promise((r) => setTimeout(r, 1_000));
    return false;
  };
  await dialog.getByRole('button', { name: 'Guardar', exact: true }).click();
  await page.keyboard.press('Escape');
  await expect(page.getByText('¿Descartar los cambios?')).toHaveCount(0);
  await expect(page.locator('dialog[open]')).toHaveCount(0);
  expect(s.ops).toHaveLength(1);
});

test('si otro dispositivo cambió la operación, se dice y otro «Guardar» deja lo de aquí', async ({ page }) => {
  const s = await mockServer(page);
  s.ops.push({ id: 1, version: 0, date: '2025-01-10', ticker: 'SAN', type: 'buy', shares: 10, price: 4, fees: 0, fxRate: 1, amountEur: 40, needsReview: false, source: 'manual', broker: null, notes: null });
  s.intercept = async (route, path, method) => {
    if (method !== 'PUT' || !path.startsWith('/api/operations/')) return false;
    const { operation } = route.request().postDataJSON() as { operation: { version: number } };
    if (operation.version === s.ops[0]!.version) return false;
    await route.fulfill({ status: 409, json: { error: 'La operación ha cambiado en otro dispositivo.' } });
    return true;
  };
  await page.goto('/cartera/registro');
  await page.getByRole('button', { name: /Editar SAN/ }).first().click();
  const dialog = page.getByRole('dialog', { name: 'Editar operación' });
  await dialog.getByLabel('Acciones', { exact: true }).fill('12');
  s.ops[0]!.version = 3;
  await dialog.getByRole('button', { name: 'Guardar' }).click();
  await expect(dialog.getByRole('alert')).toContainText('Pulsa «Guardar» otra vez');
  await dialog.getByRole('button', { name: 'Guardar' }).click();
  await expect(dialog).toHaveCount(0);
  expect(s.ops[0]!.shares).toBe(12);
});

test('«Deshacer» sin red deja reintentarlo', async ({ page }) => {
  const s = await mockServer(page);
  s.ops.push({ id: 1, version: 0, date: '2025-01-10', ticker: 'SAN', type: 'buy', shares: 10, price: 4, fees: 0, fxRate: 1, amountEur: 40, needsReview: false, source: 'manual', broker: null, notes: null });
  await page.goto('/cartera/registro');
  await page.getByRole('button', { name: /Editar SAN/ }).first().click();
  await page.getByRole('dialog').getByRole('button', { name: 'Borrar' }).click();
  await expect(page.getByRole('dialog')).toHaveCount(0);
  s.intercept = async (route, path) => { if (path !== '/api/operations') return false; await route.abort(); return true; };
  await page.getByRole('button', { name: 'Deshacer' }).click();
  await expect(page.getByRole('button', { name: 'Reintentar' })).toBeVisible();
  s.intercept = undefined;
  await page.getByRole('button', { name: 'Reintentar' }).click();
  await expect.poll(() => s.ops.length).toBe(1);
});

test('si falla la búsqueda no dice que no hay resultados', async ({ page, isMobile }) => {
  const s = await mockServer(page);
  s.intercept = async (route, path) => { if (!/^\/api\/market\/(search|instruments)/.test(path)) return false; await route.fulfill({ status: 500, json: {} }); return true; };
  await page.goto('/cartera/registro');
  await addOperation(page, isMobile);
  await page.locator('#op-symbol').fill('telefonica');
  await expect(page.getByText('No se pudo buscar.')).toBeVisible({ timeout: 15_000 });
});

/** Otra pestaña del mismo navegador: aquí solo escribe lo que deja apuntado al entrar o salir. */
async function otherTab(page: Page) {
  await page.evaluate(() => { (window as unknown as { alive: boolean }).alive = true; });
  const tab = await page.context().newPage();
  await tab.goto('/condiciones.html');
  return (value: string) => tab.evaluate((v) => localStorage.setItem('watchlist.auth-changed', v), value);
}
const alive = (page: Page) => page.evaluate(() => (window as unknown as { alive?: boolean }).alive === true).catch(() => false);

test('volver a entrar en otra pestaña con la misma cuenta no quita lo que se escribe en esta', async ({ page }) => {
  const s = await mockServer(page);
  const dialog = await fillBuy(page);
  const note = await otherTab(page);
  const refreshes = () => s.calls.filter((c) => c.path === '/api/auth/session/refresh').length;
  const before = refreshes();
  await note('cambio:1');
  await expect.poll(refreshes).toBe(before + 1);
  await note('u-1');
  await page.waitForTimeout(500);
  expect(await alive(page)).toBe(true);
  await expect(dialog.getByLabel('Acciones', { exact: true })).toHaveValue('100');
});

for (const [what, values, session] of [
  ['entra otra cuenta', ['cambio:1'], { status: 200, json: { accessToken: 't2', user: { ...USER, id: 'u-2' } } }],
  ['ya se sabe que la cuenta es otra', ['u-2'], undefined],
  ['se cierra la sesión', ['cambio:1'], { status: 401, json: {} }],
  ['no se puede saber quién ha entrado', ['cambio:1'], { status: 503, json: {} }],
] as const) test(`si en otra pestaña ${what}, esta se recarga aunque haya algo a medias`, async ({ page }) => {
  const s = await mockServer(page);
  const dialog = await fillBuy(page);
  const note = await otherTab(page);
  s.intercept = async (route, path) => {
    if (!session || path !== '/api/auth/session/refresh') return false;
    await route.fulfill(session);
    return true;
  };
  for (const value of values) await note(value);
  await expect.poll(() => alive(page)).toBe(false);
  await expect(dialog).toBeHidden();
});

test('en la app de Android, con la sesión caducada Google entra sin salir de la página', async ({ page }) => {
  const s = await mockServer(page);
  let expiring = false;
  await page.route('https://accounts.google.com/**', (route) => route.abort());
  s.intercept = async (route, path) => {
    if (path !== '/api/auth/config' && !expiring) return false;
    await route.fulfill(path === '/api/auth/config'
      ? { json: { googleClientId: 'x.apps.googleusercontent.com', registrationEnabled: true } }
      : { status: 401, json: { error: 'Tienes que iniciar sesión' } });
    return true;
  };
  await page.goto('/?app=android&login=nativo&version=4');
  const dialog = await fillBuy(page);
  expiring = true;
  await dialog.getByRole('button', { name: 'Guardar', exact: true }).click();
  const expired = page.getByRole('dialog', { name: 'Tu sesión ha caducado' });
  // El botón de la web (aquí, sin el código de Google) y no el selector nativo, que vuelve recargando la página.
  await expect(expired.getByText('Google no está disponible ahora')).toBeVisible();
  await expect(page.locator('dialog[open]').getByLabel('Acciones', { exact: true })).toHaveValue('100');
});

test('con la sesión caducada, recuperar la contraseña se abre aparte y lo escrito sigue', async ({ page }) => {
  const s = await mockServer(page);
  const dialog = await fillBuy(page);
  s.intercept = async (route, path) => {
    if (path === '/api/auth/config') return false;
    await route.fulfill({ status: 401, json: { error: 'Tienes que iniciar sesión' } });
    return true;
  };
  await dialog.getByRole('button', { name: 'Guardar', exact: true }).click();
  const expired = page.getByRole('dialog', { name: 'Tu sesión ha caducado' });
  await expired.getByLabel('Email', { exact: true }).fill(USER.email);
  const [tab] = await Promise.all([
    page.context().waitForEvent('page'),
    expired.getByRole('link', { name: '¿Has olvidado tu contraseña?' }).click(),
  ]);
  await expect(tab).toHaveURL(/\/recuperar$/);
  await expect(tab.getByLabel('Email', { exact: true })).toHaveValue(USER.email);
  await expect(expired).toBeVisible();
  await expect(page.locator('dialog[open]').getByLabel('Acciones', { exact: true })).toHaveValue('100');
});
