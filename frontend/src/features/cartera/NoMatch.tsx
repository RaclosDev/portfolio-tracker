/** Lo buscado o filtrado no da nada: el mismo mensaje en todas las pestañas de la cartera. */
export function NoMatch({ search, what = 'Ningún valor de la cartera', onClear }: { search: string; what?: string; onClear?: () => void }) {
  const q = search.trim();
  return (
    <div className="empty">
      <p>{q ? `${what} encaja con «${q}».` : `${what} encaja con estos filtros.`}</p>
      {onClear && <button type="button" className="btn" onClick={onClear}>Ver todos</button>}
    </div>
  );
}
