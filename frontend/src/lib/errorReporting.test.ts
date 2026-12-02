import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { reportClientError, resetErrorReportingForTests } from './errorReporting.ts';

const beacon = vi.fn<(url: string, data: Blob) => boolean>(() => true);

async function sentBodies() {
  return Promise.all(beacon.mock.calls.map(async ([, blob]) => JSON.parse(await blob.text()) as Record<string, string>));
}

describe('reportClientError', () => {
  beforeEach(() => {
    beacon.mockClear();
    // Los tests corren en Node: basta con lo que usa el módulo.
    vi.stubGlobal('navigator', { sendBeacon: beacon });
    vi.stubGlobal('window', { location: { pathname: '/cartera/registro' } });
    resetErrorReportingForTests(true);
  });

  afterEach(() => {
    resetErrorReportingForTests(false);
    vi.unstubAllGlobals();
  });

  it('envía tipo, mensaje, traza y la ruta sin consulta ni fragmento', async () => {
    reportClientError('render', new TypeError('x is undefined'), '\n    at Cartera');

    expect(beacon).toHaveBeenCalledWith('/api/client-errors', expect.any(Blob));
    const [body] = await sentBodies();
    expect(body!.kind).toBe('render');
    expect(body!.message).toBe('TypeError: x is undefined');
    expect(body!.stack).toContain('at Cartera');
    expect(body!.path).toBe('/cartera/registro');
  });

  it('ignora los avisos de ResizeObserver, que no son fallos', () => {
    reportClientError('error', 'ResizeObserver loop completed with undelivered notifications.');
    reportClientError('error', 'ResizeObserver loop limit exceeded');

    expect(beacon).not.toHaveBeenCalled();
  });

  it('no repite el mismo error y envía como mucho cinco por página', () => {
    reportClientError('error', 'mismo');
    reportClientError('error', 'mismo');
    for (let i = 0; i < 10; i++) reportClientError('unhandledrejection', `fallo ${i}`);

    expect(beacon).toHaveBeenCalledTimes(5);
  });

  it('no envía nada si está desactivado', () => {
    resetErrorReportingForTests(false);
    reportClientError('error', new Error('boom'));

    expect(beacon).not.toHaveBeenCalled();
  });
});
