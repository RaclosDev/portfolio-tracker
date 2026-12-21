/**
 * Desplazamiento suave, salvo si el sistema pide reducir el movimiento (WCAG 2.3.3): entonces se salta sin animar.
 * Se mira en cada llamada, así un cambio en el sistema vale sin recargar.
 */
export function scrollBehavior(): ScrollBehavior {
  const reduce = typeof matchMedia === 'function' && matchMedia('(prefers-reduced-motion: reduce)').matches;
  return reduce ? 'auto' : 'smooth';
}
