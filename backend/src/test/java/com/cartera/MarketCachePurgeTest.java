package com.cartera;

import com.cartera.repository.MarketCacheRepository;
import com.cartera.service.market.MarketCachePurge;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.testcontainers.service.connection.ServiceConnection;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.TestPropertySource;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Testcontainers;

import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * La limpieza de {@code market_cache} borra lo viejo que ya no usa nadie y deja el «último dato conocido». Contra
 * PostgreSQL de verdad y con las conexiones en {@code public}, como en producción (ver SchemaIndependenceTest).
 */
@SpringBootTest
@TestPropertySource(properties = {
        "spring.datasource.hikari.schema=public",
        "app.jwt.secret=integration-test-secret-0123456789-abcdefghijklmnop",
        "app.owner.email=",
        "app.rate-limiting.enabled=false",
        "app.alerts.scheduler-enabled=false"})
@Testcontainers(disabledWithoutDocker = true)
class MarketCachePurgeTest {

    @ServiceConnection
    static final PostgreSQLContainer<?> POSTGRES = SharedPostgres.get();

    private static final String SERIES = "[{\"t\":\"2020-01-02\",\"o\":1,\"h\":1,\"l\":1,\"c\":1}]";
    private static final String DAILY = "{\"currency\":\"EUR\",\"points\":[{\"t\":\"2020-01-02\",\"c\":1}]}";

    @Autowired private MarketCacheRepository cache;
    @Autowired private MarketCachePurge purge;
    @Autowired private JdbcTemplate jdbc;

    /** Para no chocar con lo que dejen otros tests en la misma base de datos. */
    private final String run = UUID.randomUUID().toString().substring(0, 8).toUpperCase();

    private String sym(String name) {
        return name + "-" + run;
    }

    private void row(String kind, String symbol, String json, int daysOld) {
        jdbc.update("INSERT INTO cartera.market_cache (kind, symbol, data, fetched_at) VALUES (?, ?, ?::jsonb, now() - make_interval(days => ?))",
                kind, symbol, json, daysOld);
    }

    private boolean exists(String kind, String symbol) {
        return jdbc.queryForObject("SELECT count(*) FROM cartera.market_cache WHERE kind = ? AND symbol = ?",
                Integer.class, kind, symbol) == 1;
    }

    @Test
    void itDeletesWhatIsOldAndUnusedAndKeepsTheLastKnownData() {
        UUID user = UUID.randomUUID();
        jdbc.update("INSERT INTO cartera.users (id, email) VALUES (?, ?)", user, "purga-" + run.toLowerCase() + "@ejemplo.test");
        Long list = jdbc.queryForObject("INSERT INTO cartera.watch_lists (user_id, name) VALUES (?, 'Purga') RETURNING id", Long.class, user);
        jdbc.update("INSERT INTO cartera.watch_items (list_id, symbol) VALUES (?, ?)", list, sym("ENLISTA"));
        jdbc.update("INSERT INTO cartera.instruments (user_id, ticker, symbol) VALUES (?, 'T', ?)", user, sym("ENCARTERA"));
        jdbc.update("INSERT INTO cartera.visited_symbols (user_id, symbol, name, visited_at) VALUES (?, ?, 'Visto', now())", user, sym("VISITADO"));

        // Viejo y de nadie: se puede volver a pedir.
        row("candles-max", sym("SUELTO"), SERIES, 120);
        row("daily-v1-2019-01-01", sym("SUELTO"), DAILY, 120);
        row("targets-v2", sym("SUELTO"), "{\"mean\":10}", 120);
        row("targets", sym("SUELTO"), "{\"mean\":10}", 400); // un tipo de una versión anterior, que ya nadie lee
        // Marcas de «la fuente no tiene»: no son un dato, aunque el símbolo se use.
        row("holdings-v3", sym("SINFONDO"), "null", 120);
        row("history-1y", sym("ENLISTA"), "[]", 120);
        row("daily-v1-2020-01-01", sym("ENLISTA"), "{\"currency\":null,\"points\":[]}", 120);

        // Viejo pero de un valor que alguien tiene: puede ser lo único que queda si las fuentes ya no lo dan.
        row("candles-max", sym("ENLISTA"), SERIES, 400);
        row("targets-v2", sym("ENLISTA"), "{\"mean\":10}", 400);
        row("daily-v1-2019-01-01", sym("ENCARTERA").toLowerCase(), DAILY, 400); // sin distinguir mayúsculas
        row("history-1y", sym("VISITADO"), "[{\"t\":\"2020-01-02\",\"c\":1}]", 400);
        // La reserva prometida, aunque el símbolo ya no lo tenga nadie.
        row("quote", sym("SUELTO"), "{\"price\":1.5}", 400);
        row("holdings-v3", sym("SUELTO"), "{\"holdings\":[{\"name\":\"IBM\",\"weight\":0.5}]}", 400);
        row("isin-ticker", sym("SUELTO"), "\"IBM\"", 400);
        // Los cambios de divisa valoran las carteras y no están en ninguna tabla de usuario.
        row("daily-v1-2019-01-01", "EUR" + run.substring(0, 3) + "=X", DAILY, 400);
        // Reciente: aún no toca.
        row("candles-max", sym("RECIENTE"), SERIES, 30);

        // Con 0 días la limpieza está apagada.
        new MarketCachePurge(cache, 0).purge();
        assertThat(exists("candles-max", sym("SUELTO"))).isTrue();

        purge.purge();

        assertThat(exists("candles-max", sym("SUELTO"))).as("serie vieja de nadie").isFalse();
        assertThat(exists("daily-v1-2019-01-01", sym("SUELTO"))).as("histórico viejo de nadie").isFalse();
        assertThat(exists("targets-v2", sym("SUELTO"))).as("consenso viejo de nadie").isFalse();
        assertThat(exists("targets", sym("SUELTO"))).as("tipo de una versión anterior").isFalse();
        assertThat(exists("holdings-v3", sym("SINFONDO"))).as("marca de «no tiene composición»").isFalse();
        assertThat(exists("history-1y", sym("ENLISTA"))).as("histórico vacío").isFalse();
        assertThat(exists("daily-v1-2020-01-01", sym("ENLISTA"))).as("histórico diario sin puntos").isFalse();

        assertThat(exists("candles-max", sym("ENLISTA"))).as("velas de un valor en una lista").isTrue();
        assertThat(exists("targets-v2", sym("ENLISTA"))).as("consenso de un valor en una lista").isTrue();
        assertThat(exists("daily-v1-2019-01-01", sym("ENCARTERA").toLowerCase())).as("histórico de un valor de la cartera").isTrue();
        assertThat(exists("history-1y", sym("VISITADO"))).as("histórico de un visitado").isTrue();
        assertThat(exists("quote", sym("SUELTO"))).as("última cotización conocida").isTrue();
        assertThat(exists("holdings-v3", sym("SUELTO"))).as("última composición conocida").isTrue();
        assertThat(exists("isin-ticker", sym("SUELTO"))).as("ticker de un ISIN").isTrue();
        assertThat(exists("daily-v1-2019-01-01", "EUR" + run.substring(0, 3) + "=X")).as("cambio de divisa").isTrue();
        assertThat(exists("candles-max", sym("RECIENTE"))).as("reciente").isTrue();
    }
}
