package com.cartera;

import com.cartera.config.RateLimitingFilter;
import com.cartera.service.market.composition.IsinLookup;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.testcontainers.service.connection.ServiceConnection;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.test.context.TestPropertySource;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Testcontainers;
import tools.jackson.databind.json.JsonMapper;

import java.util.UUID;

import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/**
 * El tope por cuenta dentro de la cadena real: el filtro va antes que el de la sesión y reconoce la cuenta por el
 * access token de verdad. (El resto de pruebas de integración lo llevan apagado.)
 */
@SpringBootTest
@AutoConfigureMockMvc
@TestPropertySource(properties = {
        "app.jwt.secret=integration-test-secret-0123456789-abcdefghijklmnop",
        "app.owner.email=",
        "app.rate-limiting.enabled=true",
        "app.alerts.scheduler-enabled=false"})
@Testcontainers(disabledWithoutDocker = true)
class RateLimitingIntegrationTest {

    private static final String ORIGIN = "http://localhost:5173";

    @ServiceConnection
    static final PostgreSQLContainer<?> POSTGRES = SharedPostgres.get();

    @MockitoBean private IsinLookup isins;

    @Autowired private MockMvc mvc;
    @Autowired private JsonMapper json;

    @Test
    void restoringACopyOverAndOverIsCutPerAccount() throws Exception {
        String ana = register("203.0.113.10");
        String luis = register("203.0.113.11");

        for (int i = 0; i < RateLimitingFilter.MAX_RESTORES_PER_10_MINUTES; i++) {
            mvc.perform(auth(post("/api/snapshots/999999/restore"), ana)).andExpect(status().isNotFound());
        }
        mvc.perform(auth(post("/api/snapshots/999999/restore"), ana))
                .andExpect(status().isTooManyRequests())
                .andExpect(header().string("Retry-After", "60"))
                .andExpect(jsonPath("$.error").exists());
        // El resto de la cuenta sigue funcionando, y las demás cuentas ni se enteran.
        mvc.perform(auth(get("/api/snapshots"), ana)).andExpect(status().isOk());
        mvc.perform(auth(post("/api/snapshots/999999/restore"), luis)).andExpect(status().isNotFound());
    }

    private String register(String ip) throws Exception {
        String body = mvc.perform(post("/api/auth/password/register").header(HttpHeaders.ORIGIN, ORIGIN)
                        .header("X-Forwarded-For", ip).contentType(MediaType.APPLICATION_JSON)
                        .content("{\"email\":\"tope-" + UUID.randomUUID() + "@test.invalid\",\"password\":\"una-contraseña-de-prueba-larga\"}"))
                .andExpect(status().isCreated()).andReturn().getResponse().getContentAsString();
        return json.readTree(body).get("accessToken").asString();
    }

    private static MockHttpServletRequestBuilder auth(MockHttpServletRequestBuilder req, String token) {
        return req.header(HttpHeaders.AUTHORIZATION, "Bearer " + token).header(HttpHeaders.ORIGIN, ORIGIN);
    }
}
