package es.raclos.cartera.twa;

import android.net.Uri;
import android.os.Bundle;

/**
 * Arranque de la app: sustituye al {@code LauncherActivity} que genera Bubblewrap.
 *
 * <p>Además de abrir la web (la Trusted Web Activity), pide el permiso de notificaciones la primera
 * vez, como cualquier app nativa, y espera un momento al token de Firebase si aún no lo tiene. Así
 * la web recibe en la URL el estado real de los avisos de este móvil (ver {@link NativePush}).
 *
 * <p>Este archivo vive en {@code android/native-login/} del repositorio: {@code apply.mjs} lo copia
 * al proyecto que genera Bubblewrap, encima del suyo.
 */
public class LauncherActivity extends com.google.androidbrowserhelper.trusted.LauncherActivity {
    private static final int PERMISSION_REQUEST = 41;
    private static final long TOKEN_WAIT_MS = 3_000;

    private Boolean askOnLaunch;
    private boolean waiting;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        NativePush.ensureChannel(this);
        if (isFinishing()) return;
        if (savedInstanceState != null || shouldLaunchImmediately()) {
            NativePush.refreshToken(this);
            return;
        }
        waiting = true;
        if (askOnLaunch()) {
            NativePush.requestPermission(this, PERMISSION_REQUEST);
        } else {
            NativePush.fetchToken(this, TOKEN_WAIT_MS, this::launchOnce);
        }
    }

    private boolean askOnLaunch() {
        if (askOnLaunch == null) askOnLaunch = NativePush.shouldAskOnLaunch(this);
        return askOnLaunch;
    }

    @Override
    protected boolean shouldLaunchImmediately() {
        return !askOnLaunch() && !NativePush.needsToken(this);
    }

    @Override
    public void onRequestPermissionsResult(int requestCode, String[] permissions, int[] grantResults) {
        super.onRequestPermissionsResult(requestCode, permissions, grantResults);
        if (requestCode != PERMISSION_REQUEST) return;
        if (NativePush.enabled(this)) {
            NativePush.fetchToken(this, TOKEN_WAIT_MS, this::launchOnce);
        } else {
            launchOnce();
        }
    }

    private void launchOnce() {
        if (!waiting || isFinishing()) return;
        waiting = false;
        launchTwa();
    }

    @Override
    protected Uri getLaunchingUrl() {
        return NativePush.decorate(this, super.getLaunchingUrl());
    }
}
