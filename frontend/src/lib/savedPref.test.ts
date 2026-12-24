import { QueryClient } from '@tanstack/react-query';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { beforeAsking, noteSave } from '../api/userData.ts';

const server = vi.hoisted(() => ({ prefs: {} as Record<string, unknown> }));
const pending = vi.hoisted(() => ({ values: {} as Record<string, unknown> }));
vi.mock('../api/client.ts', () => ({
  api: {
    updatePrefs: async (patch: Record<string, unknown>) => {
      const answered = noteSave('PATCH', '/api/prefs');
      await Promise.resolve();
      answered();
      return { ...Object.assign(server.prefs, patch) };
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

  it('con otro guardado cruzado solo pone lo suyo', async () => {
    const answered = noteSave('PATCH', '/api/prefs');
    await savePref(qc, 'efectivo', 2);
    answered();
    expect(cached()).toEqual({ efectivo: 2, orden: 'viejo' });
  });
});
