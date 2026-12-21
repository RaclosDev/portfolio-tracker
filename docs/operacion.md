# Manual de operación

Producción es **https://cartera.raclos.es**: un servicio Docker en el plan gratuito de Render (Frankfurt, 512 MB y 0,1 CPU) con la base de datos en Neon (PostgreSQL, esquema `cartera`). La puesta en marcha y las variables de entorno están en la [guía](guia.md#puesta-en-marcha-una-vez).

## Copias

Hay tres niveles, de más a menos completo:

| Copia | Qué guarda | Dónde | Cuándo |
| --- | --- | --- | --- |
| De la base | El esquema `cartera` entero (todas las cuentas, sesiones y copias de la app), sin el contenido de `market_cache` | Repositorio privado `RaclosDev/portfolio-tracker-copias`, cifrada | Cada día a las 03:17 UTC; se conserva 90 días |
| De cada cuenta | Listas, cartera, ajustes, preferencias y dibujos de esa cuenta | Tabla `snapshots` de la propia base (las 40 últimas) | Cada día si algo cambió, y antes de importar o restaurar |
| Manual | Lo mismo que la de cada cuenta, en JSON o en Excel | El ordenador de quien la exporta | *Ajustes → Copias y Excel → Exportar JSON / Exportar a Excel* |

**Copia de la base.** La hace el flujo «Copia diaria» de `RaclosDev/portfolio-tracker-copias`: vuelca el esquema con `pg_dump`, comprueba que el volcado se restaura en un PostgreSQL vacío (si no, el flujo falla y GitHub avisa por correo) y lo cifra con la clave pública GPG del repositorio antes de subirlo como artefacto. La clave privada no está en GitHub. Para restaurar (descargar, descifrar, `pg_restore` en una base vacía y apuntar `DATABASE_URL` a ella) sigue el README de ese repositorio. Si cambia la contraseña de Neon o el proyecto, hay que actualizar allí el secreto `DATABASE_URL`, o la copia empezará a fallar.

**Copia de una cuenta desde la app.** Entra con esa cuenta, *Ajustes → Copias y Excel*, elige la copia de la lista y pulsa **Restaurar**. Reemplaza listas, valores y cartera, y también los dibujos y las preferencias si la copia los trae (las de antes del 20-dic-2026 no los llevan). Antes guarda una copia de lo que había, así que se puede deshacer restaurando esa. Desde un archivo exportado: **Importar JSON…** en la misma pantalla. Las copias diarias solo se hacen con `ALERTS_SCHEDULER=true` (en producción, sí).

## Si producción cae

1. **Avisa UptimeRobot**, que pide `/api/health` cada 5 minutos. Comprueba qué responde:

   ```bash
   curl -s -w '\n%{http_code}\n' https://cartera.raclos.es/api/health
   ```

2. **200 con `"ok":true`**: está bien. Si hubo un corte, lo normal es un reinicio (despliegue, `HangWatchdog` o falta de memoria); mira el registro en Render y los errores en Sentry.

3. **503 con `"problem":"avisos-atascados"`**: la web funciona, pero la vuelta del vigilante de avisos lleva más de `ALERTS_STALLED_MINUTES` (5) sin terminar y nadie recibe avisos. Esto no reinicia nada por sí solo (Render no tiene `healthCheckPath` y `HangWatchdog` mira `/actuator/health/liveness`). Mira el detalle, que trae la pila de la vuelta en curso y el estado de cada fuente:

   ```bash
   curl -s -H "X-Health-Key: $HEALTH_DETAIL_KEY" "https://cartera.raclos.es/api/health?detail=1"
   ```

   (o *Ajustes → Copias y Excel → Estado del servidor* con la cuenta propietaria). Si no se desatasca en unos minutos, reinicia el servicio desde el panel de Render.

4. **Sin respuesta, 502 o tiempo agotado**: el proceso está colgado o arrancando. Arrancar cuesta unos dos minutos con 0,1 CPU. Si está colgado, `HangWatchdog` deja el volcado de hilos en el registro y en Sentry y termina el proceso tras ~3 minutos sin respuesta (un hilo de último recurso, a los ~5); Render lo vuelve a arrancar. Si pasan más de 10 minutos:
   - **Render → Events y Logs**: un despliegue fallido, un arranque que no termina o una salida por falta de memoria (la JVM termina con `ExitOnOutOfMemoryError`). La memoria real se ve en el detalle de `/api/health` (`memory.rssMb`, límite 512 MB).
   - **Neon**: sin base de datos la aplicación no arranca. Mira el estado del proyecto y las horas de cómputo del plan.
   - Reinicia o vuelve a desplegar el último commit bueno (abajo).

## Desplegar y volver atrás

**Desplegar** es fusionar un pull request en `main`. Render (`autoDeployTrigger: checksPass` en `render.yaml`) espera a que pasen todas las comprobaciones de ese commit y entonces construye la imagen y la arranca; la anterior sigue atendiendo hasta que la nueva abre el puerto. Para ver qué versión sirve producción:

```bash
curl -s https://cartera.raclos.es/api/health   # "version": los 7 primeros caracteres del commit
```

El flujo [Comprobar despliegue](../.github/workflows/comprobar-despliegue.yml) compara esa versión con el último commit de `main` que pasó la CI hace más de 30 minutos; la ejecución programada (cada 6 horas) falla y manda un correo si producción se ha quedado atrás.

**Volver atrás:**

- Lo normal: `git revert` del commit en un pull request. Se despliega como cualquier otro cambio y `main` sigue diciendo la verdad.
- Si corre prisa: en Render, *Events*, elige un despliegue anterior y **Rollback**. Después revierte también en `main`: el siguiente commit que pase la CI se desplegará encima. Comprueba en *Settings* que el despliegue automático sigue activo.
- Las migraciones de Flyway no se deshacen. Una versión anterior arranca sobre el esquema nuevo si las migraciones que hay de por medio solo añaden columnas, tablas, índices o restricciones (V11, V12, V13 y V15 lo hacen). Si alguna cambia o borra algo (V10 cambió cómo se numeran las operaciones), no se puede volver a antes de ella sin restaurar la copia de la base.

## Tareas periódicas

- **`security.txt`** (`frontend/public/.well-known/security.txt`) caduca el **21-12-2027** (`Expires`). Antes de esa fecha, pon una nueva (como mucho un año después, como recomienda el RFC 9116) en un pull request.
- **Secreto de la copia de la base**: actualízalo si se rota la contraseña de Neon (arriba).
- **Contacto de alerta de UptimeRobot**: sin él, el monitor marca la caída pero no avisa a nadie.

## Tiempos de las visitas y errores del navegador

**Tiempos reales.** Cada visita manda al salir su LCP, INP y CLS, sin cuenta ni ruta completa. El servidor los suma en memoria y deja una línea en el registro cada 6 horas y al apagarse:

```bash
render logs -r <servicio> --text "Tiempos de las visitas" --limit 20
```

Da el percentil 75 por dispositivo y pantalla, con el número de visitas entre paréntesis. Objetivos: LCP ≤ 2500 ms, INP ≤ 200 ms y CLS ≤ 0.1. Con pocas visitas el dato no significa nada.

**Traza de un error del navegador.** Sentry la enseña con el código compilado. Para verla con archivo y línea: `git checkout` de la versión que daba el error, `npm ci` y `node scripts/traza.mjs traza.txt` desde `frontend/`, con la traza copiada en ese fichero.
