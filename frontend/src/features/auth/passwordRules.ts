/** Reglas de una contraseña nueva, las mismas que exige el servidor (registro y recuperar la contraseña). */
export const MIN_PASSWORD = 12;
/** bcrypt solo admite 72 bytes: con tildes o emojis caben menos caracteres. */
export const MAX_PASSWORD_BYTES = 72;

/** Qué le falta a una contraseña nueva, o null si vale. */
export function newPasswordProblem(password: string): string | null {
  if (password.length < MIN_PASSWORD) return `La contraseña debe tener al menos ${MIN_PASSWORD} caracteres.`;
  if (new TextEncoder().encode(password).length > MAX_PASSWORD_BYTES) {
    return 'La contraseña es demasiado larga: como mucho 72 caracteres (menos si lleva tildes o emojis).';
  }
  return null;
}
