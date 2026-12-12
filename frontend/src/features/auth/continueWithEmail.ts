import { ApiError, api } from '../../api/client.ts';

/** Mínimo de caracteres de una contraseña nueva (lo exige también el servidor). */
export const MIN_PASSWORD = 12;

/**
 * «Continuar» con correo y contraseña: entra si son de una cuenta. Si no, y se puede crear cuentas, la crea con esa
 * contraseña; si el correo ya tenía cuenta (409), lo que fallaba era la contraseña y se enseña ese error.
 */
export async function continueWithEmail(email: string, password: string, registrationEnabled: boolean): Promise<void> {
  try {
    await api.login(email, password);
  } catch (cause) {
    if (!(cause instanceof ApiError) || cause.status !== 401 || !registrationEnabled) throw cause;
    if (password.length < MIN_PASSWORD) {
      throw new ApiError(401, `${cause.message.replace(/\.$/, '')}. Para crear una cuenta nueva, la contraseña necesita al menos ${MIN_PASSWORD} caracteres.`);
    }
    try {
      await api.register(email, password);
    } catch (registerCause) {
      throw registerCause instanceof ApiError && registerCause.status === 409 ? cause : registerCause;
    }
  }
}
