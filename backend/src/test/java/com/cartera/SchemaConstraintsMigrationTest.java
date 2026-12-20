package com.cartera;

import com.cartera.model.OperationType;
import org.flywaydb.core.Flyway;
import org.junit.jupiter.api.Test;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Testcontainers;

import java.nio.charset.StandardCharsets;
import java.sql.Connection;
import java.sql.DriverManager;
import java.sql.ResultSet;
import java.sql.SQLException;
import java.sql.Statement;
import java.util.Arrays;
import java.util.HashMap;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.TimeUnit;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/**
 * La migración V12 se aplica sola en producción sobre datos que no se han podido revisar: aquí se aplica sobre un
 * esquema que ya tiene datos «antiguos» que no cumplen las restricciones nuevas, y con la tabla ocupada por otra
 * transacción. No puede fallar en ninguno de los dos casos, y a partir de ahí las restricciones sí se exigen.
 */
@Testcontainers(disabledWithoutDocker = true)
class SchemaConstraintsMigrationTest {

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

    private static Connection connect(String schema) throws SQLException {
        Connection c = DriverManager.getConnection(POSTGRES.getJdbcUrl(), POSTGRES.getUsername(), POSTGRES.getPassword());
        try (Statement st = c.createStatement()) {
            st.execute("SET search_path TO " + schema);
        }
        return c;
    }

    private static String newSchema() {
        return "v12_" + UUID.randomUUID().toString().replace("-", "").substring(0, 12);
    }

    private static final String OPERATION = "INSERT INTO operations (user_id, date, ticker, type, amount_eur) "
            + "VALUES ('%s', DATE '2026-01-02', '%s', '%s', 10)";

    @Test
    void seAplicaSobreDatosAntiguosQueNoCumplenLasRestriccionesYDesdeEntoncesLasExige() throws Exception {
        String schema = newSchema();
        flyway(schema, "11").migrate();
        UUID user = UUID.randomUUID();
        try (Connection c = connect(schema); Statement st = c.createStatement()) {
            st.execute("INSERT INTO users (id, email) VALUES ('" + user + "', '" + user + "@antiguo.test')");
            // Lo que pudo dejar la versión anterior: una operación sin su valor, un tipo desconocido y una divisa rara.
            st.execute(OPERATION.formatted(user, "HUERFANA", "buy"));
            st.execute(OPERATION.formatted(user, "RARA", "tipo_antiguo"));
            st.execute("INSERT INTO instruments (user_id, ticker, currency) VALUES ('" + user + "', 'RARA', 'eu')");
            st.execute("INSERT INTO passkey_challenges (id, user_id, request_json, expires_at) VALUES ('"
                    + UUID.randomUUID() + "', '" + user + "', '{}', now())");
        }

        flyway(schema, null).migrate();

        try (Connection c = connect(schema); Statement st = c.createStatement()) {
            // Las tres existen y ninguna ha repasado las filas antiguas.
            Map<String, Boolean> validated = new HashMap<>();
            try (ResultSet rs = st.executeQuery("SELECT conname, convalidated FROM pg_constraint WHERE conname IN "
                    + "('operations_instrument_fk', 'operations_type_check', 'instruments_currency_check') "
                    + "AND connamespace = '" + schema + "'::regnamespace")) {
                while (rs.next()) validated.put(rs.getString(1), rs.getBoolean(2));
            }
            assertThat(validated).containsOnlyKeys("operations_instrument_fk", "operations_type_check",
                    "instruments_currency_check").containsValue(false).doesNotContainValue(true);
            assertThat(count(st, "SELECT count(*) FROM pg_indexes WHERE schemaname = '" + schema
                    + "' AND indexname = 'passkey_challenges_user'")).isEqualTo(1);
            assertThat(count(st, "SELECT count(*) FROM alert_lease")).isZero();

            // Los datos antiguos siguen ahí, y la operación huérfana se puede seguir editando (no cambia de valor).
            assertThat(count(st, "SELECT count(*) FROM operations")).isEqualTo(2);
            st.execute("UPDATE operations SET notes = 'editada' WHERE ticker = 'HUERFANA'");

            // Desde ahora: ni operaciones sin valor, ni tipos desconocidos, ni divisas que no sean tres mayúsculas.
            assertThatThrownBy(() -> st.execute(OPERATION.formatted(user, "OTRA", "buy")))
                    .hasMessageContaining("operations_instrument_fk");
            assertThatThrownBy(() -> st.execute(OPERATION.formatted(user, "RARA", "inventado")))
                    .hasMessageContaining("operations_type_check");
            assertThatThrownBy(() -> st.execute(
                    "INSERT INTO instruments (user_id, ticker, currency) VALUES ('" + user + "', 'MAL', 'usd')"))
                    .hasMessageContaining("instruments_currency_check");
            st.execute("INSERT INTO instruments (user_id, ticker, currency) VALUES ('" + user + "', 'BIEN', 'USD')");
            st.execute(OPERATION.formatted(user, "BIEN", "dividend"));

            // La clave se comprueba al confirmar: la operación puede guardarse antes que su valor (lo hace el alta).
            c.setAutoCommit(false);
            st.execute(OPERATION.formatted(user, "DESPUES", "buy"));
            st.execute("INSERT INTO instruments (user_id, ticker) VALUES ('" + user + "', 'DESPUES')");
            c.commit();
            c.setAutoCommit(true);

            // Borrar la cuenta sigue borrando en cascada valores y operaciones, sin tropezar con la clave nueva.
            st.execute("DELETE FROM users WHERE id = '" + user + "'");
            assertThat(count(st, "SELECT count(*) FROM operations")).isZero();

            // Aplicar el mismo SQL otra vez no falla.
            String sql;
            try (var in = getClass().getResourceAsStream("/db/migration/V12__restricciones_y_relevo_del_vigilante.sql")) {
                sql = new String(in.readAllBytes(), StandardCharsets.UTF_8);
            }
            st.execute(sql);
        }
    }

    @Test
    void esperaSinFallarSiOtraTransaccionTieneOcupadaLaTabla() throws Exception {
        String schema = newSchema();
        flyway(schema, "11").migrate();
        try (Connection busy = connect(schema)) {
            // Una transacción larga de la versión anterior (restaurar una copia): más que la espera de un intento.
            busy.setAutoCommit(false);
            try (Statement st = busy.createStatement()) {
                st.execute("LOCK TABLE operations IN ACCESS EXCLUSIVE MODE");
            }
            CompletableFuture.runAsync(() -> {
                try {
                    busy.commit();
                } catch (SQLException e) {
                    throw new IllegalStateException(e);
                }
            }, CompletableFuture.delayedExecutor(4, TimeUnit.SECONDS));

            long start = System.nanoTime();
            flyway(schema, null).migrate();
            assertThat(TimeUnit.NANOSECONDS.toMillis(System.nanoTime() - start)).isGreaterThan(3_000);
        }
        try (Connection c = connect(schema); Statement st = c.createStatement()) {
            assertThat(count(st, "SELECT count(*) FROM pg_constraint WHERE conname = 'operations_instrument_fk' "
                    + "AND connamespace = '" + schema + "'::regnamespace")).isEqualTo(1);
        }
    }

    /** Un tipo de operación nuevo en el código sin su migración fallaría al guardar: que falle antes, aquí. */
    @Test
    void laListaDeTiposDeLaBaseEsLaDelCodigo() throws Exception {
        String schema = newSchema();
        flyway(schema, null).migrate();
        try (Connection c = connect(schema); Statement st = c.createStatement();
             ResultSet rs = st.executeQuery("SELECT pg_get_constraintdef(oid) FROM pg_constraint WHERE conname = "
                     + "'operations_type_check' AND connamespace = '" + schema + "'::regnamespace")) {
            assertThat(rs.next()).isTrue();
            String definition = rs.getString(1);
            var inDatabase = java.util.regex.Pattern.compile("'([a-z_]+)'").matcher(definition).results()
                    .map(m -> m.group(1)).toList();
            assertThat(inDatabase).containsExactlyInAnyOrderElementsOf(
                    Arrays.stream(OperationType.values()).map(OperationType::code).toList());
        }
    }

    private static int count(Statement st, String sql) throws SQLException {
        try (ResultSet rs = st.executeQuery(sql)) {
            rs.next();
            return rs.getInt(1);
        }
    }
}
