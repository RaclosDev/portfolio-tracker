package com.cartera;

import com.cartera.service.auth.SessionService;
import com.cartera.service.market.composition.IsinLookup;
import jakarta.persistence.EntityManager;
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
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Testcontainers;
import tools.jackson.databind.json.JsonMapper;

import java.util.UUID;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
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
    @Autowired private SessionService sessions;
    @Autowired private PlatformTransactionManager transactions;
    @Autowired private EntityManager entityManager;

    /** El permiso del widget solo lee el valor de la cartera y dura lo que la sesión que lo pidió. */
    @Test
    void theWidgetTokenOnlyReadsTheSummaryAndDiesWithItsSession() throws Exception {
        Session session = register();
        String current = refresh(session.refresh).getCookie(COOKIE).getValue();
        String token = widgetToken(current);
        assertThat(widget(token)).isEqualTo(200);
        assertThat(widget("otro")).isEqualTo(401);
        assertThat(mvc.perform(get("/api/widget")).andReturn().getResponse().getStatus()).isEqualTo(401);
        // No sirve como sesión.
        assertThat(mvc.perform(get("/api/portfolio").header("X-Widget-Token", token)).andReturn().getResponse().getStatus()).isEqualTo(401);
        // Sigue valiendo al rotar la sesión y pedir otro sustituye al anterior.
        current = refresh(current).getCookie(COOKIE).getValue();
        assertThat(widget(token)).isEqualTo(200);
        String second = widgetToken(current);
        assertThat(widget(token)).isEqualTo(401);
        assertThat(widget(second)).isEqualTo(200);

        sessions.end(current);
        assertThat(widget(second)).isEqualTo(401);
    }

    private String widgetToken(String refreshToken) throws Exception {
        var response = mvc.perform(post("/api/auth/session/widget").cookie(new Cookie(COOKIE, refreshToken))
                .header("Origin", ORIGIN)).andReturn().getResponse();
        assertThat(response.getStatus()).isEqualTo(200);
        return json.readTree(response.getContentAsString()).get("token").asString();
    }

    private int widget(String token) throws Exception {
        return mvc.perform(get("/api/widget").header("X-Widget-Token", token)).andReturn().getResponse().getStatus();
    }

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

    /** P2-20: dos respuestas perdidas seguidas; el tercer intento sale a los 43 s, fuera del margen, y tiene que valer. */
    @Test
    void twoLostResponsesInARowDoNotEndTheSession() throws Exception {
        Session session = register();
        String lost = refresh(session.refresh).getCookie(COOKIE).getValue();
        passTime(session.userId, 21);
        refresh(session.refresh);
        passTime(session.userId, 22);
        MockHttpServletResponse third = refresh(session.refresh);
        assertThat(third.getStatus()).isEqualTo(200);
        String kept = third.getCookie(COOKIE).getValue();

        passTime(session.userId, 15 * 60);
        assertThat(refresh(kept).getStatus()).isEqualTo(200);
        // Uno de los perdidos aparece después: alguien lo tenía. Se cierra la sesión.
        assertThat(refresh(lost).getStatus()).isEqualTo(401);
        assertThat(tokensOf(session)).isZero();
    }

    /** La respuesta se pierde al cerrar la app y vuelve horas después, y otra vez se pierde. */
    @Test
    void theOldTokenWorksForAsLongAsItsReplacementIsUnused() throws Exception {
        Session session = register();
        for (int i = 0; i < 3; i++) {
            assertThat(refresh(session.refresh).getStatus()).isEqualTo(200);
            passTime(session.userId, 6 * 3600);
        }
        assertThat(refresh(session.refresh).getStatus()).isEqualTo(200);
    }

    /** En cuanto el nuevo se usa, volver a ver el viejo es una copia: se cierra la familia, como siempre. */
    @Test
    void theOldTokenIsAReuseOnceItsReplacementHasBeenUsed() throws Exception {
        Session session = register();
        String next = refresh(session.refresh).getCookie(COOKIE).getValue();
        passTime(session.userId, 60);
        String current = refresh(next).getCookie(COOKIE).getValue();
        passTime(session.userId, 60);
        assertThat(refresh(session.refresh).getStatus()).isEqualTo(401);
        assertThat(refresh(current).getStatus()).isEqualTo(401);
    }

    /** Robo: el intruso usa el token viejo antes de que el dueño use el nuevo. El dueño lo destapa al volver. */
    @Test
    void aStolenOldTokenIsDiscoveredWhenTheOwnerComesBack() throws Exception {
        Session session = register();
        String owner = refresh(session.refresh).getCookie(COOKIE).getValue();
        passTime(session.userId, 3600);
        String intruder = refresh(session.refresh).getCookie(COOKIE).getValue();
        passTime(session.userId, 3600);
        assertThat(refresh(owner).getStatus()).isEqualTo(401);
        assertThat(refresh(intruder).getStatus()).isEqualTo(401);
    }

    /** Los tokens de antes de la migración no dicen a cuál sustituyen: con ellos sigue valiendo solo el margen. */
    @Test
    void tokensFromBeforeTheMigrationKeepTheOldRule() throws Exception {
        Session session = register();
        refresh(session.refresh);
        jdbc.update("update refresh_tokens set parent_id = null where user_id = ?", session.userId);
        passTime(session.userId, 60);
        assertThat(refresh(session.refresh).getStatus()).isEqualTo(401);
    }

    /**
     * P3-4: el refresco ya ha creado su token pero no ha confirmado cuando se cierran todas las sesiones (un cambio de
     * contraseña). Antes el borrado no lo veía y la sesión sobrevivía.
     */
    @Test
    void aRefreshInProgressDoesNotSurviveClosingAllSessions() throws Exception {
        Session session = register();
        TransactionTemplate tx = new TransactionTemplate(transactions);
        CountDownLatch issued = new CountDownLatch(1);
        CountDownLatch commit = new CountDownLatch(1);
        CompletableFuture<Void> refreshing = CompletableFuture.runAsync(() -> tx.executeWithoutResult(status -> {
            assertThat(sessions.refresh(session.refresh)).isPresent();
            entityManager.flush();
            issued.countDown();
            await(commit);
        }));
        assertThat(issued.await(10, TimeUnit.SECONDS)).isTrue();
        CompletableFuture<Void> closing = CompletableFuture.runAsync(() -> sessions.endAll(session.userId));
        assertThatThrownBy(() -> closing.get(700, TimeUnit.MILLISECONDS)).isInstanceOf(TimeoutException.class);
        commit.countDown();
        refreshing.get(10, TimeUnit.SECONDS);
        closing.get(10, TimeUnit.SECONDS);
        assertThat(tokensOf(session)).isZero();
    }

    /** Al revés: el refresco llega mientras se cierran las sesiones. Espera y no encuentra nada que renovar. */
    @Test
    void aRefreshDuringTheClosingFindsNoSession() throws Exception {
        Session session = register();
        TransactionTemplate tx = new TransactionTemplate(transactions);
        CountDownLatch closed = new CountDownLatch(1);
        CountDownLatch commit = new CountDownLatch(1);
        CompletableFuture<Void> closing = CompletableFuture.runAsync(() -> tx.executeWithoutResult(status -> {
            sessions.endAll(session.userId);
            closed.countDown();
            await(commit);
        }));
        assertThat(closed.await(10, TimeUnit.SECONDS)).isTrue();
        CompletableFuture<Boolean> refreshing = CompletableFuture.supplyAsync(() -> sessions.refresh(session.refresh).isPresent());
        assertThatThrownBy(() -> refreshing.get(700, TimeUnit.MILLISECONDS)).isInstanceOf(TimeoutException.class);
        commit.countDown();
        closing.get(10, TimeUnit.SECONDS);
        assertThat(refreshing.get(10, TimeUnit.SECONDS)).isFalse();
        assertThat(tokensOf(session)).isZero();
    }

    // --- ayudas ---

    private static void await(CountDownLatch latch) {
        try {
            assertThat(latch.await(20, TimeUnit.SECONDS)).isTrue();
        } catch (InterruptedException e) {
            Thread.currentThread().interrupt();
            throw new IllegalStateException(e);
        }
    }

    private int tokensOf(Session session) {
        return jdbc.queryForObject("select count(*) from refresh_tokens where user_id = ?", Integer.class, session.userId);
    }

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
