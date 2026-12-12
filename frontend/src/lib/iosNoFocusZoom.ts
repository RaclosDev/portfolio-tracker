/**
 * En el iPhone, Safari amplía la página al tocar un campo con letra de menos de 16 px, y la app se
 * queda ampliada. Como en una app nativa, al tocar un campo solo tiene que salir el teclado: en iOS
 * se fija la escala (maximum-scale=1). Safari sigue dejando ampliar con dos dedos aunque esté
 * fijada, así que no se pierde el zoom de accesibilidad. Fuera de iOS no se toca: en Android
 * bloquearía el pellizco, y Chrome no amplía al escribir.
 */
type Device = Pick<Navigator, "userAgent" | "platform" | "maxTouchPoints">;
type Page = Pick<Document, "querySelector">;

/** iPhone, iPod o iPad (el iPad se presenta como un Mac, pero con pantalla táctil). */
export function isIOS(device: Device): boolean {
  return (
    /iP(hone|ad|od)/.test(device.userAgent) ||
    (device.platform === "MacIntel" && device.maxTouchPoints > 1)
  );
}

export function preventIOSFocusZoom(
  page: Page = document,
  device: Device = navigator,
): void {
  if (!isIOS(device)) return;
  const meta = page.querySelector<HTMLMetaElement>('meta[name="viewport"]');
  if (!meta || /maximum-scale/.test(meta.content)) return;
  meta.content = `${meta.content}, maximum-scale=1`;
}
