import { describe, expect, it } from 'vitest';
import { MIN_PASSWORD, newPasswordProblem } from './passwordRules.ts';

describe('newPasswordProblem', () => {
  it('pide el mínimo de caracteres del registro', () => {
    expect(newPasswordProblem('a'.repeat(MIN_PASSWORD - 1))).toContain(`${MIN_PASSWORD} caracteres`);
    expect(newPasswordProblem('a'.repeat(MIN_PASSWORD))).toBeNull();
  });

  it('cuenta bytes, no caracteres: con tildes caben menos de 72', () => {
    expect(newPasswordProblem('a'.repeat(72))).toBeNull();
    expect(newPasswordProblem('a'.repeat(73))).toContain('demasiado larga');
    expect(newPasswordProblem('ñ'.repeat(37))).toContain('demasiado larga');
  });
});
