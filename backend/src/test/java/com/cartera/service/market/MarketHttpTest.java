package com.cartera.service.market;

import com.sun.net.httpserver.HttpExchange;
import com.sun.net.httpserver.HttpServer;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.json.JsonMapper;

import java.io.IOException;
import java.io.OutputStream;
import java.net.InetSocketAddress;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.Map;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.Executors;
import java.util.concurrent.TimeUnit;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.catchThrowableOfType;

/**
 * Las llamadas a las fuentes tienen fin y tope de tamaño. Contra un servidor local de verdad: lo que se comprueba es
 * hasta dónde llega el plazo del cliente HTTP de Java, y eso no se puede simular.
 */
class MarketHttpTest {

    private HttpServer server;
    private final HttpClient client = MarketHttp.newClient(false);
    /** Se suelta al acabar el test para que el servidor no se quede esperando. */
    private final CountDownLatch release = new CountDownLatch(1);
    private final CountDownLatch connectionClosed = new CountDownLatch(1);

    @BeforeEach
    void start() throws IOException {
        server = HttpServer.create(new InetSocketAddress("127.0.0.1", 0), 0);
        server.setExecutor(Executors.newCachedThreadPool());
        // Manda las cabeceras y el principio del cuerpo, y se queda a medias (como una fuente colgada).
        server.createContext("/a-medias", exchange -> {
            exchange.sendResponseHeaders(200, 1_000_000);
            OutputStream out = exchange.getResponseBody();
            try {
                out.write("{\"principio\":".getBytes(StandardCharsets.UTF_8));
                out.flush();
                // Sigue goteando para enterarse de si el cliente ha cerrado la conexión.
                for (int i = 0; i < 100 && !release.await(100, TimeUnit.MILLISECONDS); i++) {
                    out.write(' ');
                    out.flush();
                }
            } catch (IOException e) {
                connectionClosed.countDown();
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
            } finally {
                exchange.close();
            }
        });
        server.createContext("/bien", exchange -> send(exchange, 200, "{\"ok\":true,\"texto\":\"añil\"}", true));
        server.createContext("/grande-anunciado", exchange -> send(exchange, 200, "x".repeat(5_000), true));
        server.createContext("/grande-a-trozos", exchange -> send(exchange, 200, "x".repeat(5_000), false));
        server.createContext("/v10/finance/quoteSummary/500.PA", exchange ->
                send(exchange, 404, "{\"error\":\"No fundamentals data found for symbol: 500.PA\"}", true));
        server.createContext("/caida", exchange -> send(exchange, 503, "Service Unavailable", true));
        server.createContext("/limite", exchange -> send(exchange, 429, "Too Many Requests", true));
        server.start();
    }

    @AfterEach
    void stop() {
        release.countDown();
        server.stop(0);
    }

    private static void send(HttpExchange exchange, int status, String body, boolean withLength) throws IOException {
        byte[] bytes = body.getBytes(StandardCharsets.UTF_8);
        exchange.sendResponseHeaders(status, withLength ? bytes.length : 0); // 0: sin longitud, a trozos
        try (OutputStream out = exchange.getResponseBody()) {
            out.write(bytes);
        }
    }

    private HttpRequest get(String path) {
        return HttpRequest.newBuilder(URI.create("http://127.0.0.1:" + server.getAddress().getPort() + path))
                .timeout(Duration.ofMillis(500)).GET().build();
    }

    @Test
    void aBodyThatStallsFailsAtTheTotalDeadlineAndTheConnectionIsClosed() throws Exception {
        long start = System.nanoTime();

        MarketSourceException error = catchThrowableOfType(MarketSourceException.class,
                () -> MarketHttp.exchange(client, get("/a-medias"), Duration.ofMillis(800), 1_000_000));

        long tookMs = (System.nanoTime() - start) / 1_000_000;
        // El plazo de la petición (500 ms) ya había pasado con las cabeceras recibidas: quien corta es el plazo total.
        assertThat(tookMs).isBetween(700L, 4_000L);
        assertThat(error).hasMessageStartingWith("timeout en 127.0.0.1/a-medias");
        assertThat(error.unreachable()).isTrue();
        assertThat(MarketSourceException.isOutage(error)).isTrue();
        // Cancelar cierra la conexión: no se queda el cliente leyendo el cuerpo por detrás.
        assertThat(connectionClosed.await(5, TimeUnit.SECONDS)).isTrue();
    }

    @Test
    void aNormalResponseArrivesWhole() {
        HttpResponse<String> res = MarketHttp.exchange(client, get("/bien"), Duration.ofSeconds(5), 1_000);

        assertThat(res.statusCode()).isEqualTo(200);
        assertThat(res.body()).isEqualTo("{\"ok\":true,\"texto\":\"añil\"}");
    }

    @Test
    void aResponseOverTheLimitIsCutAndDoesNotCountAsAnOutage() {
        for (String path : new String[]{"/grande-anunciado", "/grande-a-trozos"}) {
            MarketSourceException error = catchThrowableOfType(MarketSourceException.class,
                    () -> MarketHttp.exchange(client, get(path), Duration.ofSeconds(5), 1_000));

            assertThat(error).as(path).hasMessage("Respuesta demasiado grande de 127.0.0.1" + path);
            assertThat(MarketSourceException.isOutage(error)).as(path).isFalse();
            assertThat(MarketSourceException.isRateLimit(error)).as(path).isFalse();
        }
        // Justo en el tope, entra.
        assertThat(MarketHttp.exchange(client, get("/grande-a-trozos"), Duration.ofSeconds(5), 5_000).body()).hasSize(5_000);
    }

    @Test
    void theStatusCodeDecidesNotTheText() {
        MarketHttp http = new MarketHttp(JsonMapper.builder().build());
        String base = "http://127.0.0.1:" + server.getAddress().getPort();

        // Un 404 de un símbolo que «parece un 500»: no es una caída de la fuente.
        MarketSourceException notFound = catchThrowableOfType(MarketSourceException.class,
                () -> http.getJson(client, base + "/v10/finance/quoteSummary/500.PA", Map.of()));
        assertThat(notFound.status()).isEqualTo(404);
        assertThat(notFound).hasMessageStartingWith("HTTP 404 en 127.0.0.1/v10/finance/quoteSummary/500.PA");
        assertThat(MarketSourceException.isOutage(notFound)).isFalse();
        assertThat(MarketSourceException.isRateLimit(notFound)).isFalse();

        MarketSourceException down = catchThrowableOfType(MarketSourceException.class,
                () -> http.getJson(client, base + "/caida", Map.of()));
        assertThat(down.status()).isEqualTo(503);
        assertThat(MarketSourceException.isOutage(down)).isTrue();

        MarketSourceException limited = catchThrowableOfType(MarketSourceException.class,
                () -> http.getJson(client, base + "/limite", Map.of()));
        assertThat(limited.status()).isEqualTo(429);
        assertThat(MarketSourceException.isRateLimit(limited)).isTrue();
        // Envuelto en otro error con un mensaje más claro, sigue contando lo que pasó.
        assertThat(MarketSourceException.isRateLimit(new MarketSourceException("Yahoo no da la credencial", limited))).isTrue();
    }

    @Test
    void anErrorThatIsNotFromASourceIsStillReadByItsText() {
        assertThat(MarketSourceException.isOutage(new IllegalStateException("Read timed out"))).isTrue();
        assertThat(MarketSourceException.isRateLimit(new IllegalStateException("Too Many Requests"))).isTrue();
        // Un fallo nuestro sin código ni corte de red (una ficha ilegible) no es una caída, diga lo que diga.
        assertThat(MarketSourceException.isOutage(new MarketSourceException("Yahoo: sin datos (500.PA)"))).isFalse();
    }
}
