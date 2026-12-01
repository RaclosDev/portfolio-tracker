# App de Android (Google Play)

La app de Android es una [Trusted Web Activity](https://developer.chrome.com/docs/android/trusted-web-activity):
abre `https://cartera.raclos.es/?app=android&login=nativo&version=N` a pantalla completa con Chrome y
se actualiza con cada despliegue de la web. Solo hay que publicar otra versión en Play para cambiar el
icono, el nombre, los colores o el código nativo.

- Paquete: `es.raclos.cartera.twa`. Nombre en Play: «Portfolio Tracker · Cartera»; en el móvil, «Cartera».
- Android 7.0 o superior (`minSdkVersion 24`, el mínimo de androidbrowserhelper 2.8).
- Pantalla de arranque con la marca sin fondo, en claro (`#F6F7F9`) y oscuro (`#0B0E12`); icono
  adaptativo, icono temático de Android 13 e icono pequeño en silueta para las notificaciones. Las
  imágenes salen de `native-login/make_assets.py`.

## Lo que hace la app además de abrir la web

El código nativo está en `native-login/` y lo inyecta `native-login/apply.mjs` en el proyecto que
genera Bubblewrap.

**Acceso con Google nativo** (`GoogleSignInActivity.java`, Credential Manager). En la app, «Continuar
con Google» abre el selector de cuentas de Android en vez de la ventana de accounts.google.com. La web
lo abre con un `intent:` que lleva un nonce, el cliente OAuth de la web y la ruta de vuelta; la pantalla
devuelve el ID token a la web en el fragmento de la URL y la web comprueba el nonce antes de entrar.
Si el selector falla (por ejemplo, porque aún no existe el cliente OAuth de Android), la web enseña su
botón de Google de siempre. Flujo completo en `frontend/src/lib/androidGoogleSignIn.ts`.

**Comportamiento de app** (`frontend/src/lib/androidApp.ts`). Dentro de la app no hay portada: se abre
directamente la pantalla de acceso, sin «Volver». La URL de arranque se limpia al cargar.

**Avisos nativos por FCM** (`NativePush*.java`, `CarteraMessagingService.java`, `LauncherActivity.java`).
Dentro de la app los avisos web los mostraría Chrome, que no se entera de que se han activado en los
ajustes del móvil hasta reiniciarse. Por eso, si la app se compila con `google-services.json`:

- Pide el permiso de notificaciones al abrirla por primera vez, como cualquier app nativa.
- Cuenta a la web en la URL el estado de los avisos y su token de FCM; la web registra el móvil en el
  servidor (`/api/push/native-devices`) y da de baja la suscripción de Chrome, para no duplicar avisos.
- Si están desactivados, el aviso de la lista y Ajustes → Notificaciones abren el diálogo de Android o,
  si ya no se puede, los ajustes de notificaciones de la app.
- Al volver a la app, la web pregunta a la app (con un mensaje silencioso de FCM a través del servidor)
  si se han activado o desactivado, y se actualizan el aviso y los ajustes.

Sin `google-services.json` o sin `FCM_SERVICE_ACCOUNT` en el servidor, la app funciona igual y los
avisos llegan por Chrome (notificaciones delegadas de la TWA). Ver `frontend/src/lib/nativePush.ts`.

**Sin pagos.** La app no tiene pagos, donaciones ni precios: no hay nada que ocultar dentro de la app.

**Versión de la app.** La web anota en la cuenta la versión de la app con la que se entra
(`users.android_app_version`) y, si es anterior a `LATEST_ANDROID_VERSION` de
`frontend/src/lib/androidApp.ts`, enseña un aviso con un botón a la ficha de Play.

**Borrar la cuenta.** Ajustes → General → Borrar cuenta (lo exige Play a las apps con cuentas). La URL
pública para pedirlo es `https://cartera.raclos.es/privacidad.html#borrar-cuenta`.

## Generar el `.aab`

Requiere Node y Bubblewrap (`npm i -g @bubblewrap/cli`); la primera vez Bubblewrap ofrece descargar el
JDK y el SDK de Android. Desde PowerShell:

```powershell
.\android\build-aab.ps1
```

Hace `bubblewrap update --skipVersionUpgrade` (rehace el proyecto Gradle a partir de
`twa-manifest.json`), `node native-login/apply.mjs` (vuelve a añadir el código nativo; no duplica nada
si se repite) y `bubblewrap build`. El resultado es `android/app-release-bundle.aab` (y un `.apk`
firmado para instalar a mano). Si `bubblewrap build` pregunta si regenerar el proyecto, contesta que no.

### Clave de subida

`android/cartera-upload.keystore` (alias `cartera-upload`, PKCS12, RSA 2048, válida 10.000 días). **No
se sube al repositorio** (`android/.gitignore`). Su contraseña es la misma para el almacén y la clave y
está cifrada con DPAPI en `android/.claves-firma` (solo tu usuario de Windows en este PC puede leerla).
Hay copia de las dos cosas en `C:\Users\raclo\code\watchlist-backups\android-firma\`. Guarda además la
clave y su contraseña fuera del equipo (gestor de contraseñas): sin ellas no se pueden subir versiones
nuevas (habría que pedir a Google un cambio de clave de subida). Para ver la contraseña:

```powershell
[System.Net.NetworkCredential]::new('', (ConvertTo-SecureString (Get-Content android\.claves-firma)[0])).Password
```

Huellas de la clave de subida:

- SHA-1: `81:F1:F4:07:07:94:93:33:DA:1C:DF:EC:DF:4A:43:B7:72:93:E3:57`
- SHA-256: `BD:E5:2E:6F:EA:32:30:BB:18:18:63:95:02:8F:AE:42:1D:9D:35:9C:D6:4E:96:59:31:C2:27:F3:0C:F9:90:9B`

### Versión nueva

1. Sube `appVersionCode` y `appVersionName` en `twa-manifest.json`, y el mismo número en
   `version=` de `startUrl` (`apply.mjs` se niega a seguir si no coinciden).
2. `.\android\build-aab.ps1` y sube el `.aab` a Play.
3. Cuando Google la apruebe, sube `LATEST_ANDROID_VERSION` en `frontend/src/lib/androidApp.ts`: las
   versiones anteriores verán el aviso para actualizar.

## Verificar el dominio (`assetlinks.json`)

Sin esto la app enseña la barra de direcciones de Chrome. `frontend/public/.well-known/assetlinks.json`
lleva las SHA-256 de la firma de apps de Google Play (_Prueba y publica → Configuración de la app →
Integridad de la app → Firma de apps_: la clave actual clásica, la poscuántica y la anterior) y la de la
clave de subida (para los `.apk` instalados a mano). Si Play cambia de clave, añade la nueva sin quitar
las demás.

Huellas SHA-1 de la firma de apps de Google (para los clientes OAuth de Android):

- Actual, clásica: `34:C0:94:32:31:EC:B9:03:4D:DA:9D:5A:51:D0:FA:D1:D3:F6:4E:D8`
- Actual, poscuántica: `1B:B7:0B:08:6A:3D:42:64:17:E2:03:C1:FD:CA:D8:25:D3:FB:23:01`
- Anterior: `7D:8E:A2:A3:28:62:F9:92:86:86:DA:96:80:76:3A:DB:02:9B:92:41`

## Pasos manuales pendientes

Necesitan tu cuenta de Google; en este orden:

1. **Alta en Play Console** (cuenta personal): _Crear aplicación_ → nombre «Portfolio Tracker ·
   Cartera», idioma español (España), aplicación, gratuita. Rellena la ficha y el contenido con
   `store/ficha.md` y sus imágenes.
2. **Prueba cerrada**: crea la pista, añade el Google Group de testers de porrApp y sube
   `app-release-bundle.aab`. Acepta la firma de apps de Google cuando lo pida.
3. ~~Huella de Play en `assetlinks.json`~~ (hecho).
4. **Cliente OAuth de Android** para el selector de cuentas nativo. En
   [Google Cloud Console](https://console.cloud.google.com/apis/credentials), en el **mismo proyecto que
   el cliente web** de `GOOGLE_CLIENT_ID` (`854924564927-…`): _Crear credenciales_ → _ID de cliente de
   OAuth_ → **Android**, paquete `es.raclos.cartera.twa`, SHA-1 de la firma de apps de Google (Play
   Console → Firma de apps). Crea otro igual con la SHA-1 de la clave de subida (arriba) para probar los
   `.apk` instalados a mano. No hay que copiar su id en ningún sitio: la app pide el token para el
   cliente web y el backend lo valida como siempre. Hasta entonces, la app usa el botón de Google de la
   web.
5. **Firebase para los avisos nativos** (opcional, pero recomendado; sin él van por Chrome):
   1. En la [consola de Firebase](https://console.firebase.google.com/), añade Firebase al mismo proyecto
      de Google Cloud (o crea uno) y una app Android con el paquete `es.raclos.cartera.twa`.
   2. Descarga `google-services.json` a `android/google-services.json` (no se sube al repositorio).
   3. _Configuración del proyecto → Cuentas de servicio → Generar nueva clave privada_ y pon el JSON (tal
      cual o en base64) en la variable `FCM_SERVICE_ACCOUNT` del servicio `cartera` de Render.
   4. Sube la versión (ver «Versión nueva») y vuelve a generar el `.aab`: la nueva pide el permiso de
      avisos y los recibe por FCM.
6. **Cuenta de prueba para la revisión** de Google: créala en la web y pon sus datos en _Acceso a la
   aplicación_ (texto preparado en `store/ficha.md`).
7. Tras **14 días con 12 testers**, pide el acceso a producción con el cuestionario de `store/ficha.md`.

## Materiales de la ficha (`store/`)

- `ficha.md`: nombre, descripciones, categoría, contacto, respuestas de clasificación de contenido,
  seguridad de los datos, funciones financieras y cuestionario de acceso a producción.
- `icono-512.png` (icono de Play), `grafico-destacado-1024x500.png` y `capturas/` (6 pantallas de móvil
  a 1080 × 1920 en claro y en oscuro).

Para rehacer las capturas y el gráfico destacado, con la web servida en local (`npm run preview` o
`npm run dev` en `frontend/`) y desde la raíz:

```powershell
node android/store/capture-phone.mjs http://127.0.0.1:4173 light
node android/store/capture-phone.mjs http://127.0.0.1:4173 dark
node android/store/feature-graphic.mjs
```

Y para rehacer las imágenes nativas y el icono de Play si cambia la marca:
`python android/native-login/make_assets.py`.
