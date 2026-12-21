package com.cartera.config;

import ch.qos.logback.classic.Logger;
import ch.qos.logback.classic.spi.ILoggingEvent;
import ch.qos.logback.core.read.ListAppender;
import org.junit.jupiter.api.AfterEach;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.slf4j.LoggerFactory;
import org.springframework.mock.web.MockFilterChain;
import org.springframework.mock.web.MockHttpServletRequest;
import org.springframework.mock.web.MockHttpServletResponse;
import org.springframework.web.filter.ForwardedHeaderFilter;

import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;

/** El diagnóstico temporal de saltos describe la petición sin apuntar ninguna IP y con un máximo de líneas. */
class ProxyHopsDiagnosticTest {

    private final ProxyHopsDiagnostic filter = new ProxyHopsDiagnostic();
    private final Logger logger = (Logger) LoggerFactory.getLogger(ProxyHopsDiagnostic.class);
    private final ListAppender<ILoggingEvent> appender = new ListAppender<>();

    @BeforeEach
    void listen() {
        appender.start();
        logger.addAppender(appender);
    }

    @AfterEach
    void stop() {
        logger.detachAppender(appender);
    }

    @Test
    void describesTheRequestAsItArrivedWithoutAnyAddress() throws Exception {
        MockHttpServletRequest req = request("cartera.raclos.es", "203.0.113.7, 172.68.10.20, 10.17.3.4", "203.0.113.7");
        // Como en el servidor: detrás del filtro de Spring que esconde X-Forwarded-For.
        new ForwardedHeaderFilter().doFilter(req, new MockHttpServletResponse(),
                (request, response) -> filter.doFilter(request, response, new MockFilterChain()));

        assertThat(lines()).containsExactly("Diagnóstico de saltos: dominio=propio; "
                + "X-Forwarded-For=3 [público, Cloudflare, privado]; CF-Connecting-IP=público (posición [1]); conexión=privado");
        assertThat(lines().getFirst()).doesNotContainPattern("\\d+\\.\\d+").doesNotContain("203", "172", "10.");
    }

    @Test
    void neverEchoesWhatTheClientWrites() throws Exception {
        send(request("algo-3fa85f64.onrender.com", "secreto.example, <b>, 2001:db8::77", "2001:db8:0:0::77"));
        send(request(null, null, null));
        assertThat(lines()).containsExactly(
                "Diagnóstico de saltos: dominio=onrender.com; X-Forwarded-For=3 [no es una IP, no es una IP, público]; "
                        + "CF-Connecting-IP=público (posición [3]); conexión=privado",
                "Diagnóstico de saltos: dominio=ninguno; X-Forwarded-For=0 []; CF-Connecting-IP=no llega; conexión=privado");
    }

    @Test
    void eachShapeIsLoggedOnceAndNeverMoreThanTheMaximum() throws Exception {
        for (int i = 0; i < 50; i++) send(request("cartera.raclos.es", "203.0.113." + i, "203.0.113." + i));
        assertThat(lines()).hasSize(1);
        String[] kinds = {"203.0.113.1", "10.0.0.1", "104.16.0.1", "x"};
        for (String a : kinds) for (String b : kinds) for (String c : kinds) send(request("otro.test", a + "," + b + "," + c, null));
        assertThat(lines()).hasSize(ProxyHopsDiagnostic.MAX_LINES);
    }

    @Test
    void knowsEachKindOfAddress() {
        assertThat(List.of("10.1.2.3", "172.16.0.1", "172.31.255.255", "192.168.1.1", "fd00::1"))
                .allSatisfy(ip -> assertThat(ProxyHopsDiagnostic.kind(ip)).isEqualTo("privado"));
        assertThat(List.of("173.245.48.1", "162.159.255.255", "172.64.0.1", "2606:4700::1111", "2a06:98c0:3600::103"))
                .allSatisfy(ip -> assertThat(ProxyHopsDiagnostic.kind(ip)).isEqualTo("Cloudflare"));
        assertThat(List.of("172.32.0.1", "8.8.8.8", "2001:4860:4860::8888"))
                .allSatisfy(ip -> assertThat(ProxyHopsDiagnostic.kind(ip)).isEqualTo("público"));
        assertThat(List.of("127.0.0.1", "::1", "100.64.0.1"))
                .allSatisfy(ip -> assertThat(ProxyHopsDiagnostic.kind(ip)).isEqualTo("reservado"));
        assertThat(List.of("256.1.1.1", "1.2.3", "localhost", "1.2.3.4:80", ":", ""))
                .allSatisfy(ip -> assertThat(ProxyHopsDiagnostic.kind(ip)).isEqualTo("no es una IP"));
    }

    private static MockHttpServletRequest request(String host, String forwardedFor, String connectingIp) {
        MockHttpServletRequest req = new MockHttpServletRequest("GET", "/api/health");
        req.setRemoteAddr("10.0.0.9");
        if (host != null) req.addHeader("Host", host);
        if (forwardedFor != null) req.addHeader("X-Forwarded-For", forwardedFor);
        if (connectingIp != null) req.addHeader("CF-Connecting-IP", connectingIp);
        return req;
    }

    private void send(MockHttpServletRequest req) throws Exception {
        filter.doFilter(req, new MockHttpServletResponse(), new MockFilterChain());
    }

    private List<String> lines() {
        return appender.list.stream().map(ILoggingEvent::getFormattedMessage).toList();
    }
}
