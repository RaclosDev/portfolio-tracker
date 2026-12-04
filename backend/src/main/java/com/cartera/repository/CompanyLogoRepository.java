package com.cartera.repository;

import lombok.extern.slf4j.Slf4j;
import org.springframework.dao.DataAccessException;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Repository;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.TransactionDefinition;
import org.springframework.transaction.support.TransactionTemplate;

import java.sql.Timestamp;
import java.util.List;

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

    public CompanyLogoRepository(JdbcTemplate jdbc, PlatformTransactionManager txManager) {
        this.jdbc = jdbc;
        this.outside = new TransactionTemplate(txManager);
        this.outside.setPropagationBehavior(TransactionDefinition.PROPAGATION_NOT_SUPPORTED);
    }

    public Row find(String isin) {
        try {
            List<Row> rows = outside.execute(tx -> jdbc.query(
                    "SELECT svg, source_url, checked_at FROM company_logo WHERE isin = ?",
                    (rs, i) -> new Row(rs.getString(1), rs.getString(2), toMillis(rs.getTimestamp(3))), isin));
            return rows == null || rows.isEmpty() ? null : rows.getFirst();
        } catch (DataAccessException e) {
            log.warn("No se pudo leer el logo de {}: {}", isin, e.getMessage());
            return null;
        }
    }

    public void save(String isin, Row row) {
        try {
            outside.executeWithoutResult(tx -> jdbc.update("""
                    INSERT INTO company_logo (isin, svg, source_url, checked_at) VALUES (?, ?, ?, ?)
                    ON CONFLICT (isin) DO UPDATE SET svg = excluded.svg, source_url = excluded.source_url,
                        checked_at = excluded.checked_at""",
                    isin, row.svg(), row.sourceUrl(), new Timestamp(row.checkedAtMillis())));
        } catch (DataAccessException e) {
            log.warn("No se pudo guardar el logo de {}: {}", isin, e.getMessage());
        }
    }

    private static long toMillis(Timestamp t) {
        return t == null ? 0 : t.getTime();
    }
}
