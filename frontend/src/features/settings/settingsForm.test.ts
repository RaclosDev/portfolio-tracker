import { DEFAULT_COLORS, DEFAULT_SETTINGS, DEFAULT_STATUS_NAMES, type Settings } from '@/shared';
import { describe, expect, it } from 'vitest';
import { rebaseForm, settingsPatch, settleForm, toForm } from './settingsForm.ts';

const saved: Settings = {
  ...DEFAULT_SETTINGS,
  statusNames: { ...DEFAULT_STATUS_NAMES, near: 'Casi' },
  colors: { ...DEFAULT_COLORS, up: '#111111', down: '#222222' },
};

describe('lo que se manda al guardar', () => {
  it('de cada bloque, solo las claves cambiadas; sin cambios, nada', () => {
    expect(settingsPatch(saved, saved)).toEqual({});
    expect(settingsPatch({
      ...saved,
      notifications: { ...saved.notifications, near: false },
      colors: { ...saved.colors, up: '#333333' },
      tagNames: { ...saved.tagNames, etf: 'Fondo' },
    }, saved)).toEqual({ notifications: { near: false }, colors: { up: '#333333' }, tagNames: { etf: 'Fondo' } });
  });

  it('volver a los de serie manda el valor de serie de lo que se había cambiado', () => {
    expect(settingsPatch({ ...saved, statusNames: DEFAULT_STATUS_NAMES, colors: DEFAULT_COLORS }, saved))
      .toEqual({ statusNames: { near: DEFAULT_STATUS_NAMES.near }, colors: { up: DEFAULT_COLORS.up, down: DEFAULT_COLORS.down } });
  });

  it('los umbrales y las columnas van enteros', () => {
    expect(settingsPatch({ ...saved, bands: { ...saved.bands, far: 30 }, hiddenColumns: ['per'] }, saved))
      .toEqual({ bands: { ...saved.bands, far: 30 }, hiddenColumns: ['per'] });
  });
});

it('si llegan otros ajustes con el formulario a medias, lo escrito se queda y lo demás se pone al día', () => {
  const from = toForm(saved);
  const form = { ...from, invest: '', theme: 'dark' as const, notif: { ...from.notif, near: false }, colors: { ...from.colors, up: '#333333' } };
  const to = toForm({ ...saved, defaultInvest: 9000, density: 'compact',
    notifications: { ...saved.notifications, orders: false }, colors: { ...saved.colors, up: '#444444', down: '#555555' } });
  const next = rebaseForm(form, from, to);
  expect(next).toEqual({ ...to, invest: '', theme: 'dark', notif: { ...to.notif, near: false }, colors: { ...to.colors, up: '#333333' } });
  // Sin nada escrito queda idéntico a lo guardado, también en el orden: si no, pediría guardar.
  expect(JSON.stringify(rebaseForm(from, from, to))).toBe(JSON.stringify(to));
});

describe('lo que vuelve a quedar como estaba no es un cambio', () => {
  const from = toForm({ ...saved, hiddenColumns: ['per', 'nota'], extraColumns: ['yield', 'pe'] });

  it('las mismas columnas en otro orden', () => {
    expect(settleForm({ ...from, hidden: ['nota', 'per'], extra: ['pe', 'yield'] }, from)).toEqual(from);
    expect(settleForm({ ...from, hidden: ['nota'] }, from).hidden).toEqual(['nota']);
    expect(settleForm({ ...from, hidden: ['nota', 'otra'] }, from).hidden).toEqual(['nota', 'otra']);
  });

  it('un aviso de compra apagado y encendido, con el de venta que lo seguía', () => {
    const notif = { ...from.notif, reached: true, sellReached: null };
    const base = { ...from, notif };
    expect(settleForm({ ...base, notif: { ...notif, sellReached: true } }, base)).toEqual(base);
    // Apagado de verdad, el de venta se queda como se veía y hay que mandarlo.
    const off = { ...notif, reached: false, sellReached: true };
    expect(settleForm({ ...base, notif: off }, base).notif).toEqual(off);
    // Elegido antes por su cuenta, no se toca.
    const own = { ...base, notif: { ...notif, sellReached: false } };
    expect(settleForm({ ...own, notif: { ...notif, sellReached: true } }, own).notif.sellReached).toBe(true);
  });
});
