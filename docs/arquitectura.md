# Portfolio Tracker — Requisitos y arquitectura

## 1. Punto de partida (Excel "Vigilar nuevas")

| Columna Excel | Significado | En la app |
|---|---|---|
| Acción / Ticker | Nombre y símbolo (tipo de dato "Acciones" de Excel) | `name`, `symbol` (símbolo Yahoo: `ALM.MC`, `MCD`, `4COP.DE`…) |
| Variación día / P Actual | Cotización en vivo | Automático (fuentes de mercado: Financial Hub, Yahoo Finance…) |
| P Com 1 / P Com 2 + Diferencia | Precios de compra y distancia % al precio actual | Hasta **3 niveles** (`buyPrices[]`), distancia = (nivel − actual) / actual |
| P.O. R4 | Precio objetivo de un bróker (Renta 4) | `brokerTarget` + `brokerName` (manual) |
| — (nuevo) | Precio objetivo de consenso | Automático: media/mediana/máx/mín, nº analistas y recomendación |
| Invertir € | Importe a invertir (2.500 €) | `investAmount` (o valor por defecto en Ajustes) |
| acc calc | Acciones = importe / P Com 1 (convertido a USD si aplica) | Calculado con el tipo de cambio en vivo |
| Acc compr | Acciones redondeadas a mano | `sharesOverride` |
| Neto | Acciones × P Com 1 (en la divisa del valor) | Calculado, y también en € |
| Dif. en € | Acciones × (actual − P Com 1) | Calculado **en €** (el Excel no convertía USD) |
| Amarillo + Hasta | Orden de compra puesta en el banco y su vencimiento | `orderActive`, `orderPrice`, `orderUntil` (aviso si vence/caducó) |
| Azul claro | Valores en USD | Etiqueta de divisa automática |
| Notas | Texto libre | `notes` |

Problemas del Excel que la app resuelve:
- `#VALUE!` en la columna de nombre (dependía del tipo de dato de Microsoft) y en el ETF, que no está en esa base de datos.
- El tipo de cambio estaba en otra hoja y había que mantenerlo a mano.
- "Dif. en €" de valores USD quedaba en dólares.
- `#DIV/0!` cuando no hay precio de compra.

## 2. Requisitos

**Funcionales**
1. Varias listas (p. ej. "Vigilar nuevas", "Dividendos"…), cada una con sus valores.
2. Alta/edición/baja de valores con buscador por nombre o ticker (acciones y ETF de cualquier bolsa).
3. Cotización, variación diaria y rango de 52 semanas actualizados automáticamente.
4. Hasta 3 precios de compra y 3 de venta; distancia % a cada uno y estado visual: *alcanzado*, *cerca* (umbral configurable, 5 % por defecto) o *lejos*.
5. Aviso y resumen de lo que está en zona de compra o de venta, o muy cerca.
6. Precio objetivo del bróker (manual) y de consenso (automático) con su potencial %.
7. Cálculo de acciones, neto y diferencia en € con conversión de divisa automática.
8. Órdenes de compra y de venta activas con fecha de vencimiento y aviso de caducidad.
9. Ordenar por cualquier columna, filtrar por texto.
10. Copia de seguridad: exportar / importar JSON.

**No funcionales**
- Web en internet (`cartera.raclos.es`), usable desde cualquier PC, móvil o tablet, protegida con contraseña.
- Alojamiento gratuito: Render (servidor), Neon (PostgreSQL) y UptimeRobot (lo mantiene despierto).
- Avisos de precio en el servidor, 24 h, enviados como notificaciones Web Push a los dispositivos activados (y por Firebase Cloud Messaging a la app de Android).
- Una sola imagen Docker con la web y la API; en local, PostgreSQL en Docker (`docker compose up -d`).
- Tolerante a fallos de las fuentes de datos: si ninguna responde se muestra la última cotización guardada marcada como antigua.
- Arquitectura modular para añadir proveedores, cartera real, alertas, gráficos…

## 3. Tecnologías elegidas

| Capa | Elección | Por qué |
|---|---|---|
| Backend | **Java + Spring Boot 4** (Web MVC, Security, Data JPA, Validation, Actuator). La imagen y la CI usan Java 25; el código se compila con `--release 21` | Estándar en empresa; capas controller → service → repository |
| Base de datos | **PostgreSQL** (Neon) con **Flyway** | Gratis en la nube; migraciones versionadas que se aplican al arrancar |
| Autenticación | **JWT** de 15 min + refresco rotatorio en cookie `HttpOnly`; Google Identity Services | Sin estado en el servidor salvo los refrescos, revocables |
| Notificaciones | **Web Push** (VAPID, service worker) | Llegan al móvil y al PC sin instalar apps |
| Alojamiento | **Render** (Docker), dominio propio | Despliegue desde GitHub tras pasar la CI |
| Datos de mercado | Varias fuentes detrás de una interfaz `MarketDataProvider`, en este orden (`MarketConfig`): Financial Hub, Yahoo Finance, Borsa Italiana, Quefondos, onvista, justETF y FT Markets | Gratis y sin API key. Financial Hub y Yahoo cubren acciones y ETF europeos y de EE. UU. y divisas, y Yahoo da además el consenso de analistas; las demás, fondos y bolsas alemanas. Cada una tiene su pausa ante límites de consultas. La composición de fondos (`service/market/composition`) sale de Financial Hub, extraETF, onvista, FT Markets y Yahoo |
| Frontend | **React 19 + Vite + TypeScript** | Estándar de la industria, arranque instantáneo |
| Estado servidor | **TanStack Query** | Caché, refresco periódico y reintentos sin código propio |
| Tests | **JUnit 5 + Testcontainers + JaCoCo + SpotBugs** (API), **Vitest** con cobertura y **Playwright** sobre la demo (web) | La API se prueba contra PostgreSQL real |

Sobre el consenso: Yahoo publica el consenso de analistas (fuente LSEG/Refinitiv), equivalente al de Bloomberg para uso particular. El consenso de Bloomberg requiere terminal de pago. Los objetivos de brókers concretos (Renta 4, etc.) no se publican en APIs gratuitas, por eso se mantienen como campo manual. Para otra fuente (FMP, EODHD, Alpha Vantage…) basta con implementar `MarketDataProvider` y añadirla en su sitio de la lista de `MarketConfig`.

## 4. Estructura

```
portfolio-tracker/
├─ backend/                API Spring Boot (Maven)
│  ├─ src/main/java/com/cartera/
│  │  ├─ controller/       Endpoints REST (/api/…)
│  │  ├─ service/          auth · watchlist · portfolio · market · alerts · backup · mail
│  │  ├─ repository/       Acceso a datos (JPA y consultas SQL)
│  │  ├─ model/ · dto/     Tablas y contratos de la API
│  │  └─ config/           Seguridad, JWT, CORS, límites de peticiones y la web estática
│  ├─ src/main/resources/db/migration/   17 migraciones Flyway (V1 esquema, V2 datos de la versión anterior … V17)
│  └─ src/test/            Tests con PostgreSQL en Testcontainers
├─ frontend/               React + Vite (PWA: manifest y service worker en public/)
│  └─ src/
│     ├─ features/         alerts · auth · cartera · detail · import · items · search · settings · tour · watchlist
│     ├─ shared/           Motores puros: cálculos de la lista, cartera (ledger, renta, histórico) y esquemas
│     ├─ api/ · lib/ · components/   Cliente de la API, utilidades y piezas comunes
│     └─ demo/             Backend simulado de la demo pública (/demo)
├─ Dockerfile              Compila web y API y las sirve juntas (Java 25 JRE, Alpine)
├─ docker-compose.yml      PostgreSQL local (y la imagen con --profile app)
└─ docs/
```

Flujo: el navegador pide `GET /api/lists/:id/watchlist`; el servidor combina los valores guardados con cotizaciones (caché de 45 s, `QUOTE_TTL_SECONDS`), consenso (caché de 12 h, `TARGETS_TTL_HOURS`) y tipos de cambio, aplica los cálculos (`service/watchlist/Metrics`) y devuelve filas listas para pintar.

## 5. Avisos

Todas las cuentas comparten tablas (esquema `cartera`) y cada fila lleva su `user_id`; el servidor lo toma del JWT, nunca de un parámetro del cliente, y un recurso de otra cuenta responde 404. Solo son comunes la caché de mercado (`market_cache` y `company_logo`) y la fila de relevo del vigilante (`alert_lease`). La migración V2 importó los datos de la versión anterior (un esquema por cuenta) y dejó esos esquemas como copia.

El planificador recorre las cuentas y ejecuta avisos y copias con los servicios de cada una. Cada notificación lleva el identificador de cuenta; el service worker comprueba la sesión antes de mostrarla para evitar avisos de otra cuenta en un dispositivo compartido.

El servidor ejecuta `AlertScheduler` cada 10 segundos (`ALERTS_INTERVAL_SECONDS`; solo con `ALERTS_SCHEDULER=true`): calcula las listas
(la cartera no genera avisos), compara con la memoria de avisos (`alert_state`), guarda lo nuevo en `alert_history` y lo envía a cada
suscripción de `push_subscriptions`; un aviso que no llega a ningún dispositivo se reintenta hasta tres veces. Una vuelta sin novedades
no toca la base de datos. Con las bolsas cerradas o los avisos apagados, los precios de esa cuenta se repasan cada 5 minutos. Respeta fines
de semana, horas de silencio y el resumen diario (hora de España, `TZ=Europe/Madrid`). También guarda la copia diaria de cada cuenta en
`snapshots` si algo ha cambiado.

Durante un despliegue conviven dos instancias unos segundos: solo avisa la que tiene la fila `alert_lease` (la nueva se la queda y deja
pasar su primera vuelta). Si una vuelta lleva más de `ALERTS_STALLED_MINUTES` sin terminar, `/api/health` responde 503 para que el monitor
externo avise.
