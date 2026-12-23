package es.raclos.cartera.twa;

import android.Manifest;
import android.app.Activity;
import android.app.NotificationChannel;
import android.app.NotificationManager;
import android.content.Context;
import android.content.SharedPreferences;
import android.net.Uri;
import android.os.Build;
import android.os.Handler;
import android.os.Looper;
import android.util.Log;

import androidx.core.app.NotificationManagerCompat;

import com.google.firebase.FirebaseApp;
import com.google.firebase.messaging.FirebaseMessaging;

/**
 * Avisos nativos de la app: el permiso de notificaciones de Android y el token de Firebase Cloud
 * Messaging con el que el servidor envía los avisos a este móvil.
 *
 * <p>La web no puede preguntarle nada a la app: se lo cuenta la app en la URL cada vez que la abre
 * (ver {@link #decorate}): {@code ?avisos=si|no|preguntar} y {@code #avisos-token=<token>}. La web
 * solo se fía del token si la carga viene de la app (referrer {@code android-app://…}), y la app
 * borra cualquier valor de esos parámetros que traiga un enlace antes de poner los suyos.
 *
 * <p>Si la app se ha compilado sin {@code google-services.json} (Firebase no está), no cuenta nada y
 * la web sigue con los avisos de Chrome.
 *
 * <p>Este archivo vive en {@code android/native-login/} del repositorio: {@code apply.mjs} lo copia
 * al proyecto que genera Bubblewrap.
 */
final class NativePush {
    static final String ORIGIN = GoogleSignInActivity.ORIGIN;
    static final String CHANNEL_ID = "avisos";
    private static final String TAG = "CarteraAvisos";
    private static final String PREFS = "cartera-avisos";
    private static final String KEY_TOKEN = "token";
    /** El token con el que el servidor conoce este móvil, si Firebase lo ha cambiado y aún no se le ha dicho. */
    private static final String KEY_PREVIOUS = "token-anterior";
    private static final String KEY_ASKED = "permiso-pedido";
    private static final String KEY_ACCOUNT = "cuenta";
    private static final String KEY_ACCOUNT_AT = "cuenta-desde";
    private static final String STATE_PARAM = "avisos";
    private static final String TOKEN_FRAGMENT = "avisos-token=";

    private NativePush() {}

    private static SharedPreferences prefs(Context context) {
        return context.getSharedPreferences(PREFS, Context.MODE_PRIVATE);
    }

    static boolean enabled(Context context) {
        return NotificationManagerCompat.from(context).areNotificationsEnabled();
    }

    /** Android 13+ pide el permiso; antes las notificaciones vienen activadas de serie. */
    static boolean canRequest(Activity activity) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.TIRAMISU || enabled(activity)) return false;
        return !prefs(activity).getBoolean(KEY_ASKED, false)
                || activity.shouldShowRequestPermissionRationale(Manifest.permission.POST_NOTIFICATIONS);
    }

    /** Al abrir la app por primera vez se pide el permiso, como en cualquier app nativa. */
    static boolean shouldAskOnLaunch(Context context) {
        return Build.VERSION.SDK_INT >= Build.VERSION_CODES.TIRAMISU
                && !enabled(context)
                && !prefs(context).getBoolean(KEY_ASKED, false);
    }

    static void requestPermission(Activity activity, int requestCode) {
        prefs(activity).edit().putBoolean(KEY_ASKED, true).apply();
        activity.requestPermissions(new String[]{Manifest.permission.POST_NOTIFICATIONS}, requestCode);
    }

    /** si: activadas; preguntar: se puede mostrar el diálogo de Android; no: solo en los ajustes. */
    static String state(Activity activity) {
        if (enabled(activity)) return "si";
        return canRequest(activity) ? "preguntar" : "no";
    }

    static String token(Context context) {
        return prefs(context).getString(KEY_TOKEN, null);
    }

    static synchronized void saveToken(Context context, String token) {
        if (token == null || token.isEmpty()) return;
        String before = token(context);
        SharedPreferences.Editor edit = prefs(context).edit().putString(KEY_TOKEN, token);
        if (before != null && !before.equals(token) && previousToken(context) == null) edit.putString(KEY_PREVIOUS, before);
        edit.apply();
    }

    static String previousToken(Context context) {
        return prefs(context).getString(KEY_PREVIOUS, null);
    }

    static void forgetPreviousToken(Context context) {
        prefs(context).edit().remove(KEY_PREVIOUS).apply();
    }

    /**
     * La cuenta con la sesión abierta en la web, que llega con la consulta silenciosa del servidor.
     * {@code sentTime} es la hora de envío de ese mensaje: los mensajes pueden llegar desordenados.
     */
    static void saveAccount(Context context, String account, long sentTime) {
        if (account == null || account.isEmpty()) return;
        if (sentTime < prefs(context).getLong(KEY_ACCOUNT_AT, 0)) return;
        prefs(context).edit().putString(KEY_ACCOUNT, account).putLong(KEY_ACCOUNT_AT, sentTime).apply();
    }

    /**
     * Si un aviso es de la cuenta anterior de este móvil: se envió antes de saber que hay otra abierta y llega tarde
     * (el móvil estaba apagado o sin red). Uno de otra cuenta enviado después no lo es: el servidor solo envía a la
     * cuenta que tiene registrado el móvil, así que la app aún no se ha enterado del cambio. Sin cuenta conocida o en
     * un aviso sin cuenta, se enseña.
     */
    static boolean fromPreviousAccount(Context context, String account, long sentTime) {
        String current = prefs(context).getString(KEY_ACCOUNT, null);
        return current != null && account != null && !account.isEmpty() && !current.equals(account)
                && sentTime < prefs(context).getLong(KEY_ACCOUNT_AT, 0);
    }

    static boolean firebaseReady(Context context) {
        return !FirebaseApp.getApps(context).isEmpty();
    }

    /** Si falta el token y se puede pedir: hay que esperarlo antes de abrir la web. */
    static boolean needsToken(Context context) {
        return enabled(context) && token(context) == null && firebaseReady(context);
    }

    /**
     * Pide el token a Firebase y llama a {@code done} en el hilo principal al tenerlo, al fallar o
     * a los {@code timeoutMs}, lo que llegue antes.
     */
    static void fetchToken(Context context, long timeoutMs, Runnable done) {
        Context app = context.getApplicationContext();
        Handler main = new Handler(Looper.getMainLooper());
        boolean[] called = {false};
        Runnable finish = () -> {
            if (called[0]) return;
            called[0] = true;
            done.run();
        };
        if (!firebaseReady(app)) {
            main.post(finish);
            return;
        }
        main.postDelayed(finish, timeoutMs);
        try {
            FirebaseMessaging.getInstance().getToken().addOnCompleteListener(task -> {
                if (task.isSuccessful()) saveToken(app, task.getResult());
                else Log.w(TAG, "Firebase no ha dado el token", task.getException());
                main.post(finish);
            });
        } catch (RuntimeException e) {
            Log.w(TAG, "Firebase no está disponible", e);
            main.post(finish);
        }
    }

    /** Pide el token en segundo plano, para la próxima vez que se abra la web. */
    static void refreshToken(Context context) {
        if (enabled(context) && firebaseReady(context)) fetchToken(context, 30_000, () -> { });
    }

    static void ensureChannel(Context context) {
        if (Build.VERSION.SDK_INT < Build.VERSION_CODES.O) return;
        NotificationManager manager = context.getSystemService(NotificationManager.class);
        if (manager == null || manager.getNotificationChannel(CHANNEL_ID) != null) return;
        NotificationChannel channel = new NotificationChannel(
                CHANNEL_ID, "Avisos de precio", NotificationManager.IMPORTANCE_HIGH);
        channel.setDescription("Valores en zona de compra, órdenes y el resumen diario");
        manager.createNotificationChannel(channel);
    }

    /**
     * La URL con la que se abre la web: sin los valores de avisos que traiga un enlace y, si la app
     * trae Firebase, con los de este móvil. El token va en el fragmento, que no llega a ningún
     * servidor, y solo si la URL no trae ya uno (la vuelta del acceso con Google lo usa).
     */
    static Uri decorate(Activity activity, Uri uri) {
        if (uri == null || !"https".equals(uri.getScheme()) || !"cartera.raclos.es".equals(uri.getHost())) {
            return uri;
        }
        Uri.Builder builder = uri.buildUpon().clearQuery();
        for (String name : uri.getQueryParameterNames()) {
            if (STATE_PARAM.equals(name)) continue;
            for (String value : uri.getQueryParameters(name)) builder.appendQueryParameter(name, value);
        }
        String fragment = uri.getEncodedFragment();
        if (fragment != null && fragment.startsWith(TOKEN_FRAGMENT)) fragment = null;
        if (firebaseReady(activity)) {
            builder.appendQueryParameter(STATE_PARAM, state(activity));
            String token = enabled(activity) ? token(activity) : null;
            if (fragment == null && token != null) fragment = TOKEN_FRAGMENT + token;
        }
        // Sin codificar: la web busca «#avisos-token=…» tal cual.
        builder.encodedFragment(fragment);
        return builder.build();
    }
}
