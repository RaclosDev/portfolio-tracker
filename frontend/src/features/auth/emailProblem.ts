/** Lo que le falta al correo escrito, o nada si parece bueno. El servidor hace la comprobación de verdad. */
export const emailProblem = (email: string) =>
  !email.trim() ? 'Escribe tu email.' : /^\S+@\S+\.\S+$/.test(email.trim()) ? null : 'Falta algo en el email: nombre@ejemplo.com.';
