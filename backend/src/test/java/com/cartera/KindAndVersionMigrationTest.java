package com.cartera;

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
import java.util.HashMap;
import java.util.Map;
import java.util.UUID;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.TimeUnit;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/**
 * La migración V13 (tipo de valor y versión de las operaciones) se aplica sola en producción: aquí, sobre un esquema en
 * V12 con datos de todo tipo (cotizaciones guardadas de cada clase, valores sin cotización, un traspaso, un símbolo de
 * Stuttgart, una cotización vacía) y con la tabla ocupada por otra transacción. No puede fallar, solo rellena el tipo
 * cuando no deja dudas y lo demás queda como estaba.
 */
@Testcontainers(disabledWithoutDocker = true)
class KindAndVersionMigrationTest {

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
        return "v13_" + UUID.randomUUID().toString().replace("-", "").substring(0, 12);
    }

    private static void instrument(Statement st, UUID user, String ticker, String symbol) throws SQLException {
        st.execute("INSERT INTO instruments (user_id, ticker, symbol) VALUES ('" + user + "', '" + ticker + "', "
                + (symbol == null ? "NULL" : "'" + symbol + "'") + ")");
    }

    private static void quote(Statement st, String symbol, String json) throws SQLException {
        st.execute("INSERT INTO market_cache (kind, symbol, data, fetched_at) VALUES ('quote', '" + symbol + "', '"
                + json + "'::jsonb, now())");
    }

    @Test
    void rellenaSoloLoQueNoDejaDudasYDejaLasOperacionesComoEstaban() throws Exception {
        String schema = newSchema();
        flyway(schema, "12").migrate();
        UUID user = UUID.randomUUID();
        try (Connection c = connect(schema); Statement st = c.createStatement()) {
            st.execute("INSERT INTO users (id, email) VALUES ('" + user + "', '" + user + "@antiguo.test')");
            instrument(st, user, "SAN", "SAN.MC");
            instrument(st, user, "IWDA", "IWDA.AS");
            instrument(st, user, "AZV", "0P0000YXJO.F");
            instrument(st, user, "COBAS", "ES0119199000");
            instrument(st, user, "BTC", "BTC-USD");
            instrument(st, user, "STUTT", "IE00B4L5Y983.SG");
            instrument(st, user, "VACIO", "VAC.MC");
            instrument(st, user, "APPLE", null);
            instrument(st, user, "ETFTRASP", "ETFT.AS");
            instrument(st, user, "FONDO", "0P0000AAAA.F");
            quote(st, "SAN.MC", "{\"symbol\":\"SAN.MC\",\"quoteType\":\"EQUITY\"}");
            quote(st, "IWDA.AS", "{\"symbol\":\"IWDA.AS\",\"quoteType\":\"ETF\"}");
            quote(st, "0P0000YXJO.F", "{\"symbol\":\"0P0000YXJO.F\",\"quoteType\":\"MUTUALFUND\"}");
            quote(st, "ES0119199000", "{\"symbol\":\"ES0119199000\",\"quoteType\":\"fund\"}");
            quote(st, "BTC-USD", "{\"symbol\":\"BTC-USD\",\"quoteType\":\"CRYPTOCURRENCY\"}");
            quote(st, "IE00B4L5Y983.SG", "{\"symbol\":\"IE00B4L5Y983.SG\",\"quoteType\":\"MUTUALFUND\"}");
            quote(st, "VAC.MC", "null");
            quote(st, "ETFT.AS", "{\"symbol\":\"ETFT.AS\",\"quoteType\":\"ETF\"}");
            quote(st, "0P0000AAAA.F", "{\"symbol\":\"0P0000AAAA.F\",\"quoteType\":\"MUTUALFUND\"}");
            st.execute("INSERT INTO operations (user_id, date, ticker, type, shares, amount_eur, transfer_ref) VALUES "
                    + "('" + user + "', DATE '2025-01-02', 'ETFTRASP', 'buy', 10, 1000, NULL), "
                    + "('" + user + "', DATE '2026-01-02', 'ETFTRASP', 'transfer_out', 10, 1200, 'T1'), "
                    + "('" + user + "', DATE '2026-01-03', 'FONDO', 'transfer_in', 5, 1200, 'T1')");
        }

        flyway(schema, null).migrate();

        try (Connection c = connect(schema); Statement st = c.createStatement()) {
            Map<String, String> kinds = new HashMap<>();
            try (ResultSet rs = st.executeQuery("SELECT ticker, kind FROM instruments")) {
                while (rs.next()) kinds.put(rs.getString(1), rs.getString(2));
            }
            assertThat(kinds).containsEntry("SAN", "EQUITY").containsEntry("IWDA", "ETF").containsEntry("AZV", "FUND")
                    .containsEntry("COBAS", "FUND").containsEntry("FONDO", "FUND");
            // Sin dato fiable: cripto, Stuttgart, cotización vacía, sin cotización y un ETF con traspasos.
            assertThat(kinds).containsEntry("BTC", null).containsEntry("STUTT", null).containsEntry("VACIO", null)
                    .containsEntry("APPLE", null).containsEntry("ETFTRASP", null);

            // Las operaciones siguen ahí, con versión 0; las nuevas, también.
            assertThat(count(st, "SELECT count(*) FROM operations WHERE version = 0")).isEqualTo(3);
            st.execute("INSERT INTO operations (user_id, date, ticker, type, amount_eur) VALUES ('" + user
                    + "', DATE '2026-02-01', 'SAN', 'dividend', 10)");
            assertThat(count(st, "SELECT max(version) FROM operations")).isZero();

            // El tipo solo admite los suyos (o NULL); el de BME Growth, desde la V18, que no cambia ninguna fila.
            assertThat(count(st, "SELECT count(*) FROM instruments WHERE kind = 'GROWTH'")).isZero();
            st.execute("UPDATE instruments SET kind = 'GROWTH' WHERE ticker = 'APPLE'");
            st.execute("UPDATE instruments SET kind = NULL WHERE ticker = 'APPLE'");
            assertThatThrownBy(() -> st.execute("UPDATE instruments SET kind = 'BOND' WHERE ticker = 'SAN'"))
                    .hasMessageContaining("instruments_kind_check");
            st.execute("UPDATE instruments SET kind = 'OTHER' WHERE ticker = 'BTC'");
            st.execute("UPDATE instruments SET kind = NULL WHERE ticker = 'BTC'");

            // Aplicarla otra vez no falla ni pisa lo que el usuario haya cambiado.
            st.execute("UPDATE instruments SET kind = 'ETF' WHERE ticker = 'AZV'");
            String sql;
            try (var in = getClass().getResourceAsStream("/db/migration/V13__tipo_de_valor_y_version_de_operaciones.sql")) {
                sql = new String(in.readAllBytes(), StandardCharsets.UTF_8);
            }
            st.execute(sql);
            assertThat(count(st, "SELECT count(*) FROM instruments WHERE ticker = 'AZV' AND kind = 'ETF'")).isEqualTo(1);
        }
    }

    @Test
    void esperaSinFallarSiOtraTransaccionTieneOcupadaLaTabla() throws Exception {
        String schema = newSchema();
        flyway(schema, "12").migrate();
        try (Connection busy = connect(schema)) {
            busy.setAutoCommit(false);
            try (Statement st = busy.createStatement()) {
                st.execute("LOCK TABLE instruments IN ACCESS EXCLUSIVE MODE");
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
            assertThat(count(st, "SELECT count(*) FROM information_schema.columns WHERE table_schema = '" + schema
                    + "' AND ((table_name = 'instruments' AND column_name = 'kind') "
                    + "OR (table_name = 'operations' AND column_name = 'version'))")).isEqualTo(2);
        }
    }

    private static int count(Statement st, String sql) throws SQLException {
        try (ResultSet rs = st.executeQuery(sql)) {
            rs.next();
            return rs.getInt(1);
        }
    }
}
