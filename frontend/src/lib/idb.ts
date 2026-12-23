export const done = <T>(request: IDBRequest<T>) => new Promise<T>((resolve, reject) => {
  request.onsuccess = () => resolve(request.result);
  request.onerror = () => reject(request.error);
});

/** Un almacén de IndexedDB en su propia base: la abre, hace lo pedido y la cierra (así borrarla al salir no espera a nadie). */
export async function withStore<T>(name: string, keyPath: string, mode: IDBTransactionMode, run: (store: IDBObjectStore) => Promise<T>): Promise<T> {
  const open = indexedDB.open(name, 1);
  open.onupgradeneeded = () => open.result.createObjectStore(name, { keyPath });
  const db = await done(open);
  try {
    return await run(db.transaction(name, mode).objectStore(name));
  } finally {
    db.close();
  }
}
