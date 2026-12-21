package com.cartera.repository;

import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.dao.DataAccessException;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.stereotype.Repository;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.TransactionDefinition;
import org.springframework.transaction.support.TransactionTemplate;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

import java.sql.Timestamp;
import java.util.List;

/**
 * Último dato conocido de cada consulta de mercado (cotización, histórico, consenso…), compartido entre usuarios.
 * Si la base de datos falla se sigue sin ella: la caché en memoria y las fuentes bastan.
 * <p>
 * Va siempre fuera de la transacción de quien llama: dentro de una de solo lectura el INSERT fallaría, y en
 * PostgreSQL un error deja abortada la transacción entera (y con ella las lecturas siguientes).
 */
@Repository
@Slf4j
public class MarketCacheRepository {

    public record Row(JsonNode data, long fetchedAtMillis) {
    }

    private final JdbcTemplate jdbc;
    private final JsonMapper json;
    private final TransactionTemplate outside;
    /** Con su esquema: ver {@link CompanyLogoRepository}. */
    private final String table;
    /** Dónde están los símbolos que alguien tiene: sus listas, su cartera y lo que ha abierto desde el buscador. */
    private final String watchItems;
    private final String instruments;
    private final String visited;

    public MarketCacheRepository(JdbcTemplate jdbc, JsonMapper json, PlatformTransactionManager txManager,
                                 @Value("${spring.jpa.properties.hibernate.default_schema}") String schema) {
        this.jdbc = jdbc;
        this.table = qualified(schema, "market_cache");
        this.watchItems = qualified(schema, "watch_items");
        this.instruments = qualified(schema, "instruments");
        this.visited = qualified(schema, "visited_symbols");
        this.json = json;
        this.outside = new TransactionTemplate(txManager);
        this.outside.setPropagationBehavior(TransactionDefinition.PROPAGATION_NOT_SUPPORTED);
    }

    public void save(String kind, String symbol, Object value) {
        try {
            outside.executeWithoutResult(tx -> jdbc.update("INSERT INTO " + table + """
                     (kind, symbol, data, fetched_at) VALUES (?, ?, ?::jsonb, now())
                    ON CONFLICT (kind, symbol) DO UPDATE SET data = excluded.data, fetched_at = excluded.fetched_at""",
                    kind, symbol, json.writeValueAsString(value)));
        } catch (DataAccessException e) {
            log.warn("No se pudo guardar {} de {}: {}", kind, symbol, reason(e));
        }
    }

    /** El dato guardado (puede ser el JSON {@code null}: «la fuente no tiene») o null si no hay fila. */
    public Row find(String kind, String symbol) {
        try {
            List<Row> rows = outside.execute(tx -> jdbc.query("SELECT data::text, fetched_at FROM " + table + " WHERE kind = ? AND symbol = ?",
                    (rs, i) -> new Row(json.readTree(rs.getString(1)), toMillis(rs.getTimestamp(2))), kind, symbol));
            return rows.isEmpty() ? null : rows.getFirst();
        } catch (DataAccessException e) {
            log.warn("No se pudo leer {} de {}: {}", kind, symbol, reason(e));
            return null;
        }
    }

    /** Las filas guardadas de varios símbolos de una vez (los que no tienen fila no salen). */
    public java.util.Map<String, Row> findAll(String kind, List<String> symbols) {
        java.util.Map<String, Row> out = new java.util.HashMap<>();
        if (symbols.isEmpty()) return out;
        String marks = String.join(",", java.util.Collections.nCopies(symbols.size(), "?"));
        Object[] args = new Object[symbols.size() + 1];
        args[0] = kind;
        for (int i = 0; i < symbols.size(); i++) args[i + 1] = symbols.get(i);
        try {
            outside.executeWithoutResult(tx -> jdbc.query("SELECT symbol, data::text, fetched_at FROM " + table + " WHERE kind = ? AND symbol IN (" + marks + ")",
                    rs -> {
                        out.put(rs.getString(1), new Row(json.readTree(rs.getString(2)), toMillis(rs.getTimestamp(3))));
                    }, args));
        } catch (DataAccessException e) {
            log.warn("No se pudo leer {}: {}", kind, reason(e));
        }
        return out;
    }

    /**
     * Borra lo que lleva más de {@code olderThanDays} días sin renovarse y ya no sirve a nadie, como mucho
     * {@code limit} filas de una vez. La tabla no tenía borrado: una fila por símbolo y tipo (y por año de inicio en
     * los históricos diarios), también de lo que alguien abrió una vez desde el buscador.
     *
     * <p>Esta tabla es además el «último dato conocido» que se enseña cuando todas las fuentes fallan, así que la
     * antigüedad sola no basta para borrar: un dato que lleva meses sin renovarse puede ser justo el de un valor que
     * las fuentes han dejado de dar, y entonces es lo único que queda. Se borra una fila vieja solo si:
     * <ul>
     *   <li>es una marca de «la fuente no tiene» (JSON {@code null}, lista vacía o histórico sin puntos): no es un
     *       dato, se vuelve a preguntar; o</li>
     *   <li>no es de los tipos de {@code keptKinds} (los que se prometen como reserva y no se pueden volver a pedir
     *       sin más) y su símbolo ya no está en la lista, la cartera ni los visitados de nadie: se puede volver a
     *       pedir a la fuente el día que alguien lo abra. Los cambios de divisa («…=X») no están en esas tablas y
     *       valoran las carteras: tampoco se tocan.</li>
     * </ul>
     *
     * @return filas borradas (0 si la base de datos falla: se reintenta en la siguiente pasada)
     */
    public int purge(int olderThanDays, java.util.Collection<String> keptKinds, int limit) {
        String kept = keptKinds.isEmpty() ? "" : "c.kind NOT IN ("
                + String.join(",", java.util.Collections.nCopies(keptKinds.size(), "?")) + ") AND ";
        String sql = "DELETE FROM " + table + " WHERE ctid IN (SELECT c.ctid FROM " + table + " c"
                + " WHERE c.fetched_at < now() - make_interval(days => ?) AND ("
                + "c.data = 'null'::jsonb OR c.data = '[]'::jsonb"
                + " OR (jsonb_typeof(c.data) = 'object' AND c.data -> 'points' = '[]'::jsonb)"
                + " OR (" + kept + "c.symbol NOT LIKE '%=X'"
                + " AND NOT EXISTS (SELECT 1 FROM " + watchItems + " w WHERE upper(w.symbol) = upper(c.symbol))"
                + " AND NOT EXISTS (SELECT 1 FROM " + instruments + " i WHERE upper(i.symbol) = upper(c.symbol))"
                + " AND NOT EXISTS (SELECT 1 FROM " + visited + " v WHERE upper(v.symbol) = upper(c.symbol))))"
                + " LIMIT ?)";
        List<Object> args = new java.util.ArrayList<>();
        args.add(olderThanDays);
        args.addAll(keptKinds);
        args.add(limit);
        try {
            Integer deleted = outside.execute(tx -> jdbc.update(sql, args.toArray()));
            return deleted == null ? 0 : deleted;
        } catch (DataAccessException e) {
            log.warn("No se pudo purgar la caché de mercado: {}", reason(e));
            return 0;
        }
    }

    /** {@code esquema.tabla}. El esquema viene de la configuración, no de fuera, pero se comprueba igual. */
    static String qualified(String schema, String table) {
        if (schema == null || !schema.matches("[a-z_][a-z0-9_]*")) {
            throw new IllegalArgumentException("Esquema de base de datos no válido: " + schema);
        }
        return schema + "." + table;
    }

    /** El error de PostgreSQL, que es lo que dice qué ha pasado (el de Spring solo repite la consulta). */
    static String reason(DataAccessException e) {
        return e.getMostSpecificCause().getMessage();
    }

    private static long toMillis(Timestamp t) {
        return t == null ? 0 : t.getTime();
    }
}
