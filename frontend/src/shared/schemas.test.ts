import { describe, expect, it } from 'vitest';
import {
  DEFAULT_BANDS, DEFAULT_COLORS, DEFAULT_NOTIFICATIONS, DEFAULT_SETTINGS, DEFAULT_STATUS_NAMES, DEFAULT_TAG_NAMES,
} from './defaults.ts';
import { bandsSchema, colorsSchema, notificationSettingsSchema, settingsSchema, statusNamesSchema, tagNamesSchema } from './schemas.ts';

describe('valores por defecto escritos a mano', () => {
  it('coinciden con los que da cada esquema con un objeto vacío', () => {
    expect(DEFAULT_COLORS).toEqual(colorsSchema.parse({}));
    expect(DEFAULT_BANDS).toEqual(bandsSchema.parse({}));
    expect(DEFAULT_STATUS_NAMES).toEqual(statusNamesSchema.parse({}));
    expect(DEFAULT_TAG_NAMES).toEqual(tagNamesSchema.parse({}));
    expect(DEFAULT_NOTIFICATIONS).toEqual(notificationSettingsSchema.parse({}));
    expect(DEFAULT_SETTINGS).toEqual(settingsSchema.parse({}));
  });
});
