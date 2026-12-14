/**
 * Conexión lenta o con ahorro de datos (lo que dice el navegador; donde no lo dice, se supone que no). Sirve para no
 * adelantar descargas que aún no hacen falta: en una red lenta compiten con los datos de la pantalla que se abre.
 */
export function slowConnection(): boolean {
  const c = (navigator as Navigator & { connection?: { saveData?: boolean; effectiveType?: string } }).connection;
  return !!c && (c.saveData === true || c.effectiveType === 'slow-2g' || c.effectiveType === '2g' || c.effectiveType === '3g');
}
