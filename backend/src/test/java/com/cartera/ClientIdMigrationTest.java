package com.cartera;

import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.Test;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Testcontainers;

import java.nio.charset.StandardCharsets;
import java.sql.Connection;
import java.sql.DriverManager;
import java.sql.ResultSet;
import java.sql.Statement;
import java.util.Map;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/**
 * La migración V15 (identificador del alta) sobre un esquema en V14 con operaciones: no toca lo que hay, la versión
 * anterior sigue insertando sin conocer la columna y puede arrancar sobre el esquema nuevo.
 */
@Testcontainers(disabledWithoutDocker = true)
class ClientIdMigrationTest {

    static final PostgreSQLContainer<?> POSTGRES = SharedPostgres.get();

    private static Flyway flyway(String schema, String target) {
        var config = Flyway.configure()
                .dataSource(POSTGRES.getJdbcUrl(), POSTGRES.getUsername(), POSTGRES.getPassword())
                .schemas(schema).defaultSchema(schema).createSchemas(true)
                .locations("classpath:db/migration")
                .placeholders(Map.of("owner_email", "titular@localhost"));
        if (target != null) config.target(target);
        return config.load();
    }

    @Test
    void anadeElIdentificadorSinRomperLaVersionAnterior() throws Exception {
        String schema = "v15_" + UUID.randomUUID().toString().replace("-", "").substring(0, 12);
        flyway(schema, "14").migrate();
        UUID user = UUID.randomUUID();
        // Como inserta la versión anterior: sin la columna.
        String old = "INSERT INTO operations (user_id, date, ticker, type, amount_eur) VALUES ('" + user
                + "', DATE '2026-02-01', 'SAN', 'dividend', 10)";
        try (Connection c = DriverManager.getConnection(POSTGRES.getJdbcUrl(), POSTGRES.getUsername(), POSTGRES.getPassword());
             Statement st = c.createStatement()) {
            st.execute("SET search_path TO " + schema);
            st.execute("INSERT INTO users (id, email) VALUES ('" + user + "', '" + user + "@antiguo.test')");
            st.execute("INSERT INTO instruments (user_id, ticker) VALUES ('" + user + "', 'SAN')");
            st.execute(old);

            flyway(schema, null).migrate();
            // La versión anterior (hasta la V14) valida un historial con migraciones que no conoce y no falla.
            flyway(schema, "14").migrate();
            st.execute(old);
            st.execute(old);
            assertThat(count(st, "SELECT count(*) FROM operations WHERE client_id IS NULL")).isEqualTo(3);

            String id = UUID.randomUUID().toString();
            String withId = "INSERT INTO operations (user_id, date, ticker, type, amount_eur, client_id) VALUES ('" + user
                    + "', DATE '2026-02-01', 'SAN', 'dividend', 10, '" + id + "')";
            st.execute(withId);
            assertThatThrownBy(() -> st.execute(withId)).hasMessageContaining("operations_user_client_key");

            // Aplicarla otra vez no falla.
            try (var in = getClass().getResourceAsStream("/db/migration/V15__alta_de_operacion_sin_duplicados.sql")) {
                st.execute(new String(in.readAllBytes(), StandardCharsets.UTF_8));
            }
            assertThat(count(st, "SELECT count(*) FROM operations")).isEqualTo(4);
        }
    }

    private static int count(Statement st, String sql) throws Exception {
        try (ResultSet rs = st.executeQuery(sql)) {
            rs.next();
            return rs.getInt(1);
        }
    }
}
