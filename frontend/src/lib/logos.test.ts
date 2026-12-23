import { IDBFactory } from 'fake-indexeddb';
import { beforeEach, expect, it, vi } from 'vitest';

const A = 'ES0113900J37', B = 'US0378331005', C = 'US5949181045';
let asked: string[][] = [];
let answer: (isins: string[]) => Promise<Response>;

async function load() {
  vi.resetModules();
  vi.stubGlobal('window', { location: { pathname: '/lista/1' }, addEventListener: () => undefined, dispatchEvent: () => true });
  vi.stubGlobal('localStorage', { getItem: () => null, setItem: () => undefined, removeItem: () => undefined });
  vi.stubGlobal('fetch', (url: string) => {
    const isins = new URL(url, 'http://x').searchParams.get('isin')!.split(',');
    asked.push(isins);
    return answer(isins);
  });
  return import('./logos.ts');
}
const wait = (m: Awaited<ReturnType<typeof load>>, isins: string[]) => Promise.all(isins.map((i) => new Promise<void>((ok) => { m.waitLogo(i, ok); })));

beforeEach(() => {
  asked = [];
  answer = () => Promise.resolve(Response.json({ [A]: '<svg>a</svg>', [B]: null }));
  vi.stubGlobal('indexedDB', new IDBFactory());
});

it('los de una pantalla van en una petición; el que no viene se pide aparte', async () => {
  const m = await load();
  await wait(m, [A, B, C, A]);
  expect(asked).toEqual([[A, B, C]]);
  expect(m.knownLogo(A)).toBe(`data:image/svg+xml,${encodeURIComponent('<svg>a</svg>')}`);
  expect(m.knownLogo(B)).toBeNull();
  expect(m.knownLogo(C)).toBe('ask');
});

it('en la siguiente visita salen los guardados sin pedirlos', async () => {
  await wait(await load(), [A, B]);
  await vi.waitFor(async () => {
    const again = await load();
    await new Promise((r) => setTimeout(r, 20));
    expect(again.knownLogo(A)).toContain('data:');
    expect(again.knownLogo(B)).toBeUndefined();
  });
});

it('de sesenta en sesenta, y si falla cada uno por su lado', async () => {
  answer = () => Promise.reject(new Error('sin red'));
  const m = await load();
  const many = Array.from({ length: 70 }, (_, i) => `X${i}`);
  await wait(m, many);
  expect(asked.map((a) => a.length)).toEqual([60, 10]);
  expect(many.every((i) => m.knownLogo(i) === 'ask')).toBe(true);
});
