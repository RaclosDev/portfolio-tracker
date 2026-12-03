/** Preferencias del gráfico que son de cada dispositivo (no se guardan en la cuenta). */
const ROTATE_KEY = 'watchlist.grafico.girar';

/** Si al girar el móvil con el gráfico a la vista pasa solo a pantalla completa (por defecto, sí). */
export function rotateFullEnabled(): boolean {
  try {
    return localStorage.getItem(ROTATE_KEY) !== '0';
  } catch {
    return true;
  }
}

export function setRotateFullEnabled(on: boolean) {
  try {
    localStorage.setItem(ROTATE_KEY, on ? '1' : '0');
  } catch {
    /* sin almacenamiento: vale para esta sesión */
  }
}
