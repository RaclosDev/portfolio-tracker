/** Texto para buscar sin tildes ni mayúsculas: «telefonica» encuentra Telefónica y «sanchez», Sánchez. */
export const fold = (s: string) => s.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase();
