import { beforeEach, describe, expect, it, vi } from 'vitest';
import settingsSource from '../features/settings/SettingsDialog.tsx?raw';
import bannerSource from './UpdateBanner.tsx?raw';

const authorizedFetch = vi.fn();
vi.mock('../api/client.ts', () => ({ authorizedFetch: (...args: unknown[]) => authorizedFetch(...args) }));

const { fetchHealth, fetchHealthDetail, healthQuery } = await import('./healthQuery.ts');

const json = (status: number, body: unknown) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

describe('estado del servidor (/api/health)', () => {
  beforeEach(() => authorizedFetch.mockReset());

  it('la clave health tiene una sola función de consulta, la misma en el aviso de versión y en Ajustes', () => {
    expect(healthQuery.queryKey).toEqual(['health']);
    expect(healthQuery.queryFn).toBe(fetchHealth);
    for (const source of [bannerSource, settingsSource]) {
      expect(source).toContain('...healthQuery');
      expect(source).not.toMatch(/queryKey:\s*\[\s*'health'\s*\]/);
      expect(source).not.toContain("fetch('/api/health')");
    }
  });

  it('lee la versión de la respuesta pública', async () => {
    authorizedFetch.mockResolvedValue(json(200, { ok: true, version: 'abc1234' }));
    await expect(fetchHealth()).resolves.toEqual({ ok: true, version: 'abc1234' });
    expect(authorizedFetch).toHaveBeenCalledWith('GET', '/api/health');
  });

  it('con el vigilante de avisos atascado (503) la versión sigue llegando: no es un error para la web', async () => {
    authorizedFetch.mockResolvedValue(json(503, { ok: false, version: 'abc1234', problem: 'avisos-atascados' }));
    await expect(fetchHealth()).resolves.toMatchObject({ ok: false, version: 'abc1234' });
  });

  it('una respuesta que no es del servidor de la app sí es un error', async () => {
    authorizedFetch.mockResolvedValue(new Response('<html>Bad Gateway</html>', { status: 502 }));
    await expect(fetchHealth()).rejects.toThrow('Error 502');
  });

  it('el detalle se pide aparte y falla si la cuenta no es la propietaria', async () => {
    authorizedFetch.mockResolvedValue(json(200, { ok: true, version: 'abc1234', memory: { rssMb: 400 } }));
    await expect(fetchHealthDetail()).resolves.toMatchObject({ memory: { rssMb: 400 } });
    expect(authorizedFetch).toHaveBeenCalledWith('GET', '/api/health?detail=1');
    authorizedFetch.mockResolvedValue(json(403, { error: 'El detalle del estado solo lo ve la cuenta propietaria.' }));
    await expect(fetchHealthDetail()).rejects.toThrow('Error 403');
  });
});
