/** Lo buscado o filtrado no da nada: el mismo mensaje en todas las pestañas de la cartera. */
export function NoMatch({ search }: { search: string }) {
  const q = search.trim();
  return <p className="muted center">{q ? `Ningún valor de la cartera encaja con «${q}».` : 'Ningún valor de la cartera encaja con estos filtros.'}</p>;
}
