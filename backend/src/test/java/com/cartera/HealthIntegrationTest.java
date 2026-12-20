package com.cartera;

import com.cartera.service.alerts.AlertWatchStatus;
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
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Testcontainers;
import tools.jackson.databind.json.JsonMapper;

import java.time.Duration;
import java.time.Instant;
import java.util.UUID;

import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/**
 * {@code /api/health} (auditoría del 20-dic, S6 y O11): sin credenciales solo dice si está bien y la versión; el
 * detalle es para la cuenta propietaria o la clave del monitor; y una vuelta de avisos atascada se ve desde fuera.
 */
@SpringBootTest
@AutoConfigureMockMvc
@TestPropertySource(properties = {
        "app.jwt.secret=integration-test-secret-0123456789-abcdefghijklmnop",
        "app.owner.email=Propietaria-Salud@test.invalid",
        "app.owner.password=" + HealthIntegrationTest.PASSWORD,
        "app.health.detail-key=" + HealthIntegrationTest.KEY,
        "app.rate-limiting.enabled=false",
        "app.alerts.scheduler-enabled=false"})
@Testcontainers(disabledWithoutDocker = true)
class HealthIntegrationTest {

    static final String PASSWORD = "una-contraseña-de-prueba-larga";
    static final String KEY = "clave-de-prueba-del-detalle";
    private static final String ORIGIN = "http://localhost:5173";

    @ServiceConnection
    static final PostgreSQLContainer<?> POSTGRES = SharedPostgres.get();

    @MockitoBean private IsinLookup isins;

    @Autowired private MockMvc mvc;
    @Autowired private JsonMapper json;
    @Autowired private AlertWatchStatus alerts;

    /** Lo que ve cualquiera (y el monitor externo): nada de memoria, hilos, fuentes ni errores con símbolos ajenos. */
    @Test
    void sinCredencialesSoloDiceSiEstaBienYLaVersion() throws Exception {
        mvc.perform(get("/api/health")).andExpect(status().isOk())
                .andExpect(jsonPath("$.ok").value(true))
                .andExpect(jsonPath("$.version").isString())
                .andExpect(jsonPath("$.length()").value(2));
    }

    @Test
    void elDetalleEsSoloParaLaCuentaPropietariaOLaClaveDelMonitor() throws Exception {
        mvc.perform(get("/api/health?detail=1")).andExpect(status().isForbidden());
        mvc.perform(get("/api/health?detail=1").header("X-Health-Key", "otra-clave-que-no-es-la-buena"))
                .andExpect(status().isForbidden());
        // Una cuenta cualquiera con su sesión tampoco lo ve.
        String normal = session("/api/auth/password/register", "normal-" + UUID.randomUUID() + "@test.invalid");
        mvc.perform(get("/api/health?detail=1").header(HttpHeaders.AUTHORIZATION, "Bearer " + normal))
                .andExpect(status().isForbidden());
        // Aun así, con su sesión la respuesta normal sigue siendo la pública.
        mvc.perform(get("/api/health").header(HttpHeaders.AUTHORIZATION, "Bearer " + normal))
                .andExpect(status().isOk()).andExpect(jsonPath("$.length()").value(2));

        mvc.perform(get("/api/health?detail=1").header("X-Health-Key", KEY)).andExpect(status().isOk())
                .andExpect(jsonPath("$.ok").value(true))
                .andExpect(jsonPath("$.startedAt").isString())
                .andExpect(jsonPath("$.alerts.schedulerEnabled").isBoolean())
                .andExpect(jsonPath("$.alerts.push.enabled").isBoolean())
                .andExpect(jsonPath("$.market").exists())
                .andExpect(jsonPath("$.memory.heapUsedMb").isNumber());

        // La cuenta propietaria la crea el arranque si la base estaba vacía; si no, se da de alta aquí.
        String owner;
        try {
            owner = session("/api/auth/password/login", "propietaria-salud@test.invalid");
        } catch (AssertionError e) {
            owner = session("/api/auth/password/register", "propietaria-salud@test.invalid");
        }
        mvc.perform(get("/api/health?detail=1").header(HttpHeaders.AUTHORIZATION, "Bearer " + owner))
                .andExpect(status().isOk()).andExpect(jsonPath("$.memory.threads").isNumber());
        // Y la respuesta normal le dice (solo a ella) que puede pedirlo: Ajustes lo usa para enseñar el estado.
        mvc.perform(get("/api/health").header(HttpHeaders.AUTHORIZATION, "Bearer " + owner))
                .andExpect(status().isOk()).andExpect(jsonPath("$.detailAvailable").value(true))
                .andExpect(jsonPath("$.memory").doesNotExist());
    }

    /** Una vuelta de avisos que no termina se nota fuera (503 para el monitor), sin que la app se reinicie por ello. */
    @Test
    void unaVueltaDeAvisosAtascadaDaOkFalseY503() throws Exception {
        try {
            // Una vuelta en curso de hace poco no es un atasco.
            alerts.roundStarted(Instant.now().minus(Duration.ofMinutes(2)));
            mvc.perform(get("/api/health")).andExpect(status().isOk()).andExpect(jsonPath("$.ok").value(true));

            alerts.roundStarted(Instant.now().minus(Duration.ofMinutes(6)));
            mvc.perform(get("/api/health")).andExpect(status().isServiceUnavailable())
                    .andExpect(jsonPath("$.ok").value(false))
                    .andExpect(jsonPath("$.version").isString())
                    .andExpect(jsonPath("$.problem").value("avisos-atascados"))
                    .andExpect(jsonPath("$.alerts").doesNotExist());
            // El vigilante de cuelgues mira esta otra ruta: sigue bien, así que no reinicia el proceso.
            mvc.perform(get("/actuator/health/liveness")).andExpect(status().isOk());
        } finally {
            alerts.round(Instant.now(), 5);
        }
        mvc.perform(get("/api/health")).andExpect(status().isOk()).andExpect(jsonPath("$.ok").value(true));
    }

    private String session(String url, String email) throws Exception {
        var result = mvc.perform(post(url).header(HttpHeaders.ORIGIN, ORIGIN).contentType(MediaType.APPLICATION_JSON)
                .content("{\"email\":\"" + email + "\",\"password\":\"" + PASSWORD + "\"}")).andReturn();
        if (result.getResponse().getStatus() >= 300) throw new AssertionError("sin sesión: " + result.getResponse().getStatus());
        return json.readTree(result.getResponse().getContentAsString()).get("accessToken").asString();
    }
}
