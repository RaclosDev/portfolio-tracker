package com.cartera.config;

import org.junit.jupiter.api.Test;
import org.springframework.mock.env.MockEnvironment;
import org.springframework.mock.web.MockFilterChain;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.mock.web.MockHttpServletResponse;

import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * La IP del cliente es la que añade el proxy de confianza, no la que se inventa el cliente; los topes por IP de las
 * rutas anónimas y los topes por cuenta de la API con sesión.
 */
class RateLimitingFilterTest {

    private final JwtUtil jwt = new JwtUtil("clave-de-prueba-0123456789-abcdefghijklmnop", 15, new MockEnvironment());
    private final RateLimitingFilter filter = new RateLimitingFilter(true, 1, "", jwt);

    @Test
    void takesTheHopAddedByTheTrustedProxy() {
        MockHttpServletRequest req = new MockHttpServletRequest();
        req.setRemoteAddr("10.0.0.1");
        req.addHeader("X-Forwarded-For", "1.2.3.4, 203.0.113.7");
        assertThat(filter.clientIp(req)).isEqualTo("203.0.113.7");
    }

    @Test
    void spoofedHeadersOnSeveralLinesDoNotWin() {
        MockHttpServletRequest req = new MockHttpServletRequest();
        req.addHeader("X-Forwarded-For", "1.2.3.4");
        req.addHeader("X-Forwarded-For", "203.0.113.7");
        assertThat(filter.clientIp(req)).isEqualTo("203.0.113.7");
    }

    /** La forma real de Render: «visitante, Cloudflare, proxy interno», con la IP del visitante en CF-Connecting-IP. */
    private static MockHttpServletRequest throughCloudflare(String path, String visitor) {
        MockHttpServletRequest req = new MockHttpServletRequest("POST", path);
        req.setRemoteAddr("127.0.0.1");
        req.addHeader("X-Forwarded-For", visitor + ", 172.68.1.1, 10.17.0.2");
        req.addHeader("CF-Connecting-IP", visitor);
        return req;
    }

    @Test
    void inProductionTheVisitorIsTheOneCloudflareSees() throws Exception {
        RateLimitingFilter prod = new RateLimitingFilter(true, 1, "CF-Connecting-IP", jwt);
        assertThat(prod.clientIp(throughCloudflare("/", "203.0.113.7"))).isEqualTo("203.0.113.7");
        // Los intentos de un visitante no gastan el cupo de otro: antes los dos eran el proxy interno.
        for (int i = 0; i < 10; i++) assertThat(login(prod, "203.0.113.7")).isEqualTo(200);
        assertThat(login(prod, "203.0.113.7")).isEqualTo(429);
        assertThat(login(prod, "203.0.113.8")).isEqualTo(200);
    }

    private static int login(RateLimitingFilter filter, String visitor) throws Exception {
        MockHttpServletResponse res = new MockHttpServletResponse();
        filter.doFilter(throughCloudflare("/api/auth/password/login", visitor), res, new MockFilterChain());
        return res.getStatus();
    }

    @Test
    void withoutTheSettingTheCloudflareHeaderIsNotTrusted() {
        assertThat(filter.clientIp(throughCloudflare("/", "203.0.113.7"))).isEqualTo("10.17.0.2");
    }

    @Test
    void addressesOfTheSameIpv6NetworkShareTheLimit() {
        RateLimitingFilter prod = new RateLimitingFilter(true, 1, "CF-Connecting-IP", jwt);
        String one = prod.clientIp(throughCloudflare("/", "2001:db8:1:2::1"));
        assertThat(prod.clientIp(throughCloudflare("/", "2001:db8:1:2:ffff::9"))).isEqualTo(one);
        assertThat(prod.clientIp(throughCloudflare("/", "2001:db8:1:3::1"))).isNotEqualTo(one);
        assertThat(prod.clientIp(throughCloudflare("/", "no:es:una:ip"))).isEqualTo("no:es:una:ip");
    }

    @Test
    void logosAreLimitedPerIpAndNothingElseIsTouched() throws Exception {
        for (int i = 0; i < RateLimitingFilter.MAX_LOGOS_PER_MINUTE; i++) {
            assertThat(logo("198.51.100.1").getStatus()).isEqualTo(200);
        }
        assertThat(logo("198.51.100.1").getStatus()).isEqualTo(429);
        // Otra IP no se ve afectada.
        assertThat(logo("198.51.100.2").getStatus()).isEqualTo(200);
        // Y el resto de peticiones GET no pasan por el filtro.
        MockHttpServletRequest other = new MockHttpServletRequest("GET", "/api/health");
        assertThat(filter.shouldNotFilter(other)).isTrue();
    }

    @Test
    void listsOfLogosHaveTheirOwnLimit() throws Exception {
        for (int i = 0; i < RateLimitingFilter.MAX_LOGO_LISTS_PER_MINUTE; i++) {
            assertThat(logo("198.51.100.3", "/api/public/logos").getStatus()).isEqualTo(200);
        }
        assertThat(logo("198.51.100.3", "/api/public/logos").getStatus()).isEqualTo(429);
        assertThat(logo("198.51.100.3").getStatus()).isEqualTo(200);
    }

    private MockHttpServletResponse logo(String ip) throws Exception {
        return logo(ip, "/api/public/logo/ES0113900J37");
    }

    private MockHttpServletResponse logo(String ip, String path) throws Exception {
        MockHttpServletRequest req = new MockHttpServletRequest("GET", path);
        req.setRemoteAddr(ip);
        MockHttpServletResponse res = new MockHttpServletResponse();
        filter.doFilter(req, res, new MockFilterChain());
        return res;
    }

    @Test
    void clientErrorReportsAreLimitedPerIp() throws Exception {
        for (int i = 0; i < RateLimitingFilter.MAX_CLIENT_ERRORS_PER_MINUTE; i++) {
            assertThat(clientError("198.51.100.3").getStatus()).isEqualTo(200);
        }
        assertThat(clientError("198.51.100.3").getStatus()).isEqualTo(429);
        assertThat(clientError("198.51.100.4").getStatus()).isEqualTo(200);
    }

    private MockHttpServletResponse clientError(String ip) throws Exception {
        MockHttpServletRequest req = new MockHttpServletRequest("POST", "/api/client-errors");
        req.setRemoteAddr(ip);
        MockHttpServletResponse res = new MockHttpServletResponse();
        filter.doFilter(req, res, new MockFilterChain());
        return res;
    }

    @Test
    void passwordRecoveryIsLimitedPerIpAndHour() throws Exception {
        for (int i = 0; i < RateLimitingFilter.MAX_PASSWORD_FORGOT_PER_HOUR; i++) {
            assertThat(post("/api/auth/password/forgot", "198.51.100.5").getStatus()).isEqualTo(200);
        }
        assertThat(post("/api/auth/password/forgot", "198.51.100.5").getStatus()).isEqualTo(429);
        // Usar el enlace lleva su propio tope y otra IP no se ve afectada.
        assertThat(post("/api/auth/password/reset", "198.51.100.5").getStatus()).isEqualTo(200);
        assertThat(post("/api/auth/password/forgot", "198.51.100.6").getStatus()).isEqualTo(200);
    }

    private MockHttpServletResponse post(String path, String ip) throws Exception {
        MockHttpServletRequest req = new MockHttpServletRequest("POST", path);
        req.setRemoteAddr(ip);
        MockHttpServletResponse res = new MockHttpServletResponse();
        filter.doFilter(req, res, new MockFilterChain());
        return res;
    }

    /**
     * El techo de registros entre todas las IP protege la base de datos, así que cuenta cuentas creadas. Los intentos
     * que no crean nada (la pantalla de acceso prueba a registrar cuando la contraseña no vale) no cierran el registro
     * a los demás.
     */
    @Test
    void onlyCreatedAccountsCountTowardsTheGlobalRegistrationCeiling() throws Exception {
        for (int i = 0; i < 2 * RateLimitingFilter.MAX_ACCOUNTS_CREATED_PER_HOUR; i++) {
            assertThat(register("203.0.113." + i, 409).getStatus()).isEqualTo(409);
        }
        for (int i = 0; i < RateLimitingFilter.MAX_ACCOUNTS_CREATED_PER_HOUR; i++) {
            assertThat(register("198.18.0." + i, 201).getStatus()).isEqualTo(201);
        }
        // Treinta cuentas nuevas en una hora: el registro se cierra hasta la siguiente.
        assertThat(register("198.18.1.1", 201).getStatus()).isEqualTo(429);
    }

    /** Cada IP sigue teniendo sus cinco intentos por hora, creen cuenta o no. */
    @Test
    void registrationAttemptsAreStillLimitedPerIp() throws Exception {
        for (int i = 0; i < 5; i++) assertThat(register("198.18.2.1", 409).getStatus()).isEqualTo(409);
        assertThat(register("198.18.2.1", 201).getStatus()).isEqualTo(429);
    }

    /** Petición de registro a la que el resto de la cadena responde con {@code status}. */
    private MockHttpServletResponse register(String ip, int status) throws Exception {
        MockHttpServletRequest req = new MockHttpServletRequest("POST", "/api/auth/password/register");
        req.setRemoteAddr(ip);
        MockHttpServletResponse res = new MockHttpServletResponse();
        filter.doFilter(req, res, (request, response) -> ((jakarta.servlet.http.HttpServletResponse) response).setStatus(status));
        return res;
    }

    /**
     * Con el registro abierto, una cuenta podía pedir cotizaciones en bucle sin ningún tope. El tope es por cuenta,
     * venga de la IP que venga, y no afecta a las demás.
     */
    @Test
    void apiRequestsAreLimitedPerAccount() throws Exception {
        String ana = jwt.generateAccessToken(UUID.randomUUID(), "ana@test.invalid");
        String luis = jwt.generateAccessToken(UUID.randomUUID(), "luis@test.invalid");
        for (int i = 0; i < RateLimitingFilter.MAX_USER_REQUESTS_PER_MINUTE; i++) {
            assertThat(api("GET", "/api/market/live/SAN.MC", ana, "198.51.100." + (i % 200)).getStatus()).isEqualTo(200);
        }
        MockHttpServletResponse over = api("GET", "/api/market/live/SAN.MC", ana, "198.51.100.7");
        assertThat(over.getStatus()).isEqualTo(429);
        assertThat(over.getHeader("Retry-After")).isEqualTo("60");
        assertThat(api("POST", "/api/items", ana, "198.51.100.7").getStatus()).isEqualTo(429);
        assertThat(api("GET", "/api/market/live/SAN.MC", luis, "198.51.100.7").getStatus()).isEqualTo(200);
    }

    /**
     * Lo que pide la web en su uso más cargado (dos ventanas con cuatro gráficos cada una y el móvil, todo sondeando
     * cada dos segundos) cabe varias veces en el tope: un usuario no ve nunca un 429.
     */
    @Test
    void theHeaviestNormalUseFitsSeveralTimes() {
        int perChart = 30 + 2;            // precio en directo cada 2 s, velas diarias e intradía cada minuto
        int perWindow = 30 + 4 * perChart + 8; // lista o cartera cada 2 s, cuatro gráficos y lo demás (avisos, órdenes…)
        int heaviest = 2 * perWindow + (30 + perChart + 8);
        assertThat(RateLimitingFilter.MAX_USER_REQUESTS_PER_MINUTE).isGreaterThanOrEqualTo(4 * heaviest);
    }

    /** Lo caro lleva su propio tope, más estricto, y no gasta el de las demás acciones. */
    @Test
    void expensiveActionsHaveTheirOwnStricterLimit() throws Exception {
        String ana = jwt.generateAccessToken(UUID.randomUUID(), "ana@test.invalid");
        for (int i = 0; i < RateLimitingFilter.MAX_RESTORES_PER_10_MINUTES; i++) {
            assertThat(api("POST", i % 2 == 0 ? "/api/backup" : "/api/snapshots/7/restore", ana, "198.51.100.8").getStatus()).isEqualTo(200);
        }
        assertThat(api("POST", "/api/snapshots/7/restore", ana, "198.51.100.8").getStatus()).isEqualTo(429);
        // Descargar o ver las copias no es restaurar.
        assertThat(api("GET", "/api/snapshots/7", ana, "198.51.100.8").getStatus()).isEqualTo(200);

        for (int i = 0; i < RateLimitingFilter.MAX_PUSH_TESTS_PER_10_MINUTES; i++) {
            assertThat(api("POST", "/api/push/test", ana, "198.51.100.8").getStatus()).isEqualTo(200);
        }
        assertThat(api("POST", "/api/push/test", ana, "198.51.100.8").getStatus()).isEqualTo(429);

        for (int i = 0; i < RateLimitingFilter.MAX_FULL_HISTORIES_PER_MINUTE; i++) {
            assertThat(history("/api/market/candles/SAN.MC", "max", ana).getStatus()).isEqualTo(200);
        }
        assertThat(history("/api/market/candles/SAN.MC", "max", ana).getStatus()).isEqualTo(429);
        // Las velas de siempre (cinco años) siguen con el tope general.
        assertThat(history("/api/market/candles/SAN.MC", "5y", ana).getStatus()).isEqualTo(200);
        assertThat(api("GET", "/api/market/candles/SAN.MC", ana, "198.51.100.8").getStatus()).isEqualTo(200);
    }

    /** Sin token, o con uno que no vale, no se gasta el tope de nadie: lo rechaza después la seguridad. */
    @Test
    void requestsWithoutAValidTokenAreNotCounted() throws Exception {
        assertThat(filter.shouldNotFilter(new MockHttpServletRequest("GET", "/api/market/live/SAN.MC"))).isTrue();
        for (int i = 0; i < RateLimitingFilter.MAX_USER_REQUESTS_PER_MINUTE + 10; i++) {
            assertThat(api("GET", "/api/market/live/SAN.MC", "no-es-un-token", "198.51.100.9").getStatus()).isEqualTo(200);
        }
        // Fuera de la API (la web estática) el filtro no mira nada.
        MockHttpServletRequest page = new MockHttpServletRequest("GET", "/cartera");
        page.addHeader("Authorization", "Bearer x");
        assertThat(filter.shouldNotFilter(page)).isTrue();
    }

    private MockHttpServletResponse history(String path, String range, String token) throws Exception {
        MockHttpServletRequest req = new MockHttpServletRequest("GET", path);
        req.setParameter("range", range);
        req.addHeader("Authorization", "Bearer " + token);
        MockHttpServletResponse res = new MockHttpServletResponse();
        filter.doFilter(req, res, new MockFilterChain());
        return res;
    }

    private MockHttpServletResponse api(String method, String path, String token, String ip) throws Exception {
        MockHttpServletRequest req = new MockHttpServletRequest(method, path);
        req.setRemoteAddr(ip);
        req.addHeader("Authorization", "Bearer " + token);
        MockHttpServletResponse res = new MockHttpServletResponse();
        filter.doFilter(req, res, new MockFilterChain());
        return res;
    }

    @Test
    void withoutProxyUsesTheSocketAddress() {
        MockHttpServletRequest req = new MockHttpServletRequest();
        req.setRemoteAddr("198.51.100.9");
        assertThat(filter.clientIp(req)).isEqualTo("198.51.100.9");
    }
}
