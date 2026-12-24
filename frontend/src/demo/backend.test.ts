import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * La demo pide al servidor las cotizaciones y los cierres al cargarse, y las velas del gráfico al abrirlo. Aquí el
 * servidor es un `fetch` falso que apunta qué se le pide.
 */
const calls: string[] = [];
const closes = { t0: '2026-01-02', d: Array.from({ length: 30 }, (_, i) => (i === 0 ? 0 : 1)), c: Array.from({ length: 30 }, (_, i) => 17 + i / 10) };

async function loadDemo(serve: (url: string) => Response | undefined) {
  vi.stubGlobal('window', { location: { pathname: '/demo', search: '', origin: 'https://cartera.test' }, parent: null });
  vi.stubGlobal('fetch', vi.fn(async (url: string) => {
    calls.push(url);
    const res = serve(url);
    if (!res) throw new TypeError('Failed to fetch');
    return res;
  }));
  return import('./backend.ts');
}
const json = (data: unknown, status = 200) => new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json' } });

describe('demo: velas bajo demanda', () => {
  beforeEach(() => { calls.length = 0; });
  afterEach(() => { vi.unstubAllGlobals(); vi.resetModules(); });

  it('al arrancar pide las cotizaciones y los cierres, no las velas de todos los valores', async () => {
    const demo = await loadDemo((url) => url.endsWith('/demo/quotes') ? json({ quotes: {} })
      : url.endsWith('/demo/closes') ? json({ quotes: {}, closes: { 'IBE.MC': closes } }) : undefined);
    await (await demo.demoFetch('GET', '/api/portfolio')).json();
    expect(calls).toEqual(['/api/public/market/demo/quotes', '/api/public/market/demo/closes']);
  });

  it('el gráfico pide las velas de su valor; sin ellas, las arma con los cierres y nunca sale vacío', async () => {
    const real = [{ t: '2026-01-02', o: 17, h: 17.3, l: 16.9, c: 17.1 }, { t: '2026-01-05', o: 17.1, h: 17.4, l: 17, c: 17.2 }];
    const demo = await loadDemo((url) => url.endsWith('/demo/quotes') ? json({ quotes: {} })
      : url.endsWith('/demo/closes') ? json({ quotes: {}, closes: { 'IBE.MC': closes, 'SAN.MC': closes } })
      : url.includes('/demo/candles/IBE.MC?interval=1d') ? json(real)
      : url.includes('/demo/candles/SAN.MC') ? new Response(null, { status: 204 }) : undefined);
    const ibe = await (await demo.demoFetch('GET', '/api/market/candles/IBE.MC')).json();
    expect(ibe.candles).toEqual(real);
    const san = await (await demo.demoFetch('GET', '/api/market/candles/SAN.MC')).json();
    expect(san.candles).toHaveLength(30);
    expect(san.candles[1]).toMatchObject({ t: '2026-01-03', o: 17, c: 17.1 });
  });

  it('los cierres compactos se despliegan con sus fechas', async () => {
    const demo = await loadDemo(() => undefined);
    expect(demo.expandCloses({ t0: '2026-12-18', d: [0, 3, 1], c: [17.1, 17.3, 17.4] })).toEqual([
      { t: '2026-12-18', c: 17.1 }, { t: '2026-12-21', c: 17.3 }, { t: '2026-12-22', c: 17.4 },
    ]);
  });
});

it('al cambiar un ajuste de un bloque, los demás del bloque se quedan', async () => {
  const demo = await loadDemo(() => undefined);
  await demo.demoFetch('PATCH', '/api/settings', { notifications: { near: false }, colors: { up: '#111111' }, hiddenColumns: ['per'] });
  await demo.demoFetch('PATCH', '/api/settings', { notifications: { orders: false }, colors: { down: '#222222' }, hiddenColumns: [] });
  expect(await (await demo.demoFetch('GET', '/api/settings')).json()).toMatchObject({
    notifications: { near: false, orders: false, reached: true }, colors: { up: '#111111', down: '#222222' }, hiddenColumns: [],
  });
  vi.unstubAllGlobals();
  vi.resetModules();
});

it('la ficha abierta desde el buscador lleva los mismos datos que la de la lista', async () => {
  const demo = await loadDemo(() => undefined);
  const { targets } = await (await demo.demoFetch('GET', '/api/market/targets/TEF.MC')).json();
  expect(targets).toMatchObject({ analysts: expect.any(Number), trailingPE: expect.any(Number) });
  vi.unstubAllGlobals();
});
