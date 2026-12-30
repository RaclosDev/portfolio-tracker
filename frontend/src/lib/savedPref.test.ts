import { QueryClient } from '@tanstack/react-query';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { beforeAsking, noteSave } from '../api/userData.ts';

const server = vi.hoisted(() => ({ prefs: {} as Record<string, unknown>, lost: false }));
const pending = vi.hoisted(() => ({ values: {} as Record<string, unknown> }));
vi.mock('../api/client.ts', () => ({
  api: {
    updatePrefs: async (patch: Record<string, unknown>) => {
      const answered = noteSave('PATCH', '/api/prefs');
      await Promise.resolve();
      answered();
      const saved = { ...Object.assign(server.prefs, patch) };
      if (server.lost) throw new Error('sin respuesta');
      return saved;
    },
  },
}));
vi.mock('../api/hooks.ts', () => ({ keys: { prefs: ['prefs'] } }));
vi.mock('./accountPrefs.ts', () => ({ unsentAll: () => pending.values, usePrefs: vi.fn() }));
const { savePref } = await import('./savedPref.ts');

describe('guardar el efectivo o los pesos', () => {
  let qc: QueryClient;
  beforeEach(() => {
    qc = new QueryClient();
    qc.setQueryData(['prefs'], { efectivo: 1, orden: 'viejo' }, { updatedAt: 1 });
    server.prefs = { efectivo: 1, orden: 'de otro dispositivo' };
    server.lost = false;
    pending.values = {};
  });
  const cached = () => qc.getQueryData(['prefs']);

  it('deja a la vista lo demás que trae la respuesta, aunque el arranque llegue después', async () => {
    const boot = beforeAsking(qc, { newest: true });
    const old = { ...server.prefs };
    await new Promise((done) => setTimeout(done, 5));
    await savePref(qc, 'efectivo', 2);
    boot(['prefs'], old);
    expect(cached()).toEqual({ efectivo: 2, orden: 'de otro dispositivo' });
  });

  it('lo elegido aquí y aún sin guardar sigue por encima', async () => {
    pending.values = { orden: 'pendiente' };
    await savePref(qc, 'efectivo', 2);
    expect(cached()).toEqual({ efectivo: 2, orden: 'pendiente' });
  });

  it('si la respuesta se pierde, lo dice y se vuelve a pedir lo que hay', async () => {
    server.lost = true;
    await expect(savePref(qc, 'efectivo', 2)).rejects.toThrow('sin respuesta');
    expect(qc.getQueryState(['prefs'])!.isInvalidated).toBe(true);
  });

  it('con otro guardado cruzado solo pone lo suyo', async () => {
    const answered = noteSave('PATCH', '/api/prefs');
    await savePref(qc, 'efectivo', 2);
    answered();
    expect(cached()).toEqual({ efectivo: 2, orden: 'viejo' });
  });
});
