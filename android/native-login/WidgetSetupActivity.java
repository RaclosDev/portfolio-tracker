package es.raclos.cartera.twa;

import android.app.Activity;
import android.appwidget.AppWidgetManager;
import android.content.ComponentName;
import android.net.Uri;
import android.os.Build;
import android.os.Bundle;
import android.widget.Toast;

import java.util.regex.Pattern;

/**
 * Conecta el widget con la cuenta abierta en la web y ofrece ponerlo en la pantalla de inicio. La web la abre desde
 * Ajustes con {@code intent://widget?token=…#Intent;scheme=cartera-app;package=…;end}.
 *
 * <p>Al cerrar la sesión la abre con {@code desconectar=1}, y el widget deja de enseñar la cartera al momento.
 *
 * <p>Cualquier página puede abrirla con otro permiso: lo peor que consigue es que el widget enseñe la cartera de quien
 * lo mandó, o que se quede sin conectar. Desde aquí no sale nada de este móvil.
 *
 * <p>Este archivo vive en {@code android/native-login/} del repositorio: {@code apply.mjs} lo copia
 * al proyecto que genera Bubblewrap.
 */
public class WidgetSetupActivity extends Activity {
    private static final Pattern TOKEN = Pattern.compile("[A-Za-z0-9_-]{43}");

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        Uri data = getIntent().getData();
        String token = data == null ? null : data.getQueryParameter("token");
        if (savedInstanceState == null && token != null && TOKEN.matcher(token).matches()) {
            CarteraWidget.connect(this, token);
            if (CarteraWidget.ids(this).length > 0) {
                CarteraWidget.requestRefresh(this);
                Toast.makeText(this, R.string.widget_connected, Toast.LENGTH_LONG).show();
            } else if (!pin()) {
                Toast.makeText(this, R.string.widget_add_by_hand, Toast.LENGTH_LONG).show();
            }
        } else if (savedInstanceState == null && data != null && "1".equals(data.getQueryParameter("desconectar"))) {
            CarteraWidget.disconnect(this);
        }
        finish();
        overridePendingTransition(0, 0);
    }

    /** Android 8 o superior, si el lanzador lo admite: enseña el diálogo para añadirlo. */
    private boolean pin() {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return false;
        AppWidgetManager manager = AppWidgetManager.getInstance(this);
        return manager.isRequestPinAppWidgetSupported()
                && manager.requestPinAppWidget(new ComponentName(this, CarteraWidget.class), null, null);
    }
}
