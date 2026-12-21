# Ficha de Google Play y respuestas de Play Console

Todo en español (la app solo está en español). Paquete: `es.raclos.cartera.twa`.

## Ficha principal

**Nombre de la app** (27 de 30): `Portfolio Tracker · Cartera`

**Descripción breve** (73 de 80):

```
Precios de compra y venta, avisos y tu cartera de acciones, ETF y fondos.
```

**Descripción completa** (≈2.300 de 4.000):

```
Portfolio Tracker reúne en el móvil los valores que vigilas y la cartera que ya tienes: a qué precio quieres comprar, cuánto falta para llegar y cómo va cada posición.

LISTA DE VIGILANCIA CON PRECIOS DE COMPRA Y VENTA
• Busca acciones, ETF y fondos por nombre, ticker o ISIN.
• Ponle a cada valor hasta tres precios de compra y tres de venta y ve de un vistazo cuáles están en zona, cerca o lejos.
• Anota tus órdenes puestas en el bróker y el objetivo de los analistas.
• Los importes se convierten a tu divisa base.

AVISOS EN EL MÓVIL
• Te llega un aviso cuando un valor entra en zona de compra o de venta, se acerca a tu precio o toca tu orden.
• Resumen diario opcional, horas de silencio y sin avisos en fin de semana.
• El servidor vigila los precios aunque no tengas la app abierta.

GRÁFICOS CON ANÁLISIS TÉCNICO
• Velas o línea de 1 minuto a mensual, con tus niveles de compra sobre el gráfico.
• 16 indicadores: medias SMA, EMA, WMA, HMA y DEMA, Bollinger, Donchian, Ichimoku, SAR parabólico, RSI, MACD, estocástico, CCI, Williams %R, ROC y ATR.
• Herramientas de dibujo: tendencias, canales, Fibonacci, texto y regla para medir.

TU CARTERA, OPERACIÓN A OPERACIÓN
• Compras, ventas, dividendos, scrips, derechos, primas, splits y traspasos entre fondos.
• Posiciones abiertas y cerradas, rentabilidad, TIR y evolución histórica.
• Reparto por valor, sector y bróker.
• Exposición real: los fondos y ETF se desglosan empresa a empresa para ver cuánto pesa de verdad cada una.

RENTA
• Ganancias y pérdidas por ejercicio con FIFO, regla de los dos meses y compensación de saldos.
• Dividendos con sus retenciones y una estimación de la cuota del ahorro.

TUS DATOS, BAJO TU CONTROL
• Cuenta privada con correo y contraseña o con Google.
• Importa desde Excel o CSV y exporta cuando quieras. Copias de seguridad diarias.
• Tema claro y oscuro.
• Puedes borrar la cuenta y todos sus datos desde Ajustes.

Portfolio Tracker es una herramienta de seguimiento: no envía órdenes a ningún bróker, no mueve dinero y no ofrece asesoramiento de inversión. Las cotizaciones proceden de fuentes públicas y pueden llevar retraso.
```

**Gráficos**

| Recurso | Fichero |
| --- | --- |
| Icono (512 × 512, PNG) | `icono-512.png` |
| Gráfico destacado (1024 × 500) | `grafico-destacado-1024x500.png` |
| Capturas de teléfono (1080 × 1920) | `capturas/01-lista-light.png` … `06-renta-light.png`; también en oscuro (`*-dark.png`). Play admite hasta 8: sube las 6 claras y, si quieres, `01-lista-dark.png` y `02-grafico-dark.png`. |

Las capturas son de la app real en modo demo (datos ficticios, cotizaciones reales), a 360 × 640 px CSS con densidad 3. Se rehacen con `capture-phone.mjs` y el gráfico destacado con `feature-graphic.mjs` (ver `../README.md`).

**Categoría y contacto**

- Tipo: Aplicación. Categoría: **Finanzas**. Etiquetas sugeridas: Finanzas personales, Herramientas de inversión, Bolsa.
- Correo de contacto: `raclosdev@gmail.com` (el mismo que la política de privacidad). Web: `https://cartera.raclos.es`.
- Política de privacidad: `https://cartera.raclos.es/privacidad.html`

## Contenido de la aplicación (Política → Contenido de la aplicación)

**Acceso a la aplicación**: «Toda la funcionalidad o parte de ella está restringida». Instrucciones para la revisión:

```
La app pide iniciar sesión. Puede crear una cuenta en «Crear cuenta» con cualquier correo y una contraseña de 12 caracteres o más, o usar esta cuenta de prueba:
Correo: <CUENTA DE PRUEBA>
Contraseña: <CONTRASEÑA>
La cuenta empieza vacía: pulse «Añadir» para añadir un valor y ponerle un precio de compra. Para ver la app con datos, abra https://cartera.raclos.es/demo.
```

(Crea antes esa cuenta de prueba en la web y no la uses para nada más.)

**Anuncios**: No, la app no contiene anuncios.

**Clasificación de contenido** (cuestionario IARC): categoría «Todos los demás tipos de apps» (no es juego). Respuestas:

| Pregunta | Respuesta |
| --- | --- |
| Violencia, sangre, miedo | No |
| Contenido sexual o desnudos | No |
| Lenguaje soez | No |
| Drogas, alcohol, tabaco | No |
| Juegos de azar (reales o simulados) | No |
| ¿Los usuarios pueden interactuar o intercambiar contenido entre sí? | No (cada cuenta es privada) |
| ¿Comparte la ubicación del usuario con otros? | No |
| ¿Permite comprar bienes digitales? | No |
| ¿Es un navegador web o un buscador? | No |
| ¿Es principalmente una app de noticias o educativa? | No |

Resultado esperado: PEGI 3 / Para todos.

**Público objetivo**: 18 años o más. No está dirigida a niños; no apela a ellos.

**App de noticias**: No. **App de salud**: No. **App gubernamental**: No.

**Funciones financieras** (declaración): la app no ofrece banca, préstamos, pagos, transferencias, compraventa de valores ni de criptomonedas, ni asesoramiento. Si la lista ofrece una opción de gestión o seguimiento de finanzas personales sin mover dinero, marca esa; si no, «Mi app no ofrece ninguna función financiera». En la descripción ya consta que es una herramienta de seguimiento.

**Permisos**: solo notificaciones (`POST_NOTIFICATIONS`) e internet; no hay permisos sensibles que declarar.

## Seguridad de los datos

Respuestas generales:

| Pregunta | Respuesta |
| --- | --- |
| ¿Recoge o comparte alguno de los tipos de datos de usuario obligatorios? | Sí |
| ¿Están cifrados en tránsito todos los datos? | Sí (HTTPS) |
| ¿Qué formas de acceder a la app ofrece? | Nombre de usuario y contraseña; inicio de sesión con Google (OAuth) |
| ¿Ofrece a los usuarios una forma de pedir que se eliminen sus datos? | Sí |
| URL para eliminar la cuenta | `https://cartera.raclos.es/privacidad.html#borrar-cuenta` |
| ¿Se pueden eliminar algunos datos sin borrar la cuenta? | Sí (registros, listas y avisos se borran desde la app) |

Ningún dato se **comparte** con terceros: los proveedores que alojan o entregan el servicio (Render, Neon, Firebase Cloud Messaging, Sentry) actúan en nombre de la app, y a las fuentes de cotizaciones solo se les mandan símbolos e ISIN, que no son datos del usuario.

Datos **recogidos** (todos «no compartidos», tratados de forma efímera: No):

| Tipo de dato | Obligatorio | Fines |
| --- | --- | --- |
| Información personal → Dirección de correo electrónico | Obligatorio | Funciones de la app, Gestión de la cuenta |
| Información personal → ID de usuario (identificador de la cuenta y de Google) | Obligatorio | Funciones de la app, Gestión de la cuenta |
| Información financiera → Otra información financiera (operaciones, posiciones y niveles que introduce el usuario) | Opcional | Funciones de la app |
| Mensajes / contenido → Otro contenido generado por el usuario (notas de los valores) | Opcional | Funciones de la app |
| Información y rendimiento de la app → Registros de fallos | Obligatorio | Analíticas (corregir fallos) |
| Información y rendimiento de la app → Otros datos de rendimiento (versión de la app de Android con la que entra la cuenta) | Obligatorio | Funciones de la app (aviso de versión nueva) |
| IDs de dispositivos u otros IDs → ID del dispositivo u otros (token de Firebase Cloud Messaging) | Opcional (solo si activa los avisos) | Funciones de la app (avisos de precio) |

No se recoge: ubicación, contactos, fotos, archivos, audio, calendario, historial web, identificadores de publicidad ni datos de salud.

## Prueba cerrada

- Pista: Prueba cerrada → crea una (p. ej. «Testers»), añade como testers el mismo Google Group que la de porrApp y sube `app-release-bundle.aab`.
- Las cuentas personales necesitan **12 testers activos durante 14 días seguidos** antes de poder pedir el acceso a producción.

## Cuestionario de acceso a producción (borrador)

**¿Cómo reclutaste a los testers?**
Con un Google Group de amigos, familiares y compañeros que ya probaban mis otras apps (el mismo grupo que la prueba de porrApp). Todos invierten en bolsa o fondos y usaban la versión web.

**¿Cómo de fácil fue conseguirlos?** Fácil: es el mismo grupo de otras pruebas y la mayoría ya conocía la web.

**¿Qué funciones probaron?** Alta con correo y con Google, lista de vigilancia con niveles de compra, avisos en el móvil al llegar a un nivel, gráficos con indicadores, registro de operaciones e importación desde Excel, cartera, exposición por empresa y la calculadora de la renta.

**Resumen de los comentarios recibidos y cambios** (rellena con lo que llegue durante la prueba; ejemplos de lo que ya está hecho):
- Acceso con el selector de cuentas de Google de Android en vez de la ventana del navegador.
- Avisos nativos de la app con su icono y el permiso de Android, y botón a los ajustes si están desactivados.
- Aviso dentro de la app cuando hay una versión nueva en Google Play.

**¿A quién va dirigida?** Adultos que invierten por su cuenta en acciones, ETF o fondos en España y quieren llevar sus niveles de compra, sus avisos y su cartera en un solo sitio.

**¿Qué valor aporta?** Junta en una app la lista de vigilancia con precios de compra, avisos al momento, la cartera con su rentabilidad real (fondos desglosados empresa a empresa) y el cálculo de la renta con las reglas españolas, sin conectar el bróker ni mover dinero.

**Instalaciones esperadas el primer año:** menos de 1.000.

**¿Está lista para producción?** Sí: la app abre la misma web que ya se usa a diario y la prueba cerrada no ha dejado fallos abiertos (revísalo antes de enviarlo).
