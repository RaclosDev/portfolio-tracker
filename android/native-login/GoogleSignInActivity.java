package es.raclos.cartera.twa;

import android.app.Activity;
import android.content.Intent;
import android.net.Uri;
import android.os.Bundle;
import android.os.CancellationSignal;
import android.util.Log;

import androidx.core.content.ContextCompat;
import androidx.credentials.Credential;
import androidx.credentials.CredentialManager;
import androidx.credentials.CredentialManagerCallback;
import androidx.credentials.CustomCredential;
import androidx.credentials.GetCredentialRequest;
import androidx.credentials.GetCredentialResponse;
import androidx.credentials.exceptions.GetCredentialCancellationException;
import androidx.credentials.exceptions.GetCredentialException;
import androidx.credentials.exceptions.GetCredentialUnsupportedException;
import androidx.credentials.exceptions.NoCredentialException;

import com.google.android.libraries.identity.googleid.GetSignInWithGoogleOption;
import com.google.android.libraries.identity.googleid.GoogleIdTokenCredential;

import java.util.regex.Pattern;

/**
 * «Continuar con Google» nativo: abre el selector de cuentas de Android (Credential Manager) y
 * devuelve el ID token a la web en el fragmento de la URL, que no llega a ningún servidor.
 *
 * <p>La web lo abre con
 * {@code intent://google?nonce=…&client=…&return=/ruta#Intent;scheme=cartera-app;…}. El token se
 * pide para el cliente OAuth de la web que manda ella ({@code client}, el mismo que da
 * {@code /api/auth/config}): su {@code aud} es el que ya acepta el backend. Lleva el nonce que generó
 * la web, que ella comprueba al recibirlo para no aceptar un token que no ha pedido. El token solo
 * vuelve a cartera.raclos.es, sea cual sea el cliente que se pida.
 *
 * <p>Si la persona cierra el selector, se vuelve a la app sin más. Si falla, la web recibe
 * {@code #google-error=…} y ofrece el botón de Google de la web.
 *
 * <p>Este archivo vive en {@code android/native-login/} del repositorio: {@code apply.mjs} lo copia
 * al proyecto que genera Bubblewrap.
 */
public class GoogleSignInActivity extends Activity {
    private static final String TAG = "CarteraGoogle";
    static final String ORIGIN = "https://cartera.raclos.es";
    private static final String HOST = "cartera.raclos.es";
    private static final Pattern NONCE = Pattern.compile("[A-Za-z0-9_-]{16,128}");
    private static final Pattern CLIENT_ID = Pattern.compile("[0-9]{6,20}-[a-z0-9]{8,64}\\.apps\\.googleusercontent\\.com");
    private static final int MAX_RETURN_LENGTH = 512;

    private final CancellationSignal cancellation = new CancellationSignal();
    private String returnPath = "/";
    private boolean finished;

    @Override
    protected void onCreate(Bundle savedInstanceState) {
        super.onCreate(savedInstanceState);
        Uri data = getIntent().getData();
        String nonce = data == null ? null : data.getQueryParameter("nonce");
        String clientId = data == null ? null : data.getQueryParameter("client");
        returnPath = safeReturnPath(data == null ? null : data.getQueryParameter("return"));
        if (nonce == null || !NONCE.matcher(nonce).matches()
                || clientId == null || !CLIENT_ID.matcher(clientId).matches()) {
            returnToWeb("google-error=failed");
            return;
        }

        GetSignInWithGoogleOption option = new GetSignInWithGoogleOption.Builder(clientId)
                .setNonce(nonce)
                .build();
        GetCredentialRequest request = new GetCredentialRequest.Builder()
                .addCredentialOption(option)
                .build();
        CredentialManager.create(this).getCredentialAsync(
                this,
                request,
                cancellation,
                ContextCompat.getMainExecutor(this),
                new CredentialManagerCallback<GetCredentialResponse, GetCredentialException>() {
                    @Override
                    public void onResult(GetCredentialResponse response) {
                        handleCredential(response.getCredential());
                    }

                    @Override
                    public void onError(GetCredentialException e) {
                        handleError(e);
                    }
                });
    }

    @Override
    protected void onDestroy() {
        cancellation.cancel();
        super.onDestroy();
    }

    private void handleCredential(Credential credential) {
        if (credential instanceof CustomCredential
                && GoogleIdTokenCredential.TYPE_GOOGLE_ID_TOKEN_CREDENTIAL.equals(credential.getType())) {
            try {
                String idToken = GoogleIdTokenCredential.createFrom(credential.getData()).getIdToken();
                returnToWeb("google-credential=" + Uri.encode(idToken));
                return;
            } catch (Exception e) {
                Log.w(TAG, "Credencial de Google no válida", e);
            }
        }
        returnToWeb("google-error=failed");
    }

    private void handleError(GetCredentialException e) {
        if (e instanceof GetCredentialCancellationException) {
            // Ha cerrado el selector: la pantalla de acceso sigue debajo, tal cual.
            close();
            return;
        }
        Log.w(TAG, "No se ha podido entrar con Google: " + e.getType(), e);
        boolean unavailable = e instanceof GetCredentialUnsupportedException
                || e instanceof NoCredentialException;
        returnToWeb(unavailable ? "google-error=unavailable" : "google-error=failed");
    }

    /** Reabre la app (la Trusted Web Activity) en la misma página, con el resultado en el fragmento. */
    private void returnToWeb(String fragment) {
        if (finished) return;
        Intent intent = new Intent(Intent.ACTION_VIEW, Uri.parse(ORIGIN + returnPath + "#" + fragment));
        intent.setClass(this, LauncherActivity.class);
        intent.addFlags(Intent.FLAG_ACTIVITY_NEW_TASK);
        startActivity(intent);
        close();
    }

    private void close() {
        finished = true;
        finish();
        overridePendingTransition(0, 0);
    }

    /** Solo rutas de cartera.raclos.es: «/algo?x=y», nunca «//otro.dominio» ni un fragmento propio. */
    static String safeReturnPath(String path) {
        if (path == null || path.length() > MAX_RETURN_LENGTH || !path.startsWith("/")
                || path.startsWith("//") || path.startsWith("/\\") || path.contains("#")) {
            return "/";
        }
        Uri uri = Uri.parse(ORIGIN + path);
        return "https".equals(uri.getScheme()) && HOST.equals(uri.getHost()) ? path : "/";
    }
}
