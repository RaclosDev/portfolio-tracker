package es.raclos.cartera.twa;

import android.app.PendingIntent;
import android.appwidget.AppWidgetManager;
import android.appwidget.AppWidgetProvider;
import android.content.ComponentName;
import android.content.Context;
import android.content.Intent;
import android.content.SharedPreferences;
import android.net.Uri;
import android.os.Build;
import android.text.format.DateFormat;
import android.text.format.DateUtils;
import android.util.Log;
import android.view.View;
import android.widget.RemoteViews;

import org.json.JSONException;
import org.json.JSONObject;

import java.io.ByteArrayOutputStream;
import java.io.IOException;
import java.io.InputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.text.NumberFormat;
import java.util.Currency;
import java.util.Date;
import java.util.Locale;

/**
 * Widget con el valor de la cartera y su variación. Se pone al día cada media hora (lo mínimo que permite Android) y
 * al tocar la hora; tocar el resto abre la app.
 *
 * <p>La sesión de la web vive en Chrome y el widget no puede usarla: lee con un permiso propio, de solo lectura, que
 * le pasa la web ({@link WidgetSetupActivity}) y que deja de valer al cerrar la sesión.
 *
 * <p>Este archivo vive en {@code android/native-login/} del repositorio: {@code apply.mjs} lo copia
 * al proyecto que genera Bubblewrap.
 */
public class CarteraWidget extends AppWidgetProvider {
    private static final String TAG = "CarteraWidget";
    private static final String PREFS = "cartera-widget";
    private static final String KEY_TOKEN = "token";
    private static final String KEY_SUMMARY = "resumen";
    private static final String KEY_AT = "leido";
    private static final String ACTION_REFRESH = "es.raclos.cartera.twa.WIDGET_REFRESH";
    /** Android da unos diez segundos a un receptor: la consulta tiene que acabar antes. */
    private static final int CONNECT_TIMEOUT_MS = 3_000;
    private static final int READ_TIMEOUT_MS = 5_000;
    private static final int MAX_ANSWER_BYTES = 4_096;
    private static final Locale SPANISH = new Locale("es", "ES");

    private static SharedPreferences prefs(Context context) {
        return context.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    /** El permiso nuevo que manda la web. Lo leído con el anterior podía ser de otra cuenta: se tira. */
    static void connect(Context context, String token) {
        prefs(context).edit().clear().putString(KEY_TOKEN, token).apply();
    }

    /** Al cerrar la sesión en la web: deja de enseñar la cartera sin esperar a la próxima consulta. */
    static void disconnect(Context context) {
        prefs(context).edit().clear().apply();
        if (ids(context).length > 0) draw(context, false);
    }

    static void requestRefresh(Context context) {
        context.sendBroadcast(new Intent(context, CarteraWidget.class).setAction(ACTION_REFRESH));
    }

    static int[] ids(Context context) {
        return AppWidgetManager.getInstance(context).getAppWidgetIds(new ComponentName(context, CarteraWidget.class));
    }

    @Override
    public void onReceive(Context context, Intent intent) {
        if (ACTION_REFRESH.equals(intent.getAction())) refresh(context);
        else super.onReceive(context, intent);
    }

    @Override
    public void onUpdate(Context context, AppWidgetManager manager, int[] ids) {
        refresh(context);
    }

    private void refresh(Context context) {
        Context app = context.getApplicationContext();
        if (ids(app).length == 0) return;
        // Primero lo último leído: sin red el widget no se queda en blanco.
        draw(app, false);
        String token = prefs(app).getString(KEY_TOKEN, null);
        if (token == null) return;
        PendingResult pending = goAsync();
        new Thread(() -> {
            try {
                load(app, token);
                draw(app, false);
            } catch (IOException | JSONException | RuntimeException e) {
                Log.w(TAG, "El widget no se ha podido poner al día: " + e.getClass().getSimpleName());
                draw(app, true);
            } finally {
                pending.finish();
            }
        }, "cartera-widget").start();
    }

    private static void load(Context context, String token) throws IOException, JSONException {
        HttpURLConnection connection = (HttpURLConnection) new URL(NativePush.ORIGIN + "/api/widget").openConnection();
        try {
            connection.setConnectTimeout(CONNECT_TIMEOUT_MS);
            connection.setReadTimeout(READ_TIMEOUT_MS);
            connection.setInstanceFollowRedirects(false);
            connection.setUseCaches(false);
            connection.setRequestProperty("Accept", "application/json");
            connection.setRequestProperty("X-Widget-Token", token);
            int status = connection.getResponseCode();
            // Mientras se leía pueden haber conectado otra cuenta: su permiso no se toca.
            if (!token.equals(prefs(context).getString(KEY_TOKEN, null))) return;
            if (status == HttpURLConnection.HTTP_UNAUTHORIZED) {
                prefs(context).edit().clear().apply();
                return;
            }
            if (status != HttpURLConnection.HTTP_OK) throw new IOException("Respuesta " + status);
            String body = read(connection.getInputStream());
            new JSONObject(body);
            prefs(context).edit().putString(KEY_SUMMARY, body).putLong(KEY_AT, System.currentTimeMillis()).apply();
        } finally {
            connection.disconnect();
        }
    }

    private static String read(InputStream in) throws IOException {
        try (InputStream input = in; ByteArrayOutputStream out = new ByteArrayOutputStream()) {
            byte[] buffer = new byte[1024];
            for (int n = input.read(buffer); n >= 0; n = input.read(buffer)) {
                out.write(buffer, 0, n);
                if (out.size() > MAX_ANSWER_BYTES) throw new IOException("Respuesta demasiado larga");
            }
            return new String(out.toByteArray(), StandardCharsets.UTF_8);
        }
    }

    /** {@code failed}: la última consulta no ha podido leer nada nuevo. */
    private static void draw(Context context, boolean failed) {
        RemoteViews views = new RemoteViews(context.getPackageName(), R.layout.cartera_widget);
        views.setOnClickPendingIntent(R.id.widget_root, PendingIntent.getActivity(context, 0,
                new Intent(Intent.ACTION_VIEW, Uri.parse(NativePush.ORIGIN + "/cartera"))
                        .setClass(context, LauncherActivity.class).addFlags(Intent.FLAG_ACTIVITY_NEW_TASK),
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE));
        views.setOnClickPendingIntent(R.id.widget_time, PendingIntent.getBroadcast(context, 0,
                new Intent(context, CarteraWidget.class).setAction(ACTION_REFRESH),
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE));

        SharedPreferences prefs = prefs(context);
        String summary = prefs.getString(KEY_SUMMARY, null);
        if (prefs.getString(KEY_TOKEN, null) == null) {
            message(views, context.getString(R.string.widget_connect));
        } else if (summary == null) {
            message(views, context.getString(failed ? R.string.widget_failed : R.string.widget_loading));
        } else {
            try {
                fill(context, views, new JSONObject(summary), prefs.getLong(KEY_AT, 0), failed);
            } catch (JSONException e) {
                message(views, context.getString(R.string.widget_loading));
            }
        }
        AppWidgetManager.getInstance(context).updateAppWidget(new ComponentName(context, CarteraWidget.class), views);
    }

    private static void message(RemoteViews views, String text) {
        views.setTextViewText(R.id.widget_message, text);
        views.setViewVisibility(R.id.widget_message, View.VISIBLE);
        views.setViewVisibility(R.id.widget_data, View.GONE);
    }

    private static void fill(Context context, RemoteViews views, JSONObject s, long at, boolean failed) {
        if (s.isNull("valueEur")) {
            message(views, context.getString(R.string.widget_no_prices));
            return;
        }
        views.setViewVisibility(R.id.widget_message, View.GONE);
        views.setViewVisibility(R.id.widget_data, View.VISIBLE);
        views.setTextViewText(R.id.widget_value, euros(s.optDouble("valueEur"), false));
        double change = s.optDouble("changeEur", 0);
        String text = euros(change, true);
        if (!s.isNull("changePct")) {
            NumberFormat percent = NumberFormat.getPercentInstance(SPANISH);
            percent.setMinimumFractionDigits(2);
            percent.setMaximumFractionDigits(2);
            text += " (" + percent.format(Math.abs(s.optDouble("changePct"))) + ")";
        }
        views.setTextViewText(R.id.widget_change, text);
        int color = Math.abs(change) < 0.005 ? R.color.widget_muted : change > 0 ? R.color.widget_up : R.color.widget_down;
        // Como recurso (Android 12 o superior), el lanzador lo resuelve al pintar: al pasar a oscuro cambia con lo demás.
        if (Build.VERSION.SDK_INT >= Build.VERSION_CODES.S) views.setColor(R.id.widget_change, "setTextColor", color);
        else views.setTextColor(R.id.widget_change, context.getColor(color));
        // Lo leído ayer no es de hoy, aunque lo fuera al leerlo.
        boolean readToday = DateUtils.isToday(at);
        views.setTextViewText(R.id.widget_label, context.getString(
                readToday && s.optBoolean("today") ? R.string.widget_today : R.string.widget_last_session));
        Date read = new Date(at);
        String time = (readToday ? DateFormat.getTimeFormat(context) : DateFormat.getDateFormat(context)).format(read);
        views.setTextViewText(R.id.widget_time, (failed ? "\u26a0\ufe0e " : "\u21bb ") + time);
        // El lector de pantalla lee esto en vez del texto: tiene que llevar la hora.
        views.setContentDescription(R.id.widget_time, (failed ? context.getString(R.string.widget_failed) + " " : "")
                + context.getString(R.string.widget_refresh) + ", " + time);
    }

    private static String euros(double value, boolean signed) {
        NumberFormat format = NumberFormat.getCurrencyInstance(SPANISH);
        format.setCurrency(Currency.getInstance("EUR"));
        String text = format.format(Math.abs(value));
        if (value <= -0.005) return "\u2212" + text;
        return signed && value >= 0.005 ? "+" + text : text;
    }
}
