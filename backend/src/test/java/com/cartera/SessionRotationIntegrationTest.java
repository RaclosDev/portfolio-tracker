package com.cartera;

import com.cartera.service.market.composition.IsinLookup;
import jakarta.servlet.http.Cookie;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.testcontainers.service.connection.ServiceConnection;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.mock.web.MockHttpServletResponse;
import org.springframework.test.context.TestPropertySource;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.MockMvc;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Testcontainers;
import tools.jackson.databind.json.JsonMapper;

import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/**
 * Rotación del refresh token: el margen de 30 s para reintentos y pestañas simultáneas se conserva, pero la
 * bifurcación que deja (dos tokens vigentes en la misma sesión) no sobrevive al siguiente refresco.
 */
@SpringBootTest
@AutoConfigureMockMvc
@TestPropertySource(properties = {
        "app.jwt.secret=integration-test-secret-0123456789-abcdefghijklmnop",
        "app.owner.email=",
        "app.rate-limiting.enabled=false",
        "app.alerts.scheduler-enabled=false"})
@Testcontainers(disabledWithoutDocker = true)
class SessionRotationIntegrationTest {

    private static final String ORIGIN = "http://localhost:5173";
    private static final String COOKIE = "__Secure-cartera_refresh";
    private static final String PASSWORD = "una-contraseña-de-prueba-larga";

    @ServiceConnection
    static final PostgreSQLContainer<?> POSTGRES = SharedPostgres.get();

    @MockitoBean private IsinLookup isins;

    @Autowired private MockMvc mvc;
    @Autowired private JsonMapper json;
    @Autowired private JdbcTemplate jdbc;

    /** Dos pestañas refrescan a la vez con el mismo token: las dos reciben uno y vale cualquiera de los dos. */
    @Test
    void aRetryWithinTheGraceStillWorksWhicheverTokenTheBrowserKeeps() throws Exception {
        for (boolean keepsTheFirst : new boolean[] {true, false}) {
            Session session = register();
            String first = refresh(session.refresh).getCookie(COOKIE).getValue();
            String second = refresh(session.refresh).getCookie(COOKIE).getValue();
            assertThat(second).isNotEqualTo(first);

            // Un cuarto de hora después el navegador refresca con el que se quedó: sigue con sesión.
            passTime(session.userId, 15 * 60);
            String kept = keepsTheFirst ? first : second;
            String next = refresh(kept).getCookie(COOKIE).getValue();
            passTime(session.userId, 15 * 60);
            assertThat(refresh(next).getStatus()).isEqualTo(200);
        }
    }

    /** Tres refrescos casi a la vez (tres pestañas): ningún token reciente se da por gastado antes de tiempo. */
    @Test
    void tokensIssuedWithinTheGraceAreNotRetiredYet() throws Exception {
        Session session = register();
        String first = refresh(session.refresh).getCookie(COOKIE).getValue();
        String late = refresh(session.refresh).getCookie(COOKIE).getValue();
        // Otra pestaña refresca ya con el primero; la respuesta con «late» llega después y es la que se queda.
        refresh(first);
        passTime(session.userId, 15 * 60);
        assertThat(refresh(late).getStatus()).isEqualTo(200);
    }

    /**
     * Quien copia el token y lo usa dentro del margen consigue una cadena paralela. Al refrescar el dueño, la cadena
     * del intruso queda gastada; cuando el intruso la usa, se detecta la reutilización y se cierra la sesión entera.
     */
    @Test
    void aParallelChainDoesNotSurviveTheNextRefresh() throws Exception {
        Session session = register();
        String owner = refresh(session.refresh).getCookie(COOKIE).getValue();
        String intruder = refresh(session.refresh).getCookie(COOKIE).getValue();

        passTime(session.userId, 15 * 60);
        String ownerNext = refresh(owner).getCookie(COOKIE).getValue();
        passTime(session.userId, 15 * 60);

        assertThat(refresh(intruder).getStatus()).isEqualTo(401);
        // Reutilización detectada: la familia se borra y el dueño vuelve a entrar con su contraseña.
        assertThat(refresh(ownerNext).getStatus()).isEqualTo(401);
        assertThat(jdbc.queryForObject("select count(*) from refresh_tokens where user_id = ?", Integer.class, session.userId))
                .isZero();
    }

    /** Lo mismo si el primero en refrescar es el intruso: el dueño lo nota en su siguiente refresco. */
    @Test
    void theOwnerNoticesWhenTheIntruderRefreshesFirst() throws Exception {
        Session session = register();
        String owner = refresh(session.refresh).getCookie(COOKIE).getValue();
        String intruder = refresh(session.refresh).getCookie(COOKIE).getValue();

        passTime(session.userId, 15 * 60);
        String intruderNext = refresh(intruder).getCookie(COOKIE).getValue();
        passTime(session.userId, 15 * 60);

        assertThat(refresh(owner).getStatus()).isEqualTo(401);
        assertThat(refresh(intruderNext).getStatus()).isEqualTo(401);
    }

    // --- ayudas ---

    private record Session(UUID userId, String refresh) {
    }

    private Session register() throws Exception {
        String email = "rotacion-" + UUID.randomUUID() + "@test.invalid";
        MockHttpServletResponse res = mvc.perform(post("/api/auth/password/register").header(HttpHeaders.ORIGIN, ORIGIN)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"email\":\"" + email + "\",\"password\":\"" + PASSWORD + "\"}"))
                .andExpect(status().isCreated()).andReturn().getResponse();
        UUID id = UUID.fromString(json.readTree(res.getContentAsString()).at("/user/id").asString());
        return new Session(id, res.getCookie(COOKIE).getValue());
    }

    private MockHttpServletResponse refresh(String refreshToken) throws Exception {
        return mvc.perform(post("/api/auth/session/refresh").header(HttpHeaders.ORIGIN, ORIGIN)
                .cookie(new Cookie(COOKIE, refreshToken))).andReturn().getResponse();
    }

    /** Hace como si hubieran pasado {@code seconds}: adelanta el reloj atrasando las fechas de los tokens. */
    private void passTime(UUID userId, int seconds) {
        jdbc.update("""
                update refresh_tokens set created_at = created_at - make_interval(secs => ?),
                    rotated_at = rotated_at - make_interval(secs => ?) where user_id = ?""", seconds, seconds, userId);
    }
}
