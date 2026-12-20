package com.cartera;

import com.cartera.repository.CompanyLogoRepository;
import com.cartera.repository.MarketCacheRepository;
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
}
