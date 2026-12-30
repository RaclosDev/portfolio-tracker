package com.cartera;

import com.cartera.repository.CompanyLogoRepository;
import com.cartera.repository.MarketCacheRepository;
import com.cartera.service.alerts.AlertLease;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.testcontainers.service.connection.ServiceConnection;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.TestPropertySource;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Testcontainers;

import java.util.List;
import java.util.Map;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * En producción la conexión pasa por el pooler de Neon, que no conserva el search_path de la sesión: una consulta sin
 * esquema puede ejecutarse contra {@code public}. Así estuvieron fallando los logos («bad SQL grammar») y parte de la
 * caché de mercado se escribía en la tabla de la versión anterior. Aquí el pool abre las conexiones en {@code public}
 * a propósito: todo el SQL escrito a mano tiene que llevar su esquema.
 */
@SpringBootTest
@TestPropertySource(properties = {
        "spring.datasource.hikari.schema=public",
        "app.jwt.secret=integration-test-secret-0123456789-abcdefghijklmnop",
        "app.owner.email=",
        "app.rate-limiting.enabled=false",
        "app.alerts.scheduler-enabled=false"})
@Testcontainers(disabledWithoutDocker = true)
class SchemaIndependenceTest {

    @ServiceConnection
    static final PostgreSQLContainer<?> POSTGRES = SharedPostgres.get();

    @Autowired private CompanyLogoRepository logos;
    @Autowired private MarketCacheRepository cache;
    @Autowired private JdbcTemplate jdbc;
    @Autowired private jakarta.persistence.EntityManager em;
    @Autowired private com.cartera.repository.UserRepository users;
    @Autowired private com.cartera.service.watchlist.WatchListService lists;
    @Autowired private com.cartera.repository.WatchItemRepository items;
    @Autowired private com.cartera.service.SettingsService settings;
    @Autowired private org.springframework.transaction.support.TransactionTemplate tx;

    @Test
    void lasConexionesNoEstanEnElEsquemaDeLaAplicacion() {
        assertThat(jdbc.queryForObject("SELECT current_schema()", String.class)).isEqualTo("public");
    }

    @Test
    void losLogosSeGuardanYSeLeen() {
        String isin = "XX" + UUID.randomUUID().toString().replace("-", "").substring(0, 10).toUpperCase();
        logos.save(isin, new CompanyLogoRepository.Row("<svg/>", "https://ejemplo.test/logo.svg", 1_700_000_000_000L));

        assertThat(logos.find(isin)).isEqualTo(
                new CompanyLogoRepository.Row("<svg/>", "https://ejemplo.test/logo.svg", 1_700_000_000_000L));
        assertThat(jdbc.queryForObject("SELECT count(*) FROM cartera.company_logo WHERE isin = ?", Integer.class, isin))
                .isEqualTo(1);
    }

    @Test
    void laCacheDeMercadoSeGuardaYSeLee() {
        String symbol = "ESQ-" + UUID.randomUUID();
        cache.save("quote", symbol, Map.of("price", 1.5));

        assertThat(cache.find("quote", symbol)).isNotNull();
        assertThat(cache.find("quote", symbol).data().path("price").asDouble()).isEqualTo(1.5);
        assertThat(cache.findAll("quote", List.of(symbol))).containsKey(symbol);
        assertThat(jdbc.queryForObject("SELECT count(*) FROM cartera.market_cache WHERE symbol = ?", Integer.class, symbol))
                .isEqualTo(1);
    }

    /** Dos instancias: lo guardado en la anterior no llega a la memoria de la nueva hasta que esta vuelve a leer. */
    @Test
    void loGuardadoEnLaInstanciaAnteriorSeVeAlVolverALeer() {
        UUID id = UUID.randomUUID();
        users.saveAndFlush(com.cartera.model.User.builder().id(id).email(id + "@relevo.test").passwordHash("x").build());
        var fresh = new com.cartera.service.alerts.AlertWorkset(users, lists, items, settings, tx);
        assertThat(fresh.get(id).settings().priceAlerts()).isEmpty();
        settings.putPriceAlert(id, "a1", new tools.jackson.databind.ObjectMapper()
                .readTree("{\"symbol\":\"SAN.MC\",\"op\":\"above\",\"price\":5}"));
        assertThat(fresh.get(id).settings().priceAlerts()).as("no se entera sola").isEmpty();
        fresh.reloadAll();
        assertThat(fresh.get(id).settings().priceAlerts()).hasSize(1);
    }

    /**
     * Relevo del vigilante de avisos (dos instancias durante un despliegue): la que arranca se lo queda, la anterior
     * deja de avisar, y si la nueva muere sin dar señales la anterior lo recupera.
     */
    @Test
    void elRelevoDelVigilanteLoTieneUnaSolaInstancia() {
        AlertLease old = new AlertLease(em, tx);
        AlertLease fresh = new AlertLease(em, tx);
        assertThat(old.confirm()).as("sin vigilante en marcha no se pregunta nada").isTrue();

        assertThat(old.claim()).isTrue();
        assertThat(old.confirm()).isTrue();
        assertThat(fresh.claim()).as("la instancia nueva se queda el relevo").isTrue();
        assertThat(old.confirm()).as("la anterior ya no avisa").isFalse();
        assertThat(fresh.confirm()).isTrue();
        assertThat(jdbc.queryForObject("SELECT count(*) FROM cartera.alert_lease", Integer.class)).isEqualTo(1);

        // La nueva murió nada más arrancar (despliegue fallido): pasado el plazo, la anterior vuelve a avisar.
        jdbc.update("UPDATE cartera.alert_lease SET seen_at = now() - interval '11 minutes'");
        assertThat(old.confirm()).isTrue();
        assertThat(fresh.confirm()).isFalse();
    }
}
