package com.cartera;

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

import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/**
 * «Visitados» y el historial de avisos con la cadena de seguridad y Postgres reales. La configuración es la de
 * {@link ApiIntegrationTest} para compartir su contexto (arrancar otro cuesta segundos en cada ejecución).
 */
@SpringBootTest
@AutoConfigureMockMvc
@TestPropertySource(properties = {
        "app.jwt.secret=integration-test-secret-0123456789-abcdefghijklmnop",
        "app.owner.email=",
        "app.rate-limiting.enabled=false",
        "app.alerts.scheduler-enabled=false"})
@Testcontainers(disabledWithoutDocker = true)
class VisitedAndAlertsIntegrationTest {

    private static final String ORIGIN = "http://localhost:5173";
    private static final String PASSWORD = "una-contraseña-de-prueba-larga";

    @ServiceConnection
    static final PostgreSQLContainer<?> POSTGRES = SharedPostgres.get();

    @MockitoBean private IsinLookup isins;

    @Autowired private MockMvc mvc;
    @Autowired private JsonMapper json;

    @Test
    void visitadosSonDeCadaUnoYElUltimoVaPrimero() throws Exception {
        String ana = register();
        String luis = register();

        // Vacía: la vista con precios no sale a ninguna fuente.
        mvc.perform(auth(get("/api/visited/watchlist"), ana)).andExpect(status().isOk());
        mvc.perform(auth(get("/api/visited/watchlist?force=no"), ana)).andExpect(status().isBadRequest());

        visit(ana, "{\"symbol\":\" san.mc \",\"name\":\"Santander\",\"exchange\":\"BME\",\"type\":\"EQUITY\",\"isin\":\"ES0113900J37\"}");
        // Un nombre que no cabe se descarta en vez de rechazar la visita; el ISIN de antes se conserva.
        visit(ana, "{\"symbol\":\"IBE.MC\",\"name\":\"" + "x".repeat(250) + "\"}");
        mvc.perform(auth(post("/api/visited"), ana).contentType(MediaType.APPLICATION_JSON)
                        .content("{\"symbol\":\"SAN.MC\",\"name\":\"Banco Santander\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$[0].symbol").value("SAN.MC"))
                .andExpect(jsonPath("$[0].name").value("Banco Santander"))
                .andExpect(jsonPath("$[0].isin").value("ES0113900J37"))
                .andExpect(jsonPath("$[1].symbol").value("IBE.MC"))
                .andExpect(jsonPath("$[1].name").value(""));

        mvc.perform(auth(get("/api/visited"), luis)).andExpect(status().isOk()).andExpect(jsonPath("$.length()").value(0));
        mvc.perform(auth(delete("/api/visited/san.mc"), luis)).andExpect(status().isOk());
        mvc.perform(auth(get("/api/visited"), ana)).andExpect(status().isOk()).andExpect(jsonPath("$.length()").value(2));

        mvc.perform(auth(delete("/api/visited/san.mc"), ana)).andExpect(status().isOk())
                .andExpect(jsonPath("$.length()").value(1)).andExpect(jsonPath("$[0].symbol").value("IBE.MC"));
    }

    @Test
    void visitaNoValidaYSinSesion() throws Exception {
        String ana = register();
        mvc.perform(auth(post("/api/visited"), ana).contentType(MediaType.APPLICATION_JSON).content("{\"symbol\":\"\"}"))
                .andExpect(status().isBadRequest());
        mvc.perform(auth(post("/api/visited"), ana).contentType(MediaType.APPLICATION_JSON)
                .content("{\"symbol\":\"SAN.MC\",\"isin\":\"NO-ES-ISIN\"}")).andExpect(status().isBadRequest());
        mvc.perform(get("/api/visited")).andExpect(status().isUnauthorized());
    }

    @Test
    void avisosYOrdenesTocadasDeUnaCuentaNueva() throws Exception {
        String ana = register();
        mvc.perform(auth(get("/api/alerts"), ana)).andExpect(status().isOk()).andExpect(jsonPath("$.length()").value(0));
        // «Comprobar ahora» sin valores: ningún aviso y sin salir a las fuentes.
        mvc.perform(auth(post("/api/alerts/check"), ana)).andExpect(status().isOk()).andExpect(jsonPath("$.alerts").value(0));
        mvc.perform(auth(get("/api/orders/touched"), ana)).andExpect(status().isOk()).andExpect(jsonPath("$.length()").value(0));
        mvc.perform(auth(post("/api/orders/touched/check"), ana)).andExpect(status().isOk()).andExpect(jsonPath("$.length()").value(0));
        mvc.perform(auth(delete("/api/orders/touched/12345"), ana)).andExpect(status().isNoContent());
        for (String bad : new String[]{"0", "-3", "abc", "99999999999999999999"}) {
            mvc.perform(auth(delete("/api/orders/touched/" + bad), ana)).andExpect(status().isBadRequest());
        }
        mvc.perform(get("/api/alerts")).andExpect(status().isUnauthorized());
        mvc.perform(post("/api/alerts/check").header(HttpHeaders.ORIGIN, ORIGIN)).andExpect(status().isUnauthorized());
    }

    // --- ayudas ---

    private void visit(String token, String body) throws Exception {
        mvc.perform(auth(post("/api/visited"), token).contentType(MediaType.APPLICATION_JSON).content(body))
                .andExpect(status().isOk());
    }

    private String register() throws Exception {
        String email = "visitas-" + UUID.randomUUID() + "@test.invalid";
        String res = mvc.perform(post("/api/auth/password/register").header(HttpHeaders.ORIGIN, ORIGIN)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"email\":\"" + email + "\",\"password\":\"" + PASSWORD + "\"}"))
                .andExpect(status().isCreated()).andReturn().getResponse().getContentAsString();
        return json.readTree(res).get("accessToken").asString();
    }

    private static MockHttpServletRequestBuilder auth(MockHttpServletRequestBuilder req, String token) {
        return req.header(HttpHeaders.AUTHORIZATION, "Bearer " + token).header(HttpHeaders.ORIGIN, ORIGIN);
    }
}
