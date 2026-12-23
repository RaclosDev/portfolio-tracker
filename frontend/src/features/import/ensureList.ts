/**
 * Crea la lista nueva una sola vez por nombre. Si la importación falla después de crearla, reintentar
 * no debe crear otra lista (ni «Lista», ni «Lista (2)»): se reutiliza la que ya existe.
 */
export function listCreator(create: (name: string) => Promise<{ id: number }>, remove?: (id: number) => Promise<unknown>) {
  let made: { name: string; id: number } | null = null;
  const ensure = async (name: string): Promise<number> => {
    if (made?.name !== name) made = { name, id: (await create(name)).id };
    return made.id;
  };
  /** El servidor ha rechazado la importación: la lista recién creada, que se queda vacía, se quita. */
  const undo = async () => {
    const list = made;
    if (!list || !remove) return;
    await remove(list.id);
    made = null;
  };
  return Object.assign(ensure, { undo });
}
