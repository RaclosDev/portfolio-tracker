import { expect, test, type Page } from '@playwright/test';
import { mockServer, SETTINGS } from './mockServer';

/** Abre «Nuevo aviso» de un valor con precio y lo rellena. `answer` contesta a los guardados. */
async function open(page: Page) {
  const s = await mockServer(page);
  const saved = new Map<string, { id: string; price: number }>();
  const mode = { value: 'ok' as 'ok' | 'offline' | 'lost' };
  s.intercept = async (route, path, method) => {
    if (path === '/api/settings' && method === 'GET') {
      await (mode.value === 'offline' ? route.abort('internetdisconnected') : route.fulfill({ json: { ...SETTINGS, priceAlerts: [...saved.values()] } }));
      return true;
    }
    if (path === '/api/market/quote/SAN.MC') {
      await route.fulfill({ json: { symbol: 'SAN.MC', name: 'Banco Santander', price: 11.15, currency: 'EUR', quoteType: 'EQUITY' } });
      return true;
    }
    if (!path.startsWith('/api/settings/price-alerts/')) return false;
    if (mode.value === 'offline') { await route.abort('internetdisconnected'); return true; }
    const alert = route.request().postDataJSON() as { id: string; price: number };
    saved.set(alert.id, alert);
    await (mode.value === 'lost' ? route.fulfill({ status: 502, body: 'Bad gateway' }) : route.fulfill({ json: { ...SETTINGS, priceAlerts: [...saved.values()] } }));
    return true;
  };
  await page.goto('/?valor=SAN.MC');
  await page.getByRole('button', { name: 'Aviso', exact: true }).first().click();
  const dialog = page.getByRole('dialog', { name: /Aviso de precio/ });
  await dialog.locator('#price-alert-price').fill('12');
  return { dialog, saved, mode, create: dialog.getByRole('button', { name: 'Crear aviso' }) };
}

test('un aviso que no se ha podido guardar no se queda en la lista, y al salir pregunta', async ({ page, isMobile }) => {
  test.skip(!isMobile, 'en escritorio se abre desde Avisos; el formulario es el mismo');
  const { dialog, mode, create } = await open(page);
  mode.value = 'offline';
  await create.click();
  await expect(dialog.getByRole('alert')).toBeVisible();
  await expect(dialog.getByRole('heading', { name: 'Avisos de este valor' })).toHaveCount(0);
  await expect(dialog.locator('#price-alert-price')).toHaveValue('12');
  await page.keyboard.press('Escape');
  await page.getByRole('button', { name: 'Descartar', exact: true }).click();
  await expect(dialog).toHaveCount(0);
});

test('si se pierde la respuesta y se vuelve a pulsar, el aviso no se duplica', async ({ page, isMobile }) => {
  test.skip(!isMobile, 'en escritorio se abre desde Avisos; el formulario es el mismo');
  const { dialog, saved, mode, create } = await open(page);
  mode.value = 'lost';
  await create.click();
  await expect(dialog.getByRole('alert')).toBeVisible();
  mode.value = 'ok';
  await create.click();
  await expect(dialog).toHaveCount(0);
  expect([...saved.values()].map((a) => a.price)).toEqual([12]);
});
