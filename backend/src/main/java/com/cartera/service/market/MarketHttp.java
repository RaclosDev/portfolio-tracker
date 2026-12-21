package com.cartera.service.market;

import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Component;
import tools.jackson.core.JacksonException;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

import java.io.IOException;
import java.net.CookieManager;
import java.net.CookiePolicy;
import java.net.URI;
import java.net.URLEncoder;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.net.http.HttpTimeoutException;
import java.nio.ByteBuffer;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.CompletionStage;
import java.util.concurrent.ExecutionException;
import java.util.concurrent.Flow;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;

/** Peticiones HTTP a las fuentes de mercado: JSON o texto, con tiempo máximo y errores que dicen el código. */
@Component
@RequiredArgsConstructor
public class MarketHttp {

    /** Algunas fuentes solo atienden a navegadores (Yahoo niega la credencial a otros clientes). */
    public static final String BROWSER_UA =
            "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/142.0.0.0 Safari/537.36";
    public static final Duration TIMEOUT = Duration.ofSeconds(8);
    /**
     * Plazo de la llamada entera, cuerpo incluido. El {@link #TIMEOUT} de la petición solo cuenta hasta que llegan las
     * cabeceras (comprobado en Java 21 y 25): una fuente que las manda y se queda a medias con el cuerpo dejaba el hilo
     * esperando para siempre, y si era el de los avisos nadie recibía ninguno hasta reiniciar. Va holgado sobre los
     * 8 s de las cabeceras: lo que tarda de más una respuesta grande no es una caída, y un plazo corto pausaría la
     * fuente para todos.
     */
    public static final Duration TOTAL_TIMEOUT = Duration.ofSeconds(20);
    /**
     * Tope del cuerpo de una respuesta. La mayor medida (toda la historia diaria del S&P 500 en Yahoo, desde 1927)
     * ocupa 2,7 MB; una página de 5.000 velas de Financial Hub, 0,6 MB; una de 500 posiciones, 0,15 MB. Sin tope, una
     * respuesta desmedida se cargaba entera en un proceso de 512 MB.
     */
    public static final long MAX_BODY_BYTES = 8L * 1024 * 1024;

    private final JsonMapper json;
    private final HttpClient shared = newClient(false);

    /** Cliente propio de una fuente; con cookies si la fuente las exige. */
    public static HttpClient newClient(boolean cookies) {
        HttpClient.Builder builder = HttpClient.newBuilder()
                .connectTimeout(TIMEOUT)
                .followRedirects(HttpClient.Redirect.NORMAL);
        if (cookies) builder.cookieHandler(new CookieManager(null, CookiePolicy.ACCEPT_ALL));
        return builder.build();
    }

    public static String enc(String s) {
        return URLEncoder.encode(s, StandardCharsets.UTF_8).replace("+", "%20");
    }

    public JsonNode getJson(String url) {
        return getJson(shared, url, Map.of());
    }

    public JsonNode getJson(HttpClient client, String url, Map<String, String> headers) {
        return parse(url, send(client, request(url, headers).GET().build()));
    }

    public JsonNode postJson(String url, Object body, Map<String, String> headers) {
        HttpRequest.Builder r = request(url, headers).header("Content-Type", "application/json")
                .POST(HttpRequest.BodyPublishers.ofString(json.writeValueAsString(body)));
        return parse(url, send(shared, r.build()));
    }

    public String getText(String url, Map<String, String> headers) {
        return getText(shared, url, headers);
    }

    public String getText(HttpClient client, String url, Map<String, String> headers) {
        return send(client, request(url, headers).GET().build()).body();
    }

    public JsonNode readTree(String text) {
        return json.readTree(text);
    }

    public JsonMapper mapper() {
        return json;
    }

    private static HttpRequest.Builder request(String url, Map<String, String> headers) {
        HttpRequest.Builder r = HttpRequest.newBuilder(URI.create(url)).timeout(TIMEOUT)
                .header("User-Agent", BROWSER_UA).header("Accept", "application/json, text/plain, */*");
        headers.forEach(r::setHeader);
        return r;
    }

    /** Sin redirecciones: una ficha que redirige es que ya no existe (o que la fuente ha cambiado). */
    public static HttpClient noRedirectClient() {
        return HttpClient.newBuilder().connectTimeout(TIMEOUT).followRedirects(HttpClient.Redirect.NEVER).build();
    }

    /** Respuesta tal cual, sin convertir los códigos de error en excepción (sí los fallos de red). */
    public HttpResponse<String> raw(HttpClient client, String url, Map<String, String> headers) {
        return exchange(client, request(url, headers).GET().build());
    }

    /** Lanza el error con el código si la respuesta no es 2xx. */
    public static void requireOk(HttpResponse<String> res) {
        if (res.statusCode() / 100 == 2) return;
        String where = res.uri().getHost() + res.uri().getPath();
        String body = res.body() == null ? "" : res.body().replaceAll("\\s+", " ").trim();
        // El código va en su campo (lo que decide si se pausa la fuente); el mensaje, con la ruta y un trozo de la
        // respuesta, es para el diagnóstico.
        throw MarketSourceException.http(res.statusCode(), "HTTP " + res.statusCode() + " en " + where
                + (body.isEmpty() || res.statusCode() < 400 ? "" : ": " + body.substring(0, Math.min(160, body.length()))));
    }

    private static HttpResponse<String> exchange(HttpClient client, HttpRequest request) {
        return exchange(client, request, TOTAL_TIMEOUT, MAX_BODY_BYTES);
    }

    /**
     * La llamada con plazo total y tope de tamaño. {@code send} es por dentro {@code sendAsync().get()}, así que los
     * hilos son los mismos; la diferencia es que aquí la espera tiene fin y, al agotarse, se cancela la llamada (eso
     * cierra la conexión: sin cancelar, el cliente seguiría leyendo el cuerpo por detrás).
     */
    static HttpResponse<String> exchange(HttpClient client, HttpRequest request, Duration total, long maxBytes) {
        String where = request.uri().getHost() + request.uri().getPath();
        CompletableFuture<HttpResponse<String>> call = client.sendAsync(request, limitedText(maxBytes));
        try {
            return call.get(total.toMillis(), TimeUnit.MILLISECONDS);
        } catch (TimeoutException e) {
            call.cancel(true);
            throw MarketSourceException.unreachable("timeout en " + where, e);
        } catch (ExecutionException e) {
            Throwable cause = e.getCause() != null ? e.getCause() : e;
            if (cause instanceof BodyTooLargeException) {
                // No es una caída de la fuente: es esa respuesta. No pausa las demás consultas.
                throw new MarketSourceException("Respuesta demasiado grande de " + where, cause);
            }
            if (cause instanceof HttpTimeoutException) throw MarketSourceException.unreachable("timeout en " + where, cause);
            throw MarketSourceException.unreachable("ECONN " + where + ": " + cause.getMessage(), cause);
        } catch (InterruptedException e) {
            call.cancel(true);
            Thread.currentThread().interrupt();
            throw new MarketSourceException("Consulta interrumpida a " + where, e);
        }
    }

    /** La respuesta pasa de {@link #MAX_BODY_BYTES}. */
    static final class BodyTooLargeException extends IOException {
        BodyTooLargeException(long maxBytes) {
            super("la respuesta pasa de " + maxBytes + " bytes");
        }
    }

    /**
     * Como {@code BodyHandlers.ofString(UTF_8)}, pero deja de leer en cuanto la respuesta pasa del tope (o lo anuncia
     * en {@code Content-Length}). {@code BodyHandlers.limiting} hace lo mismo desde Java 24; se compila con 21.
     */
    static HttpResponse.BodyHandler<String> limitedText(long maxBytes) {
        return info -> new LimitedText(maxBytes,
                info.headers().firstValueAsLong("Content-Length").orElse(-1) > maxBytes);
    }

    private static final class LimitedText implements HttpResponse.BodySubscriber<String> {

        private final long maxBytes;
        private final boolean declaredTooLarge;
        private final CompletableFuture<String> body = new CompletableFuture<>();
        private final List<ByteBuffer> received = new ArrayList<>();
        private Flow.Subscription subscription;
        private long size;

        LimitedText(long maxBytes, boolean declaredTooLarge) {
            this.maxBytes = maxBytes;
            this.declaredTooLarge = declaredTooLarge;
        }

        @Override
        public CompletionStage<String> getBody() {
            return body;
        }

        @Override
        public void onSubscribe(Flow.Subscription s) {
            if (subscription != null) {
                s.cancel();
                return;
            }
            subscription = s;
            if (declaredTooLarge) tooLarge();
            else s.request(Long.MAX_VALUE);
        }

        @Override
        public void onNext(List<ByteBuffer> items) {
            if (body.isDone()) return;
            for (ByteBuffer b : items) size += b.remaining();
            if (size > maxBytes) {
                tooLarge();
                return;
            }
            received.addAll(items);
        }

        @Override
        public void onError(Throwable error) {
            received.clear();
            body.completeExceptionally(error);
        }

        @Override
        public void onComplete() {
            if (body.isDone()) return;
            byte[] all = new byte[(int) size];
            int at = 0;
            for (ByteBuffer b : received) {
                int n = b.remaining();
                b.get(all, at, n);
                at += n;
            }
            received.clear();
            body.complete(new String(all, StandardCharsets.UTF_8));
        }

        private void tooLarge() {
            subscription.cancel();
            received.clear();
            body.completeExceptionally(new BodyTooLargeException(maxBytes));
        }
    }

    private static HttpResponse<String> send(HttpClient client, HttpRequest request) {
        HttpResponse<String> res = exchange(client, request);
        if (res.statusCode() >= 400) requireOk(res);
        return res;
    }

    private JsonNode parse(String url, HttpResponse<String> res) {
        try {
            return json.readTree(res.body());
        } catch (JacksonException e) {
            throw new MarketSourceException("Respuesta no válida de " + URI.create(url).getHost(), e);
        }
    }
}
