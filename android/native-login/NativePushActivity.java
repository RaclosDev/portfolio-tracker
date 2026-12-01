package es.raclos.cartera.twa;

import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.os.SystemClock;
import android.provider.Settings;

/**
 * Activa los avisos desde la web (el aviso de la lista o Ajustes → Notificaciones): muestra el diálogo de permiso de
 * Android si todavía se puede o, si no, abre los ajustes de notificaciones de la app. Después vuelve
 * a la web, en la ruta desde la que se llamó, a través de {@link LauncherActivity}, que pone en la
 * URL el estado de los avisos y el token (ver {@link NativePush}).
 *
 * <p>La web la abre con
 * {@code intent://avisos-nativos?return=/ruta#Intent;scheme=cartera-app;package=…;end}.
 *
 * <p>Este archivo vive en {@code android/native-login/} del repositorio: {@code apply.mjs} lo copia
 * al proyecto que genera Bubblewrap.
 */
public class NativePushActivity extends Activity {
    private static final int PERMISSION_REQUEST = 42;
    private static final long TOKEN_WAIT_MS = 5_000;
    /** Una respuesta más rápida que esto no la ha dado la persona: Android ya no muestra el diálogo. */
    private static final long AUTOMATIC_ANSWER_MS = 400;

    private String returnPath = "/";
    private boolean inSettings;
    private boolean leftForSettings;
    private boolean finished;
    private long askedAt;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        Uri data = getIntent().getData();
        returnPath = GoogleSignInActivity.safeReturnPath(data == null ? null : data.getQueryParameter("return"));
        if (savedInstanceState != null) {
            inSettings = savedInstanceState.getBoolean("inSettings");
            leftForSettings = savedInstanceState.getBoolean("leftForSettings");
            returnPath = savedInstanceState.getString("returnPath", returnPath);
            return;
        }
        if (NativePush.enabled(this)) {
            returnWhenTokenReady();
        } else if (NativePush.canRequest(this)) {
            askedAt = SystemClock.elapsedRealtime();
            NativePush.requestPermission(this, PERMISSION_REQUEST);
        } else {
            openSettings();
        }
    }

    @Override
    public void onRequestPermissionsResult(int requestCode, String[] permissions, int[] grantResults) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults);
        if (requestCode != PERMISSION_REQUEST) return;
        if (NativePush.enabled(this)) {
            returnWhenTokenReady();
        } else if (SystemClock.elapsedRealtime() - askedAt < AUTOMATIC_ANSWER_MS) {
            // Android lo ha denegado sin preguntar: solo queda activarlas en los ajustes.
            openSettings();
        } else {
            returnToWeb();
        }
    }

    private void openSettings() {
        inSettings = true;
        try {
            Intent intent = Build.VERSION.SDK_INT >= Build.VERSION_CODES.O
                    ? new Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS)
                            .putExtra(Settings.EXTRA_APP_PACKAGE, getPackageName())
                    : new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
                            Uri.fromParts("package", getPackageName(), null));
            startActivity(intent);
        } catch (ActivityNotFoundException e) {
            try {
                startActivity(new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
                        Uri.fromParts("package", getPackageName(), null)));
            } catch (ActivityNotFoundException ignored) {
                returnToWeb();
            }
        }
    }

    @Override
    protected void onStop() {
        super.onStop();
        if (inSettings) leftForSettings = true;
    }

    @Override
    protected void onResume() {
        super.onResume();
        if (!inSettings || !leftForSettings) return;
        inSettings = false;
        if (NativePush.enabled(this)) returnWhenTokenReady();
        else returnToWeb();
    }

    @Override
    protected void onSaveInstanceState(Bundle state) {
        super.onSaveInstanceState(state);
        state.putBoolean("inSettings", inSettings);
        state.putBoolean("leftForSettings", leftForSettings);
        state.putString("returnPath", returnPath);
    }

    private void returnWhenTokenReady() {
        NativePush.fetchToken(this, TOKEN_WAIT_MS, this::returnToWeb);
    }

    /** Reabre la web en la ruta de vuelta; LauncherActivity le añade el estado y el token. */
    private void returnToWeb() {
        if (finished) return;
        finished = true;
        Intent intent = new Intent(Intent.ACTION_VIEW, Uri.parse(NativePush.ORIGIN + returnPath));
        intent.setClass(this, LauncherActivity.class);
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        startActivity(intent);
        finish();
        overridePendingTransition(0, 0);
    }
}
