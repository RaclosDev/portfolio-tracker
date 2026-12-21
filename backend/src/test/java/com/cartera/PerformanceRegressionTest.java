package com.cartera;

import com.cartera.repository.OperationRepository;
import com.cartera.service.market.composition.IsinLookup;
import jakarta.persistence.EntityManagerFactory;
import org.hibernate.SessionFactory;
import org.hibernate.stat.Statistics;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.testcontainers.service.connection.ServiceConnection;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.http.HttpHeaders;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.http.MediaType;
import org.springframework.test.context.TestPropertySource;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.context.bean.override.mockito.MockitoSpyBean;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Testcontainers;
import tools.jackson.databind.json.JsonMapper;

import java.util.List;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.clearInvocations;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/** Lo que arregló la auditoría de rendimiento de diciembre de 2026: cada test protege un arreglo. */
@SpringBootTest
@AutoConfigureMockMvc
@TestPropertySource(properties = {
        "app.jwt.secret=integration-test-secret-0123456789-abcdefghijklmnop",
        "app.owner.email=",
        "app.rate-limiting.enabled=false",
        "app.alerts.scheduler-enabled=false",
        "spring.jpa.properties.hibernate.generate_statistics=true"})
@Testcontainers(disabledWithoutDocker = true)
class PerformanceRegressionTest {

    private static final String ORIGIN = "http://localhost:5173";
    private static final String PASSWORD = "una-contraseña-de-prueba-larga";

    @ServiceConnection
    static final PostgreSQLContainer<?> POSTGRES = SharedPostgres.get();

    @MockitoBean private IsinLookup isins;
    @MockitoSpyBean private OperationRepository operations;

    @Autowired private MockMvc mvc;
    @Autowired private JsonMapper json;
    @Autowired private EntityManagerFactory emf;
    @Autowired private JdbcTemplate jdbc;

    /** El sondeo de precios de la cartera no relee todas las operaciones cada vez; sí tras cambiar algo. */
    @Test
    void portfolioQuotesDoNotReloadOperationsOnEveryPoll() throws Exception {
        String token = register("sondeo-" + UUID.randomUUID() + "@test.invalid");
        mvc.perform(auth(post("/api/operations"), token).contentType(MediaType.APPLICATION_JSON).content(buy("2026-01-05")))
                .andExpect(status().isCreated());

        mvc.perform(auth(get("/api/portfolio/quotes"), token)).andExpect(status().isOk());
        clearInvocations(operations);
        mvc.perform(auth(get("/api/portfolio/quotes"), token)).andExpect(status().isOk());
        mvc.perform(auth(get("/api/portfolio/quotes"), token)).andExpect(status().isOk());
        verify(operations, never()).findAllOrdered(any());

        // Un cambio del usuario descarta lo guardado: el siguiente sondeo vuelve a leer, una sola vez.
        mvc.perform(auth(post("/api/operations"), token).contentType(MediaType.APPLICATION_JSON).content(buy("2026-01-06")))
                .andExpect(status().isCreated());
        clearInvocations(operations);
        mvc.perform(auth(get("/api/portfolio/quotes"), token)).andExpect(status().isOk());
        mvc.perform(auth(get("/api/portfolio/quotes"), token)).andExpect(status().isOk());
        verify(operations, times(1)).findAllOrdered(any());
    }

    /** Cada respuesta de la API lleva un identificador con el que buscarla en el registro. */
    @Test
    void apiResponsesCarryARequestId() throws Exception {
        mvc.perform(get("/api/auth/config")).andExpect(status().isOk()).andExpect(header().exists("X-Request-Id"));
    }

    /** Un alta sin «operation» es un 400, no un error interno. */
    @Test
    void operationWithoutBodyIsABadRequest() throws Exception {
        String token = register("alta-" + UUID.randomUUID() + "@test.invalid");
        mvc.perform(auth(post("/api/operations"), token).contentType(MediaType.APPLICATION_JSON)
                        .content("{\"date\":\"2026-01-05\",\"ticker\":\"SIN\"}"))
                .andExpect(status().isBadRequest());
    }

    /** Importar muchas operaciones las manda en lotes, no una a una, y conserva su orden. */
    @Test
    void importInsertsOperationsInBatches() throws Exception {
        String token = register("lotes-" + UUID.randomUUID() + "@test.invalid");
        int total = 200;
        StringBuilder ops = new StringBuilder();
        for (int i = 0; i < total; i++) {
            if (i > 0) ops.append(',');
            ops.append("{\"date\":\"2026-01-05\",\"ticker\":\"LOTES\",\"type\":\"buy\",\"shares\":1,\"price\":")
                    .append(10 + i).append(",\"fees\":0,\"amountEur\":").append(10 + i).append(",\"sourceRef\":").append(i + 1).append('}');
        }
        String body = "{\"instruments\":[{\"ticker\":\"LOTES\",\"currency\":\"EUR\"}],\"operations\":[" + ops + "]}";

        Statistics stats = emf.unwrap(SessionFactory.class).getStatistics();
        stats.clear();
        mvc.perform(auth(post("/api/portfolio/import"), token).contentType(MediaType.APPLICATION_JSON).content(body))
                .andExpect(status().isOk());
        // Fila a fila serían más de 200 sentencias; en lotes de 50, unas pocas.
        assertThat(stats.getPrepareStatementCount()).isLessThan(60);

        List<Integer> refs = jdbc.queryForList(
                "SELECT source_ref FROM cartera.operations WHERE ticker = 'LOTES' ORDER BY id", Integer.class);
        assertThat(refs).hasSize(total).isSorted();
    }

    /**
     * Restaurar una copia con muchos valores hace unos pocos flush, no uno por valor: cada flush repasa todo lo que la
     * transacción tiene cargado, y con uno por fila el coste crecía con el cuadrado del tamaño de la cuenta.
     */
    @Test
    void restoreDoesNotFlushOncePerRow() throws Exception {
        String token = register("flush-" + UUID.randomUUID() + "@test.invalid");
        int total = 150;
        StringBuilder items = new StringBuilder();
        for (int i = 0; i < total; i++) {
            if (i > 0) items.append(',');
            items.append("{\"symbol\":\"FLUSH").append(i).append(".MC\"}");
        }
        String body = "{\"version\":1,\"lists\":[{\"name\":\"Grande\",\"items\":[" + items + "]}]}";
        // Dos veces: la segunda, además, carga los 150 valores de la primera para la copia previa.
        mvc.perform(auth(post("/api/backup"), token).contentType(MediaType.APPLICATION_JSON).content(body))
                .andExpect(status().isOk());
        Statistics stats = emf.unwrap(SessionFactory.class).getStatistics();
        stats.clear();
        mvc.perform(auth(post("/api/backup"), token).contentType(MediaType.APPLICATION_JSON).content(body))
                .andExpect(status().isOk()).andExpect(jsonPath("$.items").value(total));
        assertThat(stats.getFlushCount()).isLessThan(20);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM cartera.watch_items i JOIN cartera.watch_lists l "
                + "ON l.id = i.list_id WHERE l.name = 'Grande' AND i.symbol LIKE 'FLUSH%'", Integer.class))
                .isGreaterThanOrEqualTo(total);
    }

    /** Un INSERT sin id (como los de las migraciones) sigue recibiendo uno de la secuencia. */
    @Test
    void operationsStillGetAnIdWithoutHibernate() throws Exception {
        String email = "sql-" + UUID.randomUUID() + "@test.invalid";
        register(email);
        UUID user = jdbc.queryForObject("SELECT id FROM cartera.users WHERE email = ?", UUID.class, email);
        // Desde V12 toda operación es de un valor de la cartera del usuario.
        jdbc.update("INSERT INTO cartera.instruments (user_id, ticker) VALUES (?, 'SQL')", user);
        Long id = jdbc.queryForObject("INSERT INTO cartera.operations (user_id, date, ticker, type, amount_eur) "
                + "VALUES (?, DATE '2026-01-05', 'SQL', 'buy', 10) RETURNING id", Long.class, user);
        assertThat(id).isPositive();
    }

    /** Entrar con un hash antiguo lo guarda con el algoritmo actual, aunque el acceso ya no abra una transacción. */
    @Test
    void loginStillUpgradesAnOldHash() throws Exception {
        String email = "hash-" + UUID.randomUUID() + "@test.invalid";
        register(email);
        jdbc.update("UPDATE cartera.users SET password_hash = ? WHERE email = ?", "{noop}" + PASSWORD, email);
        String login = "{\"email\":\"" + email + "\",\"password\":\"" + PASSWORD + "\"}";
        mvc.perform(post("/api/auth/password/login").header(HttpHeaders.ORIGIN, ORIGIN)
                .contentType(MediaType.APPLICATION_JSON).content(login)).andExpect(status().isOk());
        String hash = jdbc.queryForObject("SELECT password_hash FROM cartera.users WHERE email = ?", String.class, email);
        assertThat(hash).startsWith("{bcrypt}");
        mvc.perform(post("/api/auth/password/login").header(HttpHeaders.ORIGIN, ORIGIN)
                .contentType(MediaType.APPLICATION_JSON).content(login)).andExpect(status().isOk());
    }

    /** Sin símbolo de cotización: la prueba no sale a las fuentes de mercado. */
    private static String buy(String date) {
        return "{\"operation\":{\"date\":\"" + date + "\",\"ticker\":\"PRUEBA\",\"type\":\"buy\",\"shares\":1,\"price\":10,"
                + "\"fees\":0,\"amountEur\":10}}";
    }

    private String register(String email) throws Exception {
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
