import { afterEach, expect, it, vi } from 'vitest';

/* Recargar o cerrar con algo guardándose: pregunta el navegador, y solo entonces. */
const asks = vi.hoisted(() => {
  let listener: ((e: Event) => void) | undefined;
  vi.stubGlobal('addEventListener', (type: string, f: (e: Event) => void) => { if (type === 'beforeunload') listener = f; });
  vi.stubGlobal('window', { location: { pathname: '/' }, dispatchEvent: () => true, addEventListener: () => {} });
  vi.stubGlobal('document', { visibilityState: 'visible', addEventListener: () => {}, documentElement: { classList: { toggle: () => {} } } });
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => {}, removeItem: () => {} });
  return () => { const e = new Event('beforeunload', { cancelable: true }); listener!(e); return e.defaultPrevented; };
});
vi.mock('../lib/pushAccount.ts', () => ({ rememberPushAccount: vi.fn(), forgetPushAccount: vi.fn() }));
vi.mock('../api/client.ts', async (original) => ({ ...(await original<object>()), api: { items: vi.fn(), updateItem: vi.fn() } }));

let hold: (data: unknown) => void;
const held = () => new Promise<never>((ok) => { hold = ok as typeof hold; });
afterEach(() => vi.clearAllMocks());

it('pregunta mientras se lee y se guarda un precio, y ya guardado no', async () => {
  await import('./unsaved.ts');
  const { api } = await import('../api/client.ts');
  const { patchItem } = await import('../api/hooks.ts');
  const item = { id: 7, buyPrices: [9] } as never;
  expect(asks()).toBe(false);
  vi.mocked(api.items).mockImplementation(held);
  vi.mocked(api.updateItem).mockImplementation(held);
  const saved = patchItem(item, { buyPrices: [8.5] });
  expect(asks()).toBe(true);
  hold([item]);
  await vi.waitFor(() => expect(api.updateItem).toHaveBeenCalled());
  expect(asks()).toBe(true);
  hold(item);
  await saved;
  expect(asks()).toBe(false);
});

it('pregunta con cualquier guardado sin contestar, menos lo que se queda en el navegador', async () => {
  await import('./unsaved.ts');
  const { noteSave } = await import('../api/userData.ts');
  for (const [method, url, lost] of [
    ['POST', '/api/operations', true], ['PATCH', '/api/lists/4', true], ['PUT', '/api/settings/price-alerts/a', true],
    ['PATCH', '/api/prefs', false], ['PUT', '/api/drawings/SAN.MC', false], ['POST', '/api/visited', false], ['GET', '/api/items', false],
  ] as const) {
    const answered = noteSave(method, url);
    expect(asks(), url).toBe(lost);
    answered();
    expect(asks()).toBe(false);
  }
});

it('un segundo precio que espera al primero también cuenta', async () => {
  await import('./unsaved.ts');
  const { createLevelSaver } = await import('../features/watchlist/levelEdits.ts');
  const save = createLevelSaver(held, () => {});
  const row = { id: 7, buyPrices: [9], sellPrices: [] };
  const to = (price: number) => (from: readonly number[]) => ({ from, to: [price] });
  void save(row, 'buy', to(8));
  await vi.waitFor(() => expect(asks()).toBe(false)); // `held` no pasa por `patchItem`
  void save(row, 'buy', to(7));
  expect(asks()).toBe(true);
});
