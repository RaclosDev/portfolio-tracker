package es.raclos.cartera.twa;

import android.app.PendingIntent;
import android.content.Intent;
import android.net.Uri;
import android.util.Log;

import androidx.core.app.NotificationCompat;
import androidx.core.app.NotificationManagerCompat;

import com.google.firebase.messaging.FirebaseMessagingService;
import com.google.firebase.messaging.RemoteMessage;

import org.json.JSONObject;

import java.io.OutputStream;
import java.net.HttpURLConnection;
import java.net.URL;
import java.nio.charset.StandardCharsets;
import java.util.regex.Pattern;

/**
 * Muestra los avisos que el servidor envía por Firebase Cloud Messaging. Llevan el mismo JSON que los
 * avisos web ({@code title}, {@code body}, {@code url} y {@code tag}), así que se pintan igual que en
 * {@code frontend/public/sw.js}.
 *
 * <p>También contesta a las consultas silenciosas del servidor ({@code estado}): la web quiere saber
 * si los avisos siguen activados al volver de los ajustes del móvil. La consulta trae también qué
 * cuenta tiene la sesión abierta ({@code cuenta}), para no enseñar avisos atrasados de la anterior.
 *
 * <p>Este archivo vive en {@code android/native-login/} del repositorio: {@code apply.mjs} lo copia
 * al proyecto que genera Bubblewrap.
 */
public class CarteraMessagingService extends FirebaseMessagingService {
    private static final String TAG = "CarteraAvisos";
    private static final Pattern PROBE = Pattern.compile(
            "^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$",
            Pattern.CASE_INSENSITIVE);
    private static final Pattern TAG_TEXT = Pattern.compile("[A-Za-z0-9_.:-]{1,64}");

    @Override
    public void onNewToken(String token) {
        NativePush.saveToken(this, token);
        // El servidor sigue enviando al de antes, que ya no llega: la web no se entera hasta que se vuelve a abrir la app.
        String previous = NativePush.previousToken(this);
        if (previous != null && post("/api/push/native-token",
                "{\"previous\":" + JSONObject.quote(previous) + ",\"token\":" + JSONObject.quote(token) + "}")) {
            NativePush.forgetPreviousToken(this);
        }
    }

    @Override
    public void onMessageReceived(RemoteMessage message) {
        String probe = message.getData().get("estado");
        if (probe != null) {
            if (PROBE.matcher(probe).matches()) {
                NativePush.saveAccount(this, message.getData().get("cuenta"), message.getSentTime());
                post("/api/push/native-state",
                        "{\"probe\":\"" + probe + "\",\"enabled\":" + NativePush.enabled(this) + "}");
            }
            return;
        }
        String raw = message.getData().get("payload");
        if (raw == null || !NativePush.enabled(this)) return;
        JSONObject data;
        try {
            data = new JSONObject(raw);
        } catch (Exception e) {
            Log.w(TAG, "Aviso con un formato que no se entiende");
            return;
        }

        if (NativePush.fromPreviousAccount(this, data.optString("accountId", ""), message.getSentTime())) return;

        NativePush.ensureChannel(this);
        String tag = data.optString("tag", "");
        if (!TAG_TEXT.matcher(tag).matches()) tag = "cartera";
        Intent open = new Intent(Intent.ACTION_VIEW,
                Uri.parse(NativePush.ORIGIN + GoogleSignInActivity.safeReturnPath(data.optString("url", "/"))));
        open.setClass(this, LauncherActivity.class);
        open.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        PendingIntent pending = PendingIntent.getActivity(this, tag.hashCode(), open,
                PendingIntent.FLAG_UPDATE_CURRENT | PendingIntent.FLAG_IMMUTABLE);

        String title = data.optString("title", "");
        String body = data.optString("body", "");
        NotificationCompat.Builder notification = new NotificationCompat.Builder(this, NativePush.CHANNEL_ID)
                .setSmallIcon(R.drawable.ic_notification_icon)
                .setContentTitle(title.isEmpty() ? "Portfolio Tracker" : title)
                .setContentText(body)
                .setStyle(new NotificationCompat.BigTextStyle().bigText(body))
                .setPriority(NotificationCompat.PRIORITY_HIGH)
                .setAutoCancel(true)
                .setContentIntent(pending);
        try {
            // El mismo tag sustituye al aviso anterior del mismo valor, como en la web.
            NotificationManagerCompat.from(this).notify(tag, 1, notification.build());
        } catch (SecurityException e) {
            Log.w(TAG, "Sin permiso para mostrar el aviso");
        }
    }

    /** Si el servidor lo ha aceptado. */
    private boolean post(String path, String json) {
        HttpURLConnection connection = null;
        try {
            connection = (HttpURLConnection) new URL(NativePush.ORIGIN + path).openConnection();
            connection.setConnectTimeout(5_000);
            connection.setReadTimeout(5_000);
            connection.setInstanceFollowRedirects(false);
            connection.setRequestMethod("POST");
            connection.setDoOutput(true);
            connection.setRequestProperty("Content-Type", "application/json");
            byte[] body = json.getBytes(StandardCharsets.UTF_8);
            try (OutputStream out = connection.getOutputStream()) {
                out.write(body);
            }
            int status = connection.getResponseCode();
            return status >= 200 && status < 300;
        } catch (Exception e) {
            Log.w(TAG, "No se pudo contestar al servidor");
            return false;
        } finally {
            if (connection != null) connection.disconnect();
        }
    }
}
