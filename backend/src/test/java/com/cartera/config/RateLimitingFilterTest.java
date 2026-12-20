package com.cartera.config;

import org.junit.jupiter.api.Test;
import org.springframework.mock.web.MockFilterChain;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.mock.web.MockHttpServletResponse;

import static org.assertj.core.api.Assertions.assertThat;

/** La IP del cliente es la que añade el proxy de confianza, no la que se inventa el cliente. */
class RateLimitingFilterTest {

    private final RateLimitingFilter filter = new RateLimitingFilter(true, 1);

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

    private MockHttpServletResponse logo(String ip) throws Exception {
        MockHttpServletRequest req = new MockHttpServletRequest("GET", "/api/public/logo/ES0113900J37");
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

    @Test
    void withoutProxyUsesTheSocketAddress() {
        MockHttpServletRequest req = new MockHttpServletRequest();
        req.setRemoteAddr("198.51.100.9");
        assertThat(filter.clientIp(req)).isEqualTo("198.51.100.9");
    }
}
