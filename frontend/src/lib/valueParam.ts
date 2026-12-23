/** `?valor=IBE.MC`: el valor que abre un aviso al tocarlo (lo pone el servidor, `AlertService.urlOf`). */
const PARAM = 'valor';
/** Símbolos de verdad: «BRK-B», «^IBEX», «EURUSD=X», «VUSA.L». Cualquier otra cosa se ignora. */
const SYMBOL = /^[\w.^=:&-]{1,32}$/;

export function valueParam(search: string): string | null {
  const raw = new URLSearchParams(search).get(PARAM);
  return raw && SYMBOL.test(raw) ? raw : null;
}

/** Lo que hay que conservar de la dirección al pasar por la pantalla de entrar o al ir a la última pantalla vista. */
export function keptSearch(search: string): string {
  const all = new URLSearchParams(search);
  const kept = new URLSearchParams();
  for (const name of ['atajo', PARAM]) if (all.has(name)) kept.set(name, all.get(name)!);
  return kept.size ? `?${kept}` : '';
}
