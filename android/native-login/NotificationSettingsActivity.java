package es.raclos.cartera.twa;

import android.app.Activity;
import android.content.ActivityNotFoundException;
import android.content.Intent;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.provider.Settings;

/**
 * Abre los ajustes de notificaciones de la app en Android.
 *
 * <p>Cuando las notificaciones de la app están desactivadas, la web ya no puede volver a pedir el
 * permiso: solo se pueden activar desde los ajustes del sistema. La web abre esta pantalla con
 * {@code intent://avisos#Intent;scheme=cartera-app;…} y se cierra en cuanto lanza los ajustes; al
 * volver, la web comprueba el permiso de nuevo.
 *
 * <p>Este archivo vive en {@code android/native-login/} del repositorio: {@code apply.mjs} lo copia
 * al proyecto que genera Bubblewrap.
 */
public class NotificationSettingsActivity extends Activity {
    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        try {
            startActivity(notificationSettings());
        } catch (ActivityNotFoundException e) {
            // Algunas capas de fabricante no tienen la pantalla de notificaciones por app.
            startActivity(new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
                    Uri.fromParts("package", getPackageName(), null)));
        }
        finish();
        overridePendingTransition(0, 0);
    }

    private Intent notificationSettings() {
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.O) {
            return new Intent(Settings.ACTION_APP_NOTIFICATION_SETTINGS)
                    .putExtra(Settings.EXTRA_APP_PACKAGE, getPackageName());
        }
        return new Intent(Settings.ACTION_APPLICATION_DETAILS_SETTINGS,
                Uri.fromParts("package", getPackageName(), null));
    }
}
