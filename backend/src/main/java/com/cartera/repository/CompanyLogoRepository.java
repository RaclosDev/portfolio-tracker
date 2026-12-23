package com.cartera.repository;

import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.dao.DataAccessException;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Repository;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.TransactionDefinition;
import org.springframework.transaction.support.TransactionTemplate;

import java.sql.Timestamp;
import java.util.Collection;
import java.util.Collections;
import java.util.HashMap;
import java.util.List;
import java.util.Map;

/**
 * Logos guardados por ISIN (tabla {@code company_logo}). Como {@link MarketCacheRepository}, va fuera de la
 * transacción de quien llama y, si la base de datos falla, se sigue sin ella.
 */
@Repository
@Slf4j
public class CompanyLogoRepository {

    /** {@code svg} null: la fuente no tiene logo para ese ISIN. */
    public record Row(String svg, String sourceUrl, long checkedAtMillis) {
    }

    private final JdbcTemplate jdbc;
    private final TransactionTemplate outside;
    /**
     * Las tablas van siempre con su esquema. En producción la conexión pasa por el pooler de Neon (PgBouncer en modo
     * transacción), que no conserva el search_path que fija el pool al abrir la conexión: sin esquema, parte de las
     * consultas iban a parar a {@code public}, donde queda la market_cache de la versión anterior y no hay
     * company_logo. Las consultas de JPA ya lo llevan ({@code {h-schema}}).
     */
    private final String table;

    public CompanyLogoRepository(JdbcTemplate jdbc, PlatformTransactionManager txManager,
                                 @Value("${spring.jpa.properties.hibernate.default_schema}") String schema) {
        this.jdbc = jdbc;
        this.table = MarketCacheRepository.qualified(schema, "company_logo");
        this.outside = new TransactionTemplate(txManager);
        this.outside.setPropagationBehavior(TransactionDefinition.PROPAGATION_NOT_SUPPORTED);
    }

    public Row find(String isin) {
        try {
            List<Row> rows = outside.execute(tx -> jdbc.query(
                    "SELECT svg, source_url, checked_at FROM " + table + " WHERE isin = ?",
                    (rs, i) -> new Row(rs.getString(1), rs.getString(2), toMillis(rs.getTimestamp(3))), isin));
            return rows == null || rows.isEmpty() ? null : rows.getFirst();
        } catch (DataAccessException e) {
            log.warn("No se pudo leer el logo de {}: {}", isin, MarketCacheRepository.reason(e));
            return null;
        }
    }

    /**
     * Los logos comprobados más recientemente, por ISIN, en una sola consulta. Sin los que pasan de {@code maxChars},
     * para que lo que ocupan en memoria tenga tope. Vacío si la base de datos falla.
     */
    public Map<String, Row> findRecent(int limit, int maxChars) {
        Map<String, Row> out = new HashMap<>();
        try {
            outside.executeWithoutResult(tx -> jdbc.query("SELECT isin, svg, source_url, checked_at FROM " + table
                            + " WHERE svg IS NOT NULL AND length(svg) <= ? ORDER BY checked_at DESC LIMIT ?",
                    rs -> {
                        out.put(rs.getString(1), new Row(rs.getString(2), rs.getString(3), toMillis(rs.getTimestamp(4))));
                    }, maxChars, limit));
        } catch (DataAccessException e) {
            log.warn("No se pudieron leer los logos guardados: {}", MarketCacheRepository.reason(e));
        }
        return out;
    }

    /** Los guardados de esos ISIN, tengan logo o no, en una sola consulta. Sin los que pasan de {@code maxChars}. */
    public Map<String, Row> findAll(Collection<String> isins, int maxChars) {
        Map<String, Row> out = new HashMap<>();
        if (isins.isEmpty()) return out;
        Object[] args = new Object[isins.size() + 1];
        int n = 0;
        args[n++] = maxChars;
        for (String isin : isins) args[n++] = isin;
        try {
            outside.executeWithoutResult(tx -> jdbc.query("SELECT isin, svg, source_url, checked_at FROM " + table
                            + " WHERE (svg IS NULL OR length(svg) <= ?) AND isin IN ("
                            + String.join(",", Collections.nCopies(isins.size(), "?")) + ")",
                    rs -> {
                        out.put(rs.getString(1), new Row(rs.getString(2), rs.getString(3), toMillis(rs.getTimestamp(4))));
                    }, args));
        } catch (DataAccessException e) {
            log.warn("No se pudieron leer los logos de una lista: {}", MarketCacheRepository.reason(e));
        }
        return out;
    }

    public void save(String isin, Row row) {
        try {
            outside.executeWithoutResult(tx -> jdbc.update("INSERT INTO " + table + """
                     (isin, svg, source_url, checked_at) VALUES (?, ?, ?, ?)
                    ON CONFLICT (isin) DO UPDATE SET svg = excluded.svg, source_url = excluded.source_url,
                        checked_at = excluded.checked_at""",
                    isin, row.svg(), row.sourceUrl(), new Timestamp(row.checkedAtMillis())));
        } catch (DataAccessException e) {
            log.warn("No se pudo guardar el logo de {}: {}", isin, MarketCacheRepository.reason(e));
        }
    }

    private static long toMillis(Timestamp t) {
        return t == null ? 0 : t.getTime();
    }
}
