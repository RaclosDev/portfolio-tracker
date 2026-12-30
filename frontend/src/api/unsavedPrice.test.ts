import type { Item } from '@/shared';
import { beforeEach, expect, it, vi } from 'vitest';

/* Qué avisos de precio sin guardar se van al guardar un valor: los del precio que cambia, y al restaurar una copia, todos. */
vi.hoisted(() => {
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => {}, removeItem: () => {} });
  vi.stubGlobal('document', { visibilityState: 'visible', addEventListener: () => {}, documentElement: { classList: { toggle: () => {} } } });
  vi.stubGlobal('window', { location: { pathname: '/' }, dispatchEvent: () => true, addEventListener: () => {} });
});
vi.mock('../lib/pushAccount.ts', () => ({ rememberPushAccount: vi.fn(), forgetPushAccount: vi.fn() }));
vi.mock('./client.ts', async (original) => ({ ...(await original<object>()), api: { updateItem: vi.fn(async () => ({})) } }));
vi.mock('../components/feedback.tsx', () => ({ retireToasts: vi.fn(), toast: vi.fn(), confirmAction: vi.fn() }));
const { retireToasts } = await import('../components/feedback.tsx');
const { putItem, unsavedPrice } = await import('./hooks.ts');
const { discardAll } = await import('../lib/saving.ts');
beforeEach(() => vi.clearAllMocks());

const now = { id: 7, buyPrices: [9, 8], sellPrices: [12] } as unknown as Item;
const buy = (price?: number) => unsavedPrice(7, 'buyPrices', price);
it.each([
  ['cambiar el primero', { buyPrices: [8.5, 8] }, [buy(9)]],
  ['quitar el primero: el segundo sigue pendiente', { buyPrices: [8] }, [buy(9)]],
  ['añadir otro', { buyPrices: [9, 8, 7] }, [buy()]],
  ['los mismos en otro orden', { buyPrices: [8, 9] }, []],
  ['uno de venta', { sellPrices: [13] }, [unsavedPrice(7, 'sellPrices', 12)]],
  ['una nota', { notes: 'x' }, []],
])('%s', async (_, data, gone) => {
  await putItem(now, data);
  expect(vi.mocked(retireToasts).mock.calls.map(([about]) => about)).toEqual(gone);
});

it('un precio no se confunde con otro que empieza igual', () => {
  expect(buy(13).startsWith(buy(1))).toBe(false);
});

it('restaurar una copia los quita todos', () => {
  discardAll();
  expect(retireToasts).toHaveBeenCalledWith('failed:');
});
