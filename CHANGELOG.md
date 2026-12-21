# Registro de cambios

Lo que cambia para quien usa Portfolio Tracker o lo despliega. El detalle de cada cambio está en su pull request.

**Formato.** Una entrada por día de despliegue, la más reciente arriba, con el título `## AAAA-MM-DD` y los cambios agrupados por área (Cálculos y renta, Seguridad, Backend, Web, Gráfico, Operación…). Cada línea dice qué cambia en una frase y termina con el número del pull request. Lo que obliga a hacer algo al desplegar (una variable nueva, una migración) va también en **Al desplegar**. Las actualizaciones de dependencias solo se apuntan si arreglan una vulnerabilidad o cambian el comportamiento.

## 2026-12-21

Arreglos de la auditoría general del 20 de diciembre de 2026.

### Vigilar

- Venta en espejo de la compra: hasta tres precios de venta por valor (en zona cuando la cotización sube hasta ellos), orden de venta propia en el banco y avisos de zona de venta, muy cerca, orden de venta tocada y por caducar. Se ve en la ficha, la hoja del móvil, la tabla, el filtro de venta, el gráfico y el Excel; la orden de venta tocada abre una venta en la cartera (#305).
- «En cartera» enseña el precio de hoy bajo el nombre en el móvil (#304).
- Fuera el mapa de precios: la columna de Vigilar y el grande que quedaba en la portada, con sus textos en la guía y en Ajustes. La lista se ordena por lo más cercano a uno de tus precios, de compra o de venta, y la tercera pulsación en una columna vuelve a ese orden (#307).
- Arreglos de la venta: el precio de venta escrito en la tabla se guardaba como precio de compra (y el siguiente daba «Revisa los datos enviados»); las columnas de venta ordenan con lo que está en zona arriba y se llaman «Venta 1/2/3» en Ajustes; al cambiar los tramos ya no llega un falso «muy cerca de tu venta»; tras apuntar una orden de venta se proponen los precios de venta siguientes; los avisos de Ajustes dicen que cubren compra y venta; el Excel marca también las filas con orden de venta (#306).
- Los precios y la orden de venta se ponen también desde Cartera, en la ficha de cada valor: son los mismos que en Vigilar y, si el valor no estaba en ninguna lista, se añade a «En cartera». La fila avisa si está en zona de venta o cerca, y cada ficha lleva a la otra (#308).
- «Lo he vendido» y «Cobro» en la ficha de Vigilar abren la operación ya rellenada. Tras apuntar una compra o una venta que cumple un precio o una orden, la app propone ponerlos al día en todas las listas donde esté el valor (#308).
- Avisos de venta con sus propios interruptores (zona, muy cerca y órdenes); hasta que se toquen, siguen a los de compra. El resumen diario incluye lo que está cerca de tu precio de venta y los avisos dicen si la orden es de compra o de venta (#308).
- Un valor que solo tiene precios de venta ya no sale vacío en la tabla del móvil y la tableta; el resumen y el filtro «Venta» cuentan también lo que está muy cerca; el color de venta se puede cambiar en Estados y umbrales; «Orden» empieza por la que caduca antes; y en un portátil la tabla cabe entera, con el lápiz siempre a la vista (#308).
- Móvil: la ficha abierta desde el buscador recupera el selector Datos · Gráfico (quedaba aplastado y no se podía ver el gráfico), los botones de la ficha ya no se salen y la tabla de la portada no sale cortada (#308).

**Al desplegar:** migración V14 (columnas de venta en `watch_items` y `touched_orders.side`), automática y compatible con la versión anterior.

### Cálculos y renta

- «Total %» correcto en fondos recibidos por traspaso (base: compras más el coste traspasado), TIR sin anualizar en periodos cortos y de la ficha con todos los tickers del mismo ISIN, curva de rentabilidad sin exagerar los días con compras, convenio con Japón por años, «hoy» en hora local y contrasplit «1:3» en la importación (#289).
- El tipo de valor (acción, ETF, fondo u otro) se guarda en el valor y se corrige en su ficha; decide el plazo de la regla de recompra y si se puede traspasar. El servidor rechaza los traspasos de lo que no es un fondo (#295).
- Regla de recompra lote a lote, retención española de los reembolsos de fondos, orden de compensación de saldos pendientes según el Manual de Renta, histórico que pide el precio del ticker canónico y bloqueo optimista al editar operaciones (409 si otra pestaña la cambió) (#295).
- Excepción de la compra única en la regla de recompra de los dos meses (DGT V0279-25) (#297).

### Seguridad

- Recuperar la contraseña quita llaves de acceso y vínculo con Google; añadir una llave o vincular Google pide confirmar identidad y avisa por correo; topes de peticiones por cuenta y de dibujos guardados; bloqueos que no dejan fuera a las IP habituales; refresco de sesión más estricto (#292).
- `/api/health` sin credenciales solo da `ok` y versión; el detalle exige la cuenta propietaria o `X-Health-Key` (#290). ISIN validados antes de salir a una fuente y CSP propia para los logos SVG (#291).
- `.gitignore` cubre las bases locales y los informes con posiciones personales (#287). `minimatch` actualizado por una vulnerabilidad (#288).

### Backend

- Avisos: las órdenes tocadas se apuntan también en horas de silencio, los avisos que no llegan se reintentan (3 veces), cada aviso abre la lista de su valor y una sola instancia avisa durante un despliegue (fila `alert_lease`) (#290).
- Copias de cada cuenta en formato 2, con preferencias y dibujos; la diaria solo se guarda si algo cambió; restaurar es más rápido (#290).
- Llamadas a las fuentes con plazo total de 20 s y tope de 8 MB, pausa de una fuente según el código HTTP, cachés de velas con tope de memoria, sin hilos para lo que ya está en caché, consenso caducado renovado por detrás y limpieza nocturna de `market_cache` (#291).

### Web

- Un refresco fallido no desmonta la cartera; mensajes de error legibles; sondeo cada minuto con las bolsas cerradas; cada guardado refresca solo lo suyo; página «Sin conexión» del service worker; demo más ligera al arrancar; `OperationDialog` enseña cómo ha entendido cada cifra (#294).
- Accesibilidad fuera del gráfico: errores de «Nueva operación» junto a su campo, ayudas también con el teclado, colores forzados, letra que sigue la del navegador, lista vacía que explica qué hacer, reparto por divisa, exportar el registro filtrado y «Cerrar sesión» fuera del pie de Ajustes (#300).

### Gráfico

- Sin temporizadores ni primitivas sueltas al cerrar, indicadores que se actualizan solo en lo que cambia y cálculos en tiempo lineal; ventanas accesibles con teclado y foco, contraste y zonas táctiles de 44 px; estilos del gráfico fuera de la carga inicial (CSS inicial de 35,6 a 28,0 KB) (#296).
- `CandleChart.tsx` troceado en `features/watchlist/chart/` (pasos 1-3, de 4.711 a 3.287 líneas), sin cambios de comportamiento (#298).

### Operación

- Render despliega con `autoDeployTrigger: checksPass` y el flujo «Comprobar despliegue» avisa si producción se queda atrás; fuera el Deploy Hook y `despertar.yml` (#293).
- La CI usa Java 25 y Node 26, como la imagen; Trivy sobre la imagen, SpotBugs, cobertura de la web y suelos de cobertura reales; estáticos precomprimidos en brotli y gzip; `robots.txt` y `security.txt` (#293).
- `/api/health` responde 503 (`avisos-atascados`) si la vuelta de avisos se atasca (#290).
- Copia diaria cifrada de la base en el repositorio privado `RaclosDev/portfolio-tracker-copias` (fuera de este repositorio; ver [operación](docs/operacion.md#copias)).
- Documentación al día: README, guía (todas las variables de entorno), arquitectura, `CONTRIBUTING.md`, este registro y el [manual de operación](docs/operacion.md).

### Tests

- Paridad Java/TypeScript con casos comunes (`paridad.json`), fuentes de mercado con respuestas grabadas, acceso con Google, refresco de sesión del cliente y un E2E contra la API y PostgreSQL reales en la CI; suelos de cobertura de la API al 74 % de líneas y 54 % de ramas (#301).

### Al desplegar

- Migraciones V12 (restricciones `NOT VALID` y tabla `alert_lease`) y V13 (`instruments.kind` y `operations.version`); se aplican solas al arrancar.
- Variables nuevas, opcionales: `HEALTH_DETAIL_KEY`, `ALERTS_STALLED_MINUTES` (5) y `MARKET_CACHE_PURGE_DAYS` (90). Ver la [guía](docs/guia.md#variables-de-entorno).
