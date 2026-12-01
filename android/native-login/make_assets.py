"""
Dibuja desde la marca de la app (la línea que sube de frontend/public/favicon.svg) las imágenes nativas
de la app de Android y el icono pequeño de las notificaciones de la web:

- res/drawable[-night]-*/splash.png: la marca sin fondo para la pantalla de arranque, en tinta sobre el
  fondo claro y en crema sobre el oscuro.
- res/mipmap-*/ic_launcher_monochrome.png: la capa monocroma del icono (iconos temáticos de Android 13).
- res/mipmap-*/ic_maskable.png: el icono adaptativo a sangre, con la marca dentro de la zona segura (el
  de la web tiene las esquinas transparentes y la marca casi hasta el borde).
- res/drawable-*/ic_notification_icon.png: el icono pequeño de las notificaciones, en silueta.
- frontend/public/notification-badge.png: el mismo icono pequeño para los avisos web (Chrome en Android).
- store/icono-512.png: el icono de la ficha de Google Play (cuadrado entero, Play redondea las esquinas).

Se ejecuta a mano cuando cambie la marca; apply.mjs copia res/ al proyecto de Bubblewrap.

    python android/native-login/make_assets.py
"""
from pathlib import Path

from PIL import Image, ImageDraw

HERE = Path(__file__).resolve().parent
ROOT = HERE.parent.parent
OUT = HERE / 'res'

INK = (15, 23, 42)          # #0f172a, fondo del icono
CREAM = (243, 236, 220)     # #f3ecdc, la línea del icono
WHITE = (255, 255, 255)

# La marca de favicon.svg en su cuadro de 32: «M6 21l6-6 5 4 9-9», trazo 3 con puntas redondas.
POINTS = [(6, 21), (12, 15), (17, 19), (26, 10)]
STROKE = 3
# Caja de la línea con su grosor: x 4.5–27.5 (23), y 8.5–22.5 (14).
BOX = (4.5, 8.5, 27.5, 22.5)

SPLASH = {'mdpi': 300, 'hdpi': 450, 'xhdpi': 600, 'xxhdpi': 900, 'xxxhdpi': 1200}
# La capa monocroma va en un lienzo de 108 dp y debe caber en el círculo central de 66 dp.
MONO = {'mdpi': 108, 'hdpi': 162, 'xhdpi': 216, 'xxhdpi': 324, 'xxxhdpi': 432}
# Fondo del icono adaptativo (Bubblewrap lo pinta con 8,5 dp de margen en el lienzo de 108 dp).
MASKABLE = {'mdpi': 82, 'hdpi': 123, 'xhdpi': 164, 'xxhdpi': 246, 'xxxhdpi': 328}
# Icono pequeño de notificación: 24 dp.
SMALL = {'mdpi': 24, 'hdpi': 36, 'xhdpi': 48, 'xxhdpi': 72, 'xxxhdpi': 96}
SUPERSAMPLE = 8


def mark(canvas: int, width_share: float, color, background=None) -> Image.Image:
    """La marca centrada en un lienzo cuadrado, con `width_share` del ancho."""
    big = canvas * SUPERSAMPLE
    img = Image.new('RGBA', (big, big), (background or color) + ((255,) if background else (0,)))
    draw = ImageDraw.Draw(img)
    box_w, box_h = BOX[2] - BOX[0], BOX[3] - BOX[1]
    scale = big * width_share / box_w
    ox = (big - box_w * scale) / 2 - BOX[0] * scale
    oy = (big - box_h * scale) / 2 - BOX[1] * scale
    pts = [(ox + x * scale, oy + y * scale) for x, y in POINTS]
    width = STROKE * scale
    fill = color + (255,)
    draw.line(pts, fill=fill, width=round(width), joint='curve')
    r = width / 2
    for x, y in (pts[0], pts[-1]):
        draw.ellipse((x - r, y - r, x + r, y + r), fill=fill)
    return img.resize((canvas, canvas), Image.LANCZOS)


def save(img: Image.Image, path: Path) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    img.save(path, optimize=True)


def main() -> None:
    for density, size in SPLASH.items():
        save(mark(size, 0.62, INK), OUT / f'drawable-{density}' / 'splash.png')
        save(mark(size, 0.62, CREAM), OUT / f'drawable-night-{density}' / 'splash.png')
    for density, size in MONO.items():
        save(mark(size, 0.42, WHITE), OUT / f'mipmap-{density}' / 'ic_launcher_monochrome.png')
    for density, size in MASKABLE.items():
        save(mark(size, 0.5, CREAM, INK).convert('RGB'), OUT / f'mipmap-{density}' / 'ic_maskable.png')
    for density, size in SMALL.items():
        save(mark(size, 0.8, WHITE), OUT / f'drawable-{density}' / 'ic_notification_icon.png')
    save(mark(96, 0.8, WHITE), ROOT / 'frontend' / 'public' / 'notification-badge.png')
    # El icono de la web con sus esquinas transparentes rellenas: Play aplica su propia máscara.
    icon = Image.open(ROOT / 'frontend' / 'public' / 'icon-512.png').convert('RGBA')
    store = Image.new('RGBA', icon.size, INK + (255,))
    store.alpha_composite(icon)
    save(store.convert('RGB'), HERE.parent / 'store' / 'icono-512.png')
    print('Listo:', OUT)


if __name__ == '__main__':
    main()
