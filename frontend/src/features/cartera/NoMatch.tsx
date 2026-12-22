/** Lo buscado o filtrado no da nada: el mismo mensaje en todas las pestañas de la cartera. */
export function NoMatch({ search, what = 'Ningún valor de la cartera' }: { search: string; what?: string }) {
  const q = search.trim();
  return <p className="muted center">{q ? `${what} encaja con «${q}».` : `${what} encaja con estos filtros.`}</p>;
}
