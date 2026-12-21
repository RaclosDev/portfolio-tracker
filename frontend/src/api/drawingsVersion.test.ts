import { describe, expect, it } from 'vitest';
import { createDrawingsVersions } from './drawingsVersion.ts';

describe('versión de los dibujos', () => {
  it('una lectura deja su versión si no hubo guardados entre medias', () => {
    const v = createDrawingsVersions();
    const t = v.readStart('SAN.MC');
    v.readDone('SAN.MC', t, '"1"');
    expect(v.get('SAN.MC')).toBe('"1"');
  });

  it('una lectura que salió antes de un guardado no pisa la versión del guardado', () => {
    const v = createDrawingsVersions();
    const t = v.readStart('SAN.MC');
    v.writeStart('SAN.MC');
    v.writeDone('SAN.MC', '"2"');
    v.readDone('SAN.MC', t, '"1"');
    expect(v.get('SAN.MC')).toBe('"2"');
  });

  it('cada valor va por su cuenta', () => {
    const v = createDrawingsVersions();
    const t = v.readStart('IBE.MC');
    v.writeStart('SAN.MC');
    v.readDone('IBE.MC', t, '"7"');
    expect(v.get('IBE.MC')).toBe('"7"');
  });
});
