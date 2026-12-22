# Guía de instalación y uso

Web para vigilar acciones y ETF en los que quieres entrar y para llevar la cartera: hasta 3 precios de compra y la distancia a cada uno, objetivo de tu bróker y consenso de analistas, tamaño de la compra con conversión de divisa, órdenes puestas en el banco y la cartera real a partir del registro de operaciones (FIFO), con lo cobrado y el informe para la Renta.

Está en **https://cartera.raclos.es**, protegida con contraseña. Funciona en el PC, el móvil y la tablet. El servidor vigila los precios todo el día y avisa con **notificaciones** (zona de compra o de venta, cerca de un precio tuyo, órdenes y un resumen diario). Las cotizaciones vienen de Financial Hub y Yahoo Finance, con otras fuentes de reserva para fondos y bolsas alemanas (ver el [README](../README.md#fuentes-de-cotización)).

## Uso

La primera vez se abre una **guía** que explica cada parte (para repetirla: **Ajustes → General → Ver la guía**).

- **Listas**, en el menú de arriba, para vigilar lo que quieres comprar o vender.
- **Cartera**: se calcula del **registro de operaciones** (compras, ventas, dividendos, scrip, derechos, splits…), por lotes FIFO de cada valor y con el bróker de cada operación. Pestañas *Resumen* (reparto por valor, sector y bróker; resultado por año), *En cartera*, *Exposición* (lo que tienes de cada empresa sumando las acciones directas y las que llevan dentro tus fondos y ETF), *Cerradas*, *Registro* (filtros y cambio de bróker de varias a la vez) y *Renta* (ganancias y pérdidas por año con la regla de los dos meses, compensación y pérdidas pendientes; se descarga en Excel o PDF). Pulsando un valor se abre su ficha con gráfico, lotes y operaciones; si es un fondo o ETF, también su composición (las mayores posiciones y, con «Ver las N posiciones», todas) con el peso de cada una y la parte que te toca.
- **Importar operaciones** (en la Cartera): adjunta un Excel `.xlsx`, CSV o TSV de tu bróker. El asistente reconoce los títulos, permite elegir hoja y fila de cabecera, y pide aclarar columnas y tipos desconocidos. La vista previa muestra las operaciones, posibles duplicados y errores antes de añadirlas. Conserva toda la cartera anterior y guarda una copia; puedes recordar la correspondencia de columnas en este navegador.
- **Compra 1/2/3** y **Venta 1/2/3**: precio y distancia (%); se editan pulsando en la celda. Los de venta se ponen también desde la ficha de lo que tienes en Cartera.
- **Orden de compra y de venta**: precio y caducidad de lo que tienes puesto en el banco; al tocarse, se propone apuntar la operación.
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
   - Opcionales: `RESEND_API_KEY` (correo de recuperar la contraseña), `FCM_SERVICE_ACCOUNT` (avisos de la app de Android) y `HEALTH_DETAIL_KEY` (detalle de `/api/health` con curl). Todas las variables están en [Variables de entorno](#variables-de-entorno).
4. **Despliegue automático**: no hay que configurar nada. `render.yaml` lleva `autoDeployTrigger: checksPass`: Render despliega cada commit de `main` cuando han pasado todas sus comprobaciones de GitHub (la CI en rojo no llega a producción). El flujo [Comprobar despliegue](../.github/workflows/comprobar-despliegue.yml) mira, tras la CI de `main`, cada 6 horas o a mano, que `/api/health` sirva el último commit de `main` que pasó la CI hace más de 30 minutos, y falla si producción va por detrás. Desplegar y volver atrás: [operación](operacion.md#desplegar-y-volver-atrás).
5. **Dominio**: en el DNS de `raclos.es` crea un `CNAME` `cartera` → `<servicio>.onrender.com` (el que muestra Render en *Settings → Custom Domains*). Render pone el certificado HTTPS solo.
6. **UptimeRobot** → monitor HTTP(s) a `https://cartera.raclos.es/api/health` cada 5 minutos. Así no se duerme y los avisos funcionan siempre. Ponle un **contacto de alerta** (tu correo o la app de UptimeRobot): sin él marca la caída pero no avisa a nadie. La ruta responde 503 con `"problem":"avisos-atascados"` si la vuelta de avisos lleva más de `ALERTS_STALLED_MINUTES` sin terminar, así que el monitor avisa también de eso.
   Dentro del servidor, el vigilante de cuelgues (`HangWatchdog`) se comprueba a sí mismo cada 30 s contra `/actuator/health/liveness`; si lleva ~3 min sin contestar (4 fallos seguidos), deja el volcado de hilos en el registro y en Sentry (que avisa por correo) y termina el proceso para que Render lo arranque de nuevo. El aviso tiene 20 s: si el registro o Sentry también están atascados, el proceso se termina igual, y un segundo hilo de último recurso lo termina a los ~5 min aunque el propio vigilante se haya quedado colgado. Se apaga con `APP_WATCHDOG=false`. Qué hacer si producción cae: [operación](operacion.md#si-producción-cae).
7. **Datos**: entra en la web, *Ajustes → Copias y Excel → Importar JSON…* con una copia exportada antes (o importa el Excel con *Importar desde Excel o CSV…*).

En producción se necesitan `APP_OWNER_EMAIL`, `APP_PASSWORD` y `JWT_SECRET` (Render lo genera). Al primer arranque, Flyway aplica las migraciones (V1-V16) en el esquema `cartera`; la V2 copió en su día los datos de la versión anterior (un esquema por cuenta) y dejó esos esquemas aparte, sin uso; en una base de datos vacía no hace nada. Las contraseñas anteriores (scrypt) siguen valiendo; posteriores cambios de `APP_PASSWORD` no las sustituyen. La sesión es un JWT de 15 minutos con un token de refresco rotatorio en cookie, guardado en la base de datos y revocado al cerrar sesión.

Para habilitar Google, crea un cliente OAuth de tipo **Aplicación web** en Google Auth Platform. Añade `https://cartera.raclos.es` como origen de JavaScript autorizado y configura `GOOGLE_CLIENT_ID` en Render (el inicio de sesión usa Google Identity Services: no hace falta secreto). La app pide los permisos `openid email`. Configura la audiencia externa y el estado de publicación en producción para admitir a cualquier usuario.

### Cuentas

- **Iniciar sesión** y **Crear cuenta** abren la misma puerta: con un correo que ya tiene cuenta se entra y, si no, **Continuar** la crea con esa contraseña (al menos 12 caracteres). **Continuar con Google** también crea la cuenta si todavía no existe.
- **Llaves de acceso:** en **Ajustes → Cuenta → Llaves de acceso** se añade una en el dispositivo (Face ID, Touch ID, huella o Windows Hello). Después, el acceso la ofrece la primera; en el iPhone se abre en el mismo toque de «Iniciar sesión». Quedan ligadas al dominio de `PUBLIC_URL` (se puede cambiar con `WEBAUTHN_RP_ID` y `WEBAUTHN_ORIGINS`).
- Cada cuenta nueva empieza con una lista vacía y sin operaciones. Las listas, la cartera, los ajustes, los avisos y las copias son independientes.
- Si ya te registraste con contraseña, entra primero y usa **Ajustes → Cuenta → Vincular Google**, con el mismo correo; pide confirmar con la contraseña (o con Google, si la cuenta no tiene contraseña). Añadir una llave de acceso también la pide, y las dos cosas mandan un aviso al correo de la cuenta. No se unen cuentas automáticamente por compartir un correo. Se mantiene el acceso de Google que ya tenía el propietario.
- **Cerrar sesión**, en Ajustes, revoca la sesión de ese dispositivo. Las pestañas abiertas se recargan al cambiar de cuenta.
- **¿Has olvidado tu contraseña?**, en el acceso, manda un correo (por la API de [Resend](https://resend.com), con `RESEND_API_KEY`) con un enlace de un solo uso que vale 30 minutos. Al cambiarla se cierran todas las sesiones y se quitan las llaves de acceso y el vínculo con Google: lo que queda para entrar lo controla quien recibió el correo. Sin `RESEND_API_KEY` no se envía nada (en local, el texto con el enlace sale en el registro). No hay correo de verificación al crear la cuenta.

Las copias JSON contienen los datos de la cuenta que las exporta, sin credenciales ni otras cuentas. Para recuperar toda la instalación basta con el esquema `cartera` de la base de datos: ahí están todas las cuentas, sus datos, las sesiones y la caché de mercado (que se puede omitir: se vuelve a llenar sola). Los esquemas de la versión anterior (`public`, `watchlist_auth`, `account_*`) ya no se usan. La copia diaria de la base fuera de Neon y cómo restaurarla están en [operación](operacion.md#copias).

## Copias de seguridad

- Cada día se guarda una copia completa de cada cuenta en la propia base de datos, si algo ha cambiado desde la anterior (se guardan las 40 últimas), y otra antes de cada importación o restauración. Se descargan o restauran en *Ajustes → Copias y Excel*. Restaurar reemplaza listas, valores y cartera, y también los dibujos del gráfico y las preferencias si la copia los trae (las de antes del 20-dic-2026 no los llevan).
- *Exportar JSON* descarga todo (listas, cartera, ajustes, preferencias y dibujos); *Exportar a Excel* genera un .xlsx con una hoja por lista y otras con la cartera, las posiciones cerradas y el registro de operaciones.

## Desarrollo

```bash
docker compose up -d                     # PostgreSQL en localhost:5434 (contenedor cartera-db)
cd backend && ./mvnw spring-boot:run     # API en :8080; Flyway crea o actualiza las tablas al arrancar
cd frontend && npm ci && npm run dev     # Vite en :5173 con recarga al instante; /api va a :8080 (API_URL para otro)
cd backend && ./mvnw verify              # tests con PostgreSQL en Testcontainers, cobertura mínima y SpotBugs
docker compose --profile app up --build  # la imagen de producción contra la base de datos local
```

Sin `APP_PASSWORD` la cuenta propietaria no tiene contraseña; sin claves VAPID no hay notificaciones. Los avisos programados solo se envían con `ALERTS_SCHEDULER=true` (en local, déjalo sin poner: la base de datos puede tener suscripciones reales).

### Variables de entorno

Valores por defecto de `application.properties`; donde producción (perfil `prod`, que activa el `Dockerfile`) pone otro, va en la última columna.

| Variable | Qué hace | Por defecto (local) | En producción |
| --- | --- | --- | --- |
| `DATABASE_URL` | Base de datos: la cadena de Neon tal cual (`postgresql://usuario:clave@host/base?sslmode=require`) o una URL `jdbc:postgresql://…` | `jdbc:postgresql://localhost:5434/cartera` | Obligatoria: sin ella no arranca |
| `PGUSER`, `PGPASSWORD` | Usuario y contraseña, solo con una URL `jdbc:` | `cartera` / `localdevpassword` | Sin valor por defecto |
| `DB_POOL_SIZE` | Conexiones máximas del pool | 5 | |
| `DB_POOL_MIN_IDLE` | Conexiones ociosas que se mantienen; con 0 Neon puede dormirse | 0 | |
| `JWT_SECRET` | Firma de las sesiones (32 bytes o más) | Vacía: clave efímera, las sesiones no sobreviven a un reinicio | Obligatoria (Render la genera) |
| `APP_OWNER_EMAIL` | Cuenta propietaria que se crea al primer arranque; ve el detalle de `/api/health` | `titular@localhost` | |
| `APP_PASSWORD` | Contraseña inicial de la cuenta propietaria (no sustituye a una ya puesta) | Vacía: sin contraseña | |
| `REGISTRATION_ENABLED` | Permite crear cuentas nuevas | `true` | |
| `GOOGLE_CLIENT_ID` | Cliente OAuth de Google Identity Services | Vacío: sin acceso con Google | |
| `PUBLIC_URL` | Dirección pública (enlaces de los correos, llaves de acceso) | `http://localhost:5173` | `https://cartera.raclos.es` |
| `WEBAUTHN_RP_ID`, `WEBAUTHN_ORIGINS` | Dominio y orígenes de las llaves de acceso | Vacíos: los de `PUBLIC_URL` | |
| `CORS_ALLOWED_ORIGINS` | Orígenes admitidos (CORS y comprobación de origen) | `http://localhost:5173,http://localhost:8080` | `https://cartera.raclos.es` |
| `VAPID_PUBLIC_KEY`, `VAPID_PRIVATE_KEY` | Claves de Web Push | Vacías: sin notificaciones | |
| `VAPID_SUBJECT` | Contacto de las claves VAPID | `mailto:avisos@raclos.es` | |
| `FCM_SERVICE_ACCOUNT` | Cuenta de servicio de Firebase (JSON o base64) para los avisos de la app de Android | Vacía: la app los recibe por Chrome | |
| `ALERTS_SCHEDULER` | Vigilante de avisos y copia diaria de cada cuenta | `false` (no tocar datos reales desde local) | `true` |
| `ALERTS_INTERVAL_SECONDS` | Segundos entre vueltas del vigilante | 10 | |
| `CLIENT_IP_HEADER` | Cabecera en la que el proxy de entrada escribe la IP del visitante, para el límite de intentos. Solo sirve si ese proxy pisa la que mande el cliente | — | `CF-Connecting-IP` |
| `ALERTS_STALLED_MINUTES` | Minutos de una vuelta sin terminar a partir de los cuales `/api/health` da 503 (`avisos-atascados`); 0 lo apaga | 5 | |
| `RESEND_API_KEY` | Clave de Resend para el correo de recuperar la contraseña | Vacía: no se envía | |
| `MAIL_FROM` | Remitente (de un dominio verificado en Resend) | `Portfolio Tracker <no-reply@raclos.es>` | |
| `MAIL_LOG_UNSENT` | Sin clave de Resend, escribe en el registro el correo con su enlace | `true` | Siempre `false` (fijado en el perfil) |
| `HEALTH_DETAIL_KEY` | Clave (16 caracteres o más) para pedir el detalle de `/api/health` con la cabecera `X-Health-Key` | Vacía: solo la cuenta propietaria con su sesión | |
| `QUOTE_TTL_SECONDS` | Vida de una cotización en la caché | 45 | |
| `TARGETS_TTL_HOURS` | Vida del consenso de analistas en la caché | 12 | |
| `MARKET_CACHE_PURGE_DAYS` | Días sin renovarse a partir de los cuales la limpieza nocturna borra de `market_cache` lo que no usa nadie; 0 la apaga | 90 | |
| `APP_WARMUP` | Prepara la primera pantalla de cada cuenta y la demo antes de abrir el puerto | Apagado (solo existe en el perfil `prod`) | `true` |
| `APP_WATCHDOG` | Vigilante de cuelgues (`HangWatchdog`) | Apagado (solo existe en el perfil `prod`) | `true` |
| `SLOW_REQUEST_MS` | Las peticiones a `/api` más lentas que esto dejan una línea en el registro | 1500 | |
| `SENTRY_DSN` | Proyecto de Sentry al que van los errores | Vacío: no envía nada | El DSN del proyecto (en `application-prod.properties`) |
| `SENTRY_ENVIRONMENT` | Entorno con el que se etiquetan los errores en Sentry | `production` | |
| `PORT` | Puerto HTTP (Render lo inyecta) | 8080 | |
| `RENDER_GIT_COMMIT`, `APP_VERSION` | Versión que da `/api/health` (y el aviso de versión nueva); Render pone la primera | `desarrollo` | El commit desplegado |

El `Dockerfile` fija además `SPRING_PROFILES_ACTIVE=prod` y `TZ=Europe/Madrid` (horas de silencio, resumen diario y fechas de las órdenes en hora de España).

### Estado del servidor

`GET /api/health` sin credenciales da solo `{"ok":true,"version":"abc1234"}` (y `"problem"` con 503 si los avisos están atascados). El detalle (memoria, hilos, estado del vigilante de avisos y de cada fuente de mercado con su último error) se pide con `?detail=1` y solo lo ve:

- la cuenta propietaria (`APP_OWNER_EMAIL`) con su sesión: en la web, *Ajustes → Copias y Excel → Estado del servidor*;
- quien mande la cabecera `X-Health-Key` con el valor de `HEALTH_DETAIL_KEY`:

```bash
curl -s -H "X-Health-Key: $HEALTH_DETAIL_KEY" "https://cartera.raclos.es/api/health?detail=1"
```

Sin permiso, `?detail=1` responde 403.

Estructura: `backend` (API Spring Boot, avisos y notificaciones), `frontend` (interfaz React, PWA). El `Dockerfile` de la raíz compila las dos y sirve la web desde la API. Arquitectura y decisiones: [Arquitectura](arquitectura.md).

> Los datos de Yahoo Finance pueden llevar retraso y no son asesoramiento de inversión.
