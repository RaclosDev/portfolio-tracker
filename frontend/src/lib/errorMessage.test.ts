import { describe, expect, it } from 'vitest';
import { readableError } from './errorMessage.ts';

/** Como `ApiError` de `api/client.ts`, sin cargar el cliente (toca `window`). */
const apiError = (status: number, message: string) => Object.assign(new Error(message), { status });

describe('texto de un error para el usuario', () => {
  it('deja los mensajes de la API y de la app', () => {
    expect(readableError(apiError(409, 'La lista ya existe'))).toBe('La lista ya existe');
    expect(readableError(new Error('El archivo está vacío.'))).toBe('El archivo está vacío.');
    expect(readableError(apiError(503, 'Las notificaciones no están configuradas en el servidor.'))).toBe('Las notificaciones no están configuradas en el servidor.');
  });

  it('oculta los técnicos: sin red, tiempo agotado y fallos del servidor', () => {
    expect(readableError(new TypeError('Failed to fetch'))).toBeNull();
    expect(readableError(new TypeError('Load failed'))).toBeNull();
    expect(readableError(Object.assign(new Error('signal timed out'), { name: 'TimeoutError' }))).toBeNull();
    expect(readableError(apiError(502, 'Error 502'))).toBeNull();
    expect(readableError(apiError(404, 'Error 404'))).toBeNull();
  });

  it('sin error o sin texto, nada', () => {
    expect(readableError('texto suelto')).toBeNull();
    expect(readableError(new Error(''))).toBeNull();
  });
});
