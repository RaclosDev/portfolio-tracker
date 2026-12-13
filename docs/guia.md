# Guía de instalación y uso

Web para vigilar acciones y ETF en los que quieres entrar y para llevar la cartera: hasta 3 precios de compra y la distancia a cada uno, objetivo de tu bróker y consenso de analistas, tamaño de la compra con conversión de divisa, órdenes puestas en el banco y la cartera real a partir del registro de operaciones (FIFO), con lo cobrado y el informe para la Renta.

Está en **https://cartera.raclos.es**, protegida con contraseña. Funciona en el PC, el móvil y la tablet. El servidor vigila los precios todo el día y avisa con **notificaciones** (zona de compra, cerca de un nivel, órdenes y un resumen diario). Las cotizaciones vienen de Yahoo Finance.

## Uso

La primera vez se abre una **guía** que explica cada parte (botón **Guía** para repetirla).

- **Listas** en pestañas para vigilar lo que quieres comprar.
- **Cartera**: se calcula del **registro de operaciones** (compras, ventas, dividendos, scrip, derechos, splits…), por lotes FIFO de cada valor y con el bróker de cada operación. Pestañas *Resumen* (reparto por valor, sector y bróker; resultado por año), *En cartera*, *Exposición* (lo que tienes de cada empresa sumando las acciones directas y las que llevan dentro tus fondos y ETF), *Cerradas*, *Registro* (filtros y cambio de bróker de varias a la vez) y *Renta* (ganancias y pérdidas por año con la regla de los dos meses, compensación y pérdidas pendientes; se descarga en Excel o PDF). Pulsando un valor se abre su ficha con gráfico, lotes y operaciones; si es un fondo o ETF, también sus 10 mayores posiciones con el peso de cada una y la parte que te toca.
- **Importar operaciones** (en la Cartera): adjunta un Excel `.xlsx`, CSV o TSV de tu bróker. El asistente reconoce los títulos, permite elegir hoja y fila de cabecera, y pide aclarar columnas y tipos desconocidos. La vista previa muestra las operaciones, posibles duplicados y errores antes de añadirlas. Conserva toda la cartera anterior y guarda una copia; puedes recordar la correspondencia de columnas en este navegador.
- **Mapa de precios**: rango de 52 semanas, precio actual, tus niveles de compra, el objetivo del bróker y el consenso.
- **Compra 1/2/3**: precio y distancia (%); se editan pulsando en la celda.
- **Acciones / Importe / Ahorro**: en euros aunque el valor cotice en otra divisa. Las acciones se redondean siempre hacia arriba.
- **Ajustes**: umbrales, colores y columnas, notificaciones, listas, copias de seguridad y Excel.

**En el móvil o la tablet:** abre la web y añádela a la pantalla de inicio (Chrome: menú ⋮ → Añadir a pantalla de inicio; iPhone/iPad: Compartir → Añadir a pantalla de inicio). Después, **Ajustes → Notificaciones → Activar en este dispositivo**. Hay que activarlas en cada dispositivo donde se quieran recibir.

Símbolos: los de Yahoo Finance (el buscador acepta nombre, ticker o ISIN). Sufijos: `.MC` Madrid, `.PA` París, `.AS` Ámsterdam, `.DE` Xetra, `.MI` Milán, `.L` Londres, sin sufijo para EE. UU.

**Fondos de inversión:** se pueden registrar participaciones con decimales. Para actualizar el precio, selecciona en Yahoo la misma clase y divisa del fondo; conserva su símbolo completo, por ejemplo `0P0001OJNQ.F`, sin añadir `.MC`. En la ficha del valor y al añadir una operación puedes buscar por nombre y comprobar el símbolo. Si solo tienes un ISIN o Yahoo no ofrece esa clase, deja la cotización vacía: las operaciones se conservan, pero el valor queda sin precio actualizado y no suma en la valoración. Los precios de los fondos dependen de las actualizaciones que publique Yahoo.

Al importar un fondo nuevo, si la columna de ticker ya contiene su código Yahoo completo (`0P…`), se propone ese mismo código como cotización. Las fichas existentes mantienen su vinculación. Al actualizar la aplicación se reparan los fondos importados que conservaron el `.MC` añadido por error o que quedaron sin vincular y no se editaron después del alta; las operaciones y los importes se mantienen.

### Importar operaciones de un bróker

Exporta el **historial de operaciones ejecutadas**, con una fila por movimiento. Un resumen de posiciones actuales no contiene el historial necesario para reconstruir los lotes. Se admiten hasta 10 MB por archivo, 20.000 operaciones y 500 valores por importación. Los Excel antiguos `.xls` deben guardarse como `.xlsx`.

Revisa las columnas reconocidas y sus ejemplos. Si el archivo tiene varias fechas o importes, elige los que correspondan a la operación. Puedes indicar un tipo común si todas las filas son compras, o asignar los tipos desconocidos una sola vez para todo el archivo. También puedes excluir tipos o filas. Las fechas y números ambiguos requieren elegir su formato.

Indica si el importe está en euros o en la divisa del valor y si incluye comisiones. Precio y comisiones se interpretan en la divisa del valor; las retenciones, en euros. Para otras divisas hace falta el cambio histórico expresado en unidades de esa divisa por euro. Los cobros netos se convierten a bruto sumando las retenciones y comisiones que hayas indicado. Revisa estos ajustes según el contenido de tu exportación.

En la vista previa puedes vincular un valor con uno existente, revisar su divisa o buscar su cotización. El ISIN también puede servir de identificador; sin símbolo de cotización se conservan las operaciones, pero no habrá precio actual. Se señalan coincidencias de fecha, valor, tipo, cantidades, importes y bróker tanto en el archivo como en la cartera: se omiten por defecto y puedes incluirlas si son operaciones distintas. No se detectarán necesariamente duplicados expresados de otra forma.

Confirma la revisión para añadirlas. Si una venta supera las acciones disponibles u otra operación deja el registro inconsistente, se cancela toda la importación. Las operaciones previamente importadas, incluidas las del antiguo Excel, se conservan.

Los traspasos entre fondos se registran con dos movimientos: **Traspaso de salida** y **Traspaso de entrada**, cada uno con su fecha, fondo y participaciones. Ambos deben compartir el importe en euros y una **Referencia del traspaso** única para esa pareja. Al introducirlos a mano, registra primero la salida. El coste y las fechas de adquisición de los lotes pasan al destino por FIFO; el traspaso no cuenta como nueva aportación ni como venta realizada. Hasta registrar la entrada, el importe aparece en tránsito y sigue incluido en el valor de la cartera. Usa estos tipos para traspasos de fondos con diferimiento, no para reembolsos con posterior reinversión.

### Evolución de la cartera

En **Cartera → Resumen**, las cifras principales son la ganancia total desde el inicio, el valor de las acciones, la TIR anual y la variación de cotización de las posiciones actuales. El desglose muestra latente, ganancias realizadas en ventas y cobros. En escritorio, los resultados anuales quedan justo debajo de estas cifras, independientes de la altura del gráfico de la derecha. Solo se muestra un gráfico cada vez: **Resultado**, **Valor**, **Divisas**, **Valores**, **Sectores** o **Brókeres**.

El histórico permite elegir 1, 3 o 6 meses; este año; 1, 2 o 5 años; todo el registro, o fechas concretas. Puedes consultar cada día con el puntero, el selector de fecha o la barra inferior, también con las flechas del teclado. Se reconstruyen las posiciones de cada fecha a partir de las operaciones, incluidas las que ya están cerradas, y se valoran con cierres diarios de Yahoo Finance.

**Resultado**, la vista inicial, mide la ganancia o pérdida económica en euros desde el primer día seleccionado hasta la fecha consultada: **valor final − valor inicial − compras + ventas + cobros**. La base es el cierre anterior al primer día seleccionado, de modo que las operaciones de ese primer día también cuentan. Compras y ventas usan los importes netos registrados; los cobros descuentan comisiones y retención en origen, antes del IRPF español, igual que el resumen. Las reinversiones no duplican el resultado. Por ejemplo, partir de 100.000 € en acciones, vender por 70.000 € y terminar con acciones valoradas en 40.000 € supone un resultado de 10.000 €, aunque el capital que sigue invertido haya bajado. El desglose bajo el gráfico permite comprobarlo. La vista **Valor** conserva el histórico de capital en acciones, sin presentarlo como un porcentaje de rentabilidad.

**Ventas y cobros por año** suma ganancias de ventas (importe cobrado menos coste FIFO), dividendos y otros cobros. No incluye cambios del latente. La ganancia total desde el inicio sí incluye el latente actual. La TIR es anualizada y pondera las fechas de los flujos; no es el porcentaje de variación del capital. «Cotización de hoy» mide únicamente el cambio de precio de las posiciones actuales al cambio actual, no el resultado diario de toda la cuenta. Si falta una cotización actual, los totales que dependen de ella se muestran sin importe para evitar una suma parcial.

La aplicación registra operaciones en valores, no un libro de saldo en efectivo, depósitos o retiradas. Por eso no presenta un patrimonio total de la cuenta ni una rentabilidad TWR de la cuenta. Esta separación entre valoración y rendimiento, con los flujos identificados, sigue el criterio de los informes de [cambio en NAV de PortfolioAnalyst](https://www.ibkrguides.com/orgportal/performanceandstatements/pa-change-in-nav.htm), adaptado a los datos disponibles aquí.

**Divisas** compara el valor de las acciones de cada fecha en euros con el que tendrían manteniendo fijo el cambio del inicio del periodo, también para compras posteriores. La diferencia es el efecto divisa sobre esas posiciones: no incluye el efecto divisa de ventas o cobros ya realizados. Cambiar la fecha inicial cambia esa referencia. Se normalizan las cotizaciones en peniques y los precios históricos ajustados por splits para evitar contar el desdoblamiento dos veces.

Se usa el último cierre conocido hasta cada fecha, con un máximo de siete días naturales para cubrir fines de semana y festivos; nunca un precio posterior. Si faltan precios o cambios, el gráfico deja un hueco y señala los símbolos afectados en lugar de sumar una cartera incompleta. Si falta la valoración inicial, tampoco se calcula el resultado del periodo. El histórico se guarda en caché durante una hora; si Yahoo falla, se advierte al mostrar datos guardados. El último punto puede diferir del valor actual, que usa cotizaciones intradía.

## Puesta en marcha (una vez)

Todo en planes gratuitos: **Neon** (base de datos), **Render** (servidor), **UptimeRobot** (lo mantiene despierto) y el DNS de `raclos.es`.

1. **Neon** → crea un proyecto en la región *AWS Europe Central 1 (Frankfurt)* y copia la cadena de conexión (*Connection string*, con `?sslmode=require`).
2. **Claves de las notificaciones**: `npx web-push generate-vapid-keys` y guarda las dos claves.
3. **Render** → *New → Blueprint* con este repositorio (`render.yaml`). Rellena:
   - `DATABASE_URL`: la cadena de conexión de Neon tal cual (`postgresql://usuario:clave@<host>.neon.tech/<base>?sslmode=require`). Si prefieres una URL `jdbc:postgresql://…` sin credenciales, añade `PGUSER` y `PGPASSWORD`. Usa la del **pooler** (host acabado en `-pooler`): la aplicación se conecta por él y las migraciones van solas por la conexión directa, que es el mismo host sin `-pooler`.
   - `APP_PASSWORD`: la contraseña inicial de la cuenta propietaria (conserva la contraseña anterior al habilitar el registro).
   - `APP_OWNER_EMAIL`: el correo de la cuenta propietaria. Los datos existentes se conservan en la misma base de datos.
   - `VAPID_PUBLIC_KEY` y `VAPID_PRIVATE_KEY`: las del paso 2.
4. **Despliegue automático**: en Render, *Settings → Deploy Hook*, copia la URL y guárdala en GitHub como secreto del repositorio `RENDER_DEPLOY_HOOK` (*Settings → Secrets and variables → Actions*). Desde entonces, cada push a `main` se despliega solo si pasan los tests.
5. **Dominio**: en el DNS de `raclos.es` crea un `CNAME` `cartera` → `<servicio>.onrender.com` (el que muestra Render en *Settings → Custom Domains*). Render pone el certificado HTTPS solo.
6. **UptimeRobot** → monitor HTTP(s) a `https://cartera.raclos.es/api/health` cada 5 minutos. Así no se duerme y los avisos funcionan siempre. Ponle un **contacto de alerta** (tu correo o la app de UptimeRobot): sin él marca la caída pero no avisa a nadie.
   Dentro del servidor, el vigilante de cuelgues (`HangWatchdog`) se comprueba a sí mismo cada 30 s; si lleva ~3 min sin contestar, deja el volcado de hilos en el registro y en Sentry (que avisa por correo) y termina el proceso para que Render lo arranque de nuevo. El aviso tiene 20 s: si el registro o Sentry también están atascados, el proceso se termina igual, y un segundo hilo de último recurso lo termina a los ~5 min aunque el propio vigilante se haya quedado colgado. Se apaga con `APP_WATCHDOG=false`.
7. **Datos**: entra en la web, *Ajustes → Copias y Excel → Importar JSON…* con una copia exportada antes (o importa el Excel con *Importar desde Excel o CSV…*).

En producción se necesitan `APP_OWNER_EMAIL`, `APP_PASSWORD` y `JWT_SECRET` (Render lo genera). Al primer arranque, la migración V2 copia los datos de la versión anterior (un esquema por cuenta) a las tablas nuevas y deja los esquemas antiguos como copia; en una base de datos vacía no hace nada. Las contraseñas anteriores (scrypt) siguen valiendo; posteriores cambios de `APP_PASSWORD` no las sustituyen. La sesión es un JWT de 15 minutos con un token de refresco rotatorio en cookie, guardado en la base de datos y revocado al cerrar sesión.

Para habilitar Google, crea un cliente OAuth de tipo **Aplicación web** en Google Auth Platform. Añade `https://cartera.raclos.es` como origen de JavaScript autorizado y configura `GOOGLE_CLIENT_ID` en Render (el inicio de sesión usa Google Identity Services: no hace falta secreto). La app pide los permisos `openid email`. Configura la audiencia externa y el estado de publicación en producción para admitir a cualquier usuario.

### Cuentas

- **Iniciar sesión** y **Crear cuenta** abren la misma puerta: con un correo que ya tiene cuenta se entra y, si no, **Continuar** la crea con esa contraseña (al menos 12 caracteres). **Continuar con Google** también crea la cuenta si todavía no existe.
- **Llaves de acceso:** en **Ajustes → Cuenta → Llaves de acceso** se añade una en el dispositivo (Face ID, Touch ID, huella o Windows Hello). Después, el acceso la ofrece la primera; en el iPhone se abre en el mismo toque de «Iniciar sesión». Quedan ligadas al dominio de `PUBLIC_URL` (se puede cambiar con `WEBAUTHN_RP_ID` y `WEBAUTHN_ORIGINS`).
- Cada cuenta nueva empieza con una lista vacía y sin operaciones. Las listas, la cartera, los ajustes, los avisos y las copias son independientes.
- Si ya te registraste con contraseña, entra primero y usa **Ajustes → General → Vincular Google**, con el mismo correo. No se unen cuentas automáticamente por compartir un correo. Se mantiene el acceso de Google que ya tenía el propietario.
- **Cerrar sesión**, en Ajustes, revoca la sesión de ese dispositivo. Las pestañas abiertas se recargan al cambiar de cuenta.
- Todavía no se envían correos de verificación ni de recuperación de contraseña. Vincular Google permite entrar también por esa vía.

Las copias JSON contienen los datos de la cuenta que las exporta, sin credenciales ni otras cuentas. Para recuperar toda la instalación hay que respaldar la base de datos completa, incluidos `public`, `watchlist_auth` y los esquemas `account_*`.

## Copias de seguridad

- Cada día se guarda una copia completa en la propia base de datos (las 40 últimas) y otra antes de cada importación. Se descargan o restauran en *Ajustes → Copias y Excel*.
- *Exportar JSON* descarga todo (listas, cartera y ajustes); *Exportar a Excel* genera un .xlsx con una hoja por lista y otras con la cartera, las posiciones cerradas y el registro de operaciones.

## Desarrollo

```bash
docker compose up -d                     # PostgreSQL en localhost:5434 (contenedor cartera-db)
cd backend && ./mvnw spring-boot:run     # API en :8080; Flyway crea o actualiza las tablas al arrancar
cd frontend && npm run dev               # Vite en :5173 con recarga al instante; /api va a :8080 (API_URL para otro)
cd backend && ./mvnw verify              # tests con PostgreSQL en Testcontainers y mínimo de cobertura
docker compose --profile app up --build  # la imagen de producción contra la base de datos local
```

Sin `APP_PASSWORD` la cuenta propietaria no tiene contraseña; sin claves VAPID no hay notificaciones. Los avisos programados solo se envían con `ALERTS_SCHEDULER=true` (en local, déjalo sin poner: la base de datos puede tener suscripciones reales).

Variables de entorno: `DATABASE_URL` (la de Neon o JDBC), `PGUSER` y `PGPASSWORD` (solo con URL JDBC), `JWT_SECRET`, `APP_OWNER_EMAIL`, `APP_PASSWORD`, `REGISTRATION_ENABLED` (true), `GOOGLE_CLIENT_ID`, `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY`, `VAPID_SUBJECT`, `RESEND_API_KEY` y `MAIL_FROM` (correo de recuperar la contraseña; sin clave no se envía), `ALERTS_SCHEDULER` (false), `PUBLIC_URL`, `WEBAUTHN_RP_ID` y `WEBAUTHN_ORIGINS` (por defecto, los de `PUBLIC_URL`), `CORS_ALLOWED_ORIGINS`, `PORT` (8080), `DB_POOL_SIZE` (5), `QUOTE_TTL_SECONDS`, `TARGETS_TTL_HOURS`.

Estructura: `backend` (API Spring Boot, avisos y notificaciones), `frontend` (interfaz React, PWA). El `Dockerfile` de la raíz compila las dos y sirve la web desde la API. Arquitectura y decisiones: [Arquitectura](arquitectura.md).

> Los datos de Yahoo Finance pueden llevar retraso y no son asesoramiento de inversión.
