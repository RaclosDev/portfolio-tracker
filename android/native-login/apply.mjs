#!/usr/bin/env node
/**
 * Añade el código nativo de la app al proyecto que genera Bubblewrap.
 *
 * `bubblewrap update` rehace el proyecto Gradle a partir de twa-manifest.json y borra lo que no
 * sale de sus plantillas, así que hay que volver a aplicarlo después de cada `update`:
 *
 *   node native-login/apply.mjs
 *
 * - «Continuar con Google» nativo (GoogleSignInActivity.java, Credential Manager).
 * - Ajustes de notificaciones de la app (NotificationSettingsActivity.java).
 * - Avisos nativos por Firebase Cloud Messaging (NativePush*.java, CarteraMessagingService.java y un
 *   LauncherActivity.java propio). Usa android/google-services.json, que se descarga de la consola de
 *   Firebase y no se sube al repositorio. Sin él la app se compila igual y los avisos van por Chrome.
 * - Widget con el valor de la cartera (CarteraWidget.java y WidgetSetupActivity.java).
 * - Lo que no se copia a otro móvil con la copia de seguridad de Android (res/xml/cartera_backup*.xml).
 * - Pantalla de arranque con la marca en claro y oscuro, icono adaptativo y temático, e icono pequeño
 *   de las notificaciones (res/, que sale de make_assets.py).
 *
 * Se puede ejecutar varias veces: no duplica nada.
 */
import { copyFileSync, cpSync, existsSync, mkdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const app = join(here, '..', 'app');
const PACKAGE = 'es.raclos.cartera.twa';
const SCHEME = 'cartera-app';
const MARK = 'cartera-native';
const PUSH_MARK = 'cartera-native-push';
const WIDGET_MARK = 'cartera-widget';
const BACKUP_MARK = 'cartera_backup';
const MONO_MARK = 'cartera-monochrome';
/** Fondo de la app en modo oscuro (frontend/src/styles.css, --bg). */
const DARK_BACKGROUND = '#0B0E12';

const CREDENTIALS_VERSION = '1.5.0';
const GOOGLEID_VERSION = '1.1.1';
const FIREBASE_MESSAGING_VERSION = '24.1.2';

function fail(message) {
  console.error(`native-login: ${message}`);
  process.exit(1);
}

function patch(file, edit, mark = MARK) {
  const before = readFileSync(file, 'utf8');
  if (before.includes(mark)) return false;
  const after = edit(before);
  if (after === before) fail(`no se ha encontrado dónde tocar ${file}`);
  writeFileSync(file, after);
  return true;
}

// La web sabe qué versión de la app la abre por `version=` en la URL de inicio (aviso de versión
// nueva y versión anotada en la cuenta): tiene que ser el mismo número que el versionCode.
const twa = JSON.parse(readFileSync(join(here, '..', 'twa-manifest.json'), 'utf8'));
const startVersion = new URL(twa.startUrl, 'https://cartera.raclos.es').searchParams.get('version');
if (startVersion !== String(twa.appVersionCode)) {
  fail(
    `startUrl lleva version=${startVersion} y appVersionCode es ${twa.appVersionCode}: ` +
      'ponlos iguales en twa-manifest.json',
  );
}
if (twa.packageId !== PACKAGE) fail(`el paquete de twa-manifest.json no es ${PACKAGE}`);

if (!existsSync(join(app, 'build.gradle'))) {
  fail('no está el proyecto de Bubblewrap: ejecuta antes `bubblewrap update` en android/');
}

const javaDir = join(app, 'src', 'main', 'java', ...PACKAGE.split('.'));
// El LauncherActivity propio sustituye al que genera Bubblewrap.
for (const file of [
  'GoogleSignInActivity.java',
  'NotificationSettingsActivity.java',
  'NativePush.java',
  'NativePushActivity.java',
  'CarteraMessagingService.java',
  'LauncherActivity.java',
  'CarteraWidget.java',
  'WidgetSetupActivity.java',
]) {
  copyFileSync(join(here, file), join(javaDir, file));
}
copyFileSync(join(here, 'proguard-native-login.pro'), join(app, 'proguard-native-login.pro'));

const manifestFile = join(app, 'src', 'main', 'AndroidManifest.xml');
const intentFilter = (host) => `
            <intent-filter>
                <action android:name="android.intent.action.VIEW" />
                <category android:name="android.intent.category.DEFAULT" />
                <category android:name="android.intent.category.BROWSABLE" />
                <data android:scheme="${SCHEME}" android:host="${host}" />
            </intent-filter>`;

const manifest = patch(manifestFile, (xml) =>
  xml.replace(
    /(\s*)<\/application>/,
    `
        <!-- ${MARK}: pantallas nativas de la app (android/native-login). -->
        <activity android:name=".GoogleSignInActivity"
            android:exported="true"
            android:theme="@android:style/Theme.Translucent.NoTitleBar"
            android:configChanges="orientation|screenSize|screenLayout|smallestScreenSize|keyboardHidden|uiMode">${intentFilter('google')}
        </activity>
        <activity android:name=".NotificationSettingsActivity"
            android:exported="true"
            android:excludeFromRecents="true"
            android:noHistory="true"
            android:theme="@android:style/Theme.Translucent.NoTitleBar">${intentFilter('avisos')}
        </activity>
$1</application>`,
  ),
);

const pushManifest = patch(
  manifestFile,
  (xml) =>
    xml.replace(
      /(\s*)<\/application>/,
      `
        <!-- ${PUSH_MARK}: avisos nativos por Firebase Cloud Messaging (android/native-login). -->
        <activity android:name=".NativePushActivity"
            android:exported="true"
            android:excludeFromRecents="true"
            android:theme="@android:style/Theme.Translucent.NoTitleBar">${intentFilter('avisos-nativos')}
        </activity>
        <service android:name=".CarteraMessagingService"
            android:exported="false">
            <intent-filter>
                <action android:name="com.google.firebase.MESSAGING_EVENT" />
            </intent-filter>
        </service>
        <meta-data android:name="com.google.firebase.messaging.default_notification_icon"
            android:resource="@drawable/ic_notification_icon" />
        <meta-data android:name="com.google.firebase.messaging.default_notification_channel_id"
            android:value="avisos" />
$1</application>`,
    ),
  PUSH_MARK,
);

const widgetManifest = patch(
  manifestFile,
  (xml) =>
    xml.replace(
      /(\s*)<\/application>/,
      `
        <!-- ${WIDGET_MARK}: valor de la cartera en la pantalla de inicio (android/native-login). -->
        <activity android:name=".WidgetSetupActivity"
            android:exported="true"
            android:excludeFromRecents="true"
            android:noHistory="true"
            android:theme="@android:style/Theme.Translucent.NoTitleBar">${intentFilter('widget')}
        </activity>
        <receiver android:name=".CarteraWidget"
            android:exported="false"
            android:label="@string/widget_name">
            <intent-filter>
                <action android:name="android.appwidget.action.APPWIDGET_UPDATE" />
            </intent-filter>
            <meta-data android:name="android.appwidget.provider"
                android:resource="@xml/cartera_widget_info" />
        </receiver>
$1</application>`,
    ),
  WIDGET_MARK,
);

// La copia de seguridad de Android no se lleva a otro móvil lo que solo vale en este (res/xml/cartera_backup*.xml).
const backupManifest = patch(
  manifestFile,
  (xml) =>
    xml.replace(
      /<application\b/,
      `$&
        android:dataExtractionRules="@xml/${BACKUP_MARK}"
        android:fullBackupContent="@xml/${BACKUP_MARK}_android11"`,
    ),
  BACKUP_MARK,
);

// Imágenes de make_assets.py: arranque claro y oscuro, icono adaptativo, capa monocroma e icono de
// las notificaciones. Y el fondo del arranque en modo oscuro.
const res = join(app, 'src', 'main', 'res');
cpSync(join(here, 'res'), res, { recursive: true });
mkdirSync(join(res, 'values-night'), { recursive: true });
writeFileSync(
  join(res, 'values-night', 'cartera-colors.xml'),
  `<?xml version="1.0" encoding="utf-8"?>
<!-- ${MARK}: fondo de la pantalla de arranque en modo oscuro (android/native-login). -->
<resources>
    <color name="backgroundColor">${DARK_BACKGROUND}</color>
</resources>
`,
);
const monochrome = patch(
  join(res, 'mipmap-anydpi-v26', 'ic_launcher.xml'),
  (xml) =>
    xml.replace(
      /(\s*)<\/adaptive-icon>/,
      `
    <!-- ${MONO_MARK} -->
    <monochrome android:drawable="@mipmap/ic_launcher_monochrome" />$1</adaptive-icon>`,
    ),
  MONO_MARK,
);

const gradleFile = join(app, 'build.gradle');
const gradle = patch(gradleFile, (text) => {
  if (!/minifyEnabled true/.test(text) || !/androidbrowserhelper:androidbrowserhelper:/.test(text)) return text;
  return text
    .replace(/(minifyEnabled true)/, `$1\n            // ${MARK}\n            proguardFiles 'proguard-native-login.pro'`)
    .replace(
      /(implementation 'com\.google\.androidbrowserhelper:androidbrowserhelper:[^']+')/,
      `$1

    // ${MARK}: selector de cuentas de Google nativo y avisos por FCM (android/native-login).
    implementation 'androidx.credentials:credentials:${CREDENTIALS_VERSION}'
    implementation 'androidx.credentials:credentials-play-services-auth:${CREDENTIALS_VERSION}'
    implementation 'com.google.android.libraries.identity.googleid:googleid:${GOOGLEID_VERSION}'
    implementation 'com.google.firebase:firebase-messaging:${FIREBASE_MESSAGING_VERSION}'`,
    );
});

// Configuración de Firebase (lo que el plugin google-services sacaría del JSON). Sin ella, Firebase
// no arranca y la app deja los avisos a Chrome (ver NativePush.java).
const firebaseXml = join(res, 'values', 'cartera-firebase.xml');
const googleServicesFile = join(here, '..', 'google-services.json');
let firebase = false;
if (existsSync(googleServicesFile)) {
  const googleServices = JSON.parse(readFileSync(googleServicesFile, 'utf8'));
  const client = googleServices.client?.find(
    (c) => c.client_info?.android_client_info?.package_name === PACKAGE,
  );
  const values = {
    google_app_id: client?.client_info?.mobilesdk_app_id,
    gcm_defaultSenderId: googleServices.project_info?.project_number,
    google_api_key: client?.api_key?.[0]?.current_key,
    project_id: googleServices.project_info?.project_id,
    google_storage_bucket: googleServices.project_info?.storage_bucket,
  };
  for (const [name, value] of Object.entries(values)) {
    if (!value && name !== 'google_storage_bucket') fail(`google-services.json no trae ${name} para ${PACKAGE}`);
  }
  const escapeXml = (text) => String(text).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');
  writeFileSync(
    firebaseXml,
    `<?xml version="1.0" encoding="utf-8"?>
<!-- ${PUSH_MARK}: configuración de Firebase (android/google-services.json). -->
<resources>
${Object.entries(values)
  .filter(([, value]) => value)
  .map(([name, value]) => `    <string name="${name}" translatable="false">${escapeXml(value)}</string>`)
  .join('\n')}
</resources>
`,
  );
  firebase = true;
} else {
  rmSync(firebaseXml, { force: true });
  console.warn(
    'native-login: no está android/google-services.json: la app se compila sin avisos nativos (van por Chrome).',
  );
}

console.log(
  manifest || pushManifest || widgetManifest || backupManifest || monochrome || gradle
    ? `native-login: aplicado al proyecto de Bubblewrap${firebase ? ' (con Firebase)' : ''}.`
    : `native-login: ya estaba aplicado (Java, imágenes y Firebase copiados de nuevo${firebase ? '' : ', sin Firebase'}).`,
);
