package com.cartera.service.market;

import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

import javax.net.ssl.SSLSession;
import java.io.IOException;
import java.io.InputStream;
import java.io.UncheckedIOException;
import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpHeaders;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.concurrent.CopyOnWriteArrayList;

/**
 * {@link MarketHttp} sin red para los tests de las fuentes: responde por trozo de URL con una respuesta grabada
 * (src/test/resources/mercado) o escrita en el test, y apunta las URL pedidas. Una URL sin respuesta es un fallo del
 * test (AssertionError, que no se traga ningún {@code catch (RuntimeException)} de las fuentes), no una petición real.
 */
public class FakeMarketHttp extends MarketHttp {

    private record Route(String urlPart, int status, String body) {
    }

    private final List<Route> routes = new CopyOnWriteArrayList<>();
    private final List<String> requested = new CopyOnWriteArrayList<>();
    private final List<Object> posted = new CopyOnWriteArrayList<>();

    public FakeMarketHttp() {
        super(JsonMapper.builder().build());
    }

    /** Contenido de una respuesta grabada en src/test/resources/mercado. */
    public static String fixture(String name) {
        try (InputStream in = FakeMarketHttp.class.getResourceAsStream("/mercado/" + name)) {
            if (in == null) throw new IllegalArgumentException("No existe la respuesta grabada " + name);
            return new String(in.readAllBytes(), StandardCharsets.UTF_8);
        } catch (IOException e) {
            throw new UncheckedIOException(e);
        }
    }

    /** Las URL que contienen {@code urlPart} reciben {@code status} y {@code body}. La última ruta añadida manda. */
    public FakeMarketHttp on(String urlPart, int status, String body) {
        routes.addFirst(new Route(urlPart, status, body));
        return this;
    }

    public FakeMarketHttp on(String urlPart, String body) {
        return on(urlPart, 200, body);
    }

    public FakeMarketHttp onFixture(String urlPart, String fixtureName) {
        return on(urlPart, 200, fixture(fixtureName));
    }

    public List<String> requested() {
        return List.copyOf(requested);
    }

    public long count(String urlPart) {
        return requested.stream().filter(u -> u.contains(urlPart)).count();
    }

    public List<Object> posted() {
        return List.copyOf(posted);
    }

    private HttpResponse<String> respond(String url) {
        requested.add(url);
        Route route = routes.stream().filter(r -> url.contains(r.urlPart())).findFirst()
                .orElseThrow(() -> new AssertionError("Petición sin respuesta grabada: " + url));
        return new Response(url, route.status(), route.body());
    }

    /** Como {@code send} de MarketHttp: los 4xx y 5xx son excepción con el código. */
    private HttpResponse<String> checked(String url) {
        HttpResponse<String> res = respond(url);
        if (res.statusCode() >= 400) requireOk(res);
        return res;
    }

    @Override
    public JsonNode getJson(HttpClient client, String url, Map<String, String> headers) {
        return readTree(checked(url).body());
    }

    @Override
    public JsonNode postJson(String url, Object body, Map<String, String> headers) {
        posted.add(body);
        return readTree(checked(url).body());
    }

    @Override
    public String getText(HttpClient client, String url, Map<String, String> headers) {
        return checked(url).body();
    }

    @Override
    public HttpResponse<String> raw(HttpClient client, String url, Map<String, String> headers) {
        return respond(url);
    }

    private record Response(String url, int statusCode, String body) implements HttpResponse<String> {

        @Override
        public HttpRequest request() {
            return HttpRequest.newBuilder(URI.create(url)).build();
        }

        @Override
        public Optional<HttpResponse<String>> previousResponse() {
            return Optional.empty();
        }

        @Override
        public HttpHeaders headers() {
            return HttpHeaders.of(Map.of(), (a, b) -> true);
        }

        @Override
        public Optional<SSLSession> sslSession() {
            return Optional.empty();
        }

        @Override
        public URI uri() {
            return URI.create(url);
        }

        @Override
        public HttpClient.Version version() {
            return HttpClient.Version.HTTP_1_1;
        }
    }
}
