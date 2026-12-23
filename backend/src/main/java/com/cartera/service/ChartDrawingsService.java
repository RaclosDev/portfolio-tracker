package com.cartera.service;

import com.cartera.dto.ChartDrawing;
import com.cartera.exception.ApiException;
import com.cartera.model.ChartDrawings;
import com.cartera.repository.ChartDrawingsRepository;
import com.cartera.util.Moments;
import jakarta.persistence.EntityManager;
import jakarta.validation.ConstraintViolation;
import jakarta.validation.Validator;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import tools.jackson.core.JacksonException;
import tools.jackson.core.type.TypeReference;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;
import tools.jackson.databind.node.ArrayNode;
import tools.jackson.databind.node.ObjectNode;

import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Locale;
import java.util.Set;
import java.util.UUID;

/** Dibujos del gráfico de velas de cada valor (soportes, resistencias, tendencias, canales). */
@Service
@RequiredArgsConstructor
@Slf4j
public class ChartDrawingsService {

    static final int MAX = 200;
    private static final TypeReference<List<ChartDrawing>> LIST = new TypeReference<>() {
    };

    private final ChartDrawingsRepository repository;
    private final JsonMapper json;
    private final Validator validator;
    private final EntityManager entityManager;

    /** Los dibujos y la versión con la que se han leído (la que el cliente devuelve al guardar). */
    public record Versioned(List<ChartDrawing> drawings, String version) {
    }

    /** Versión de un valor sin dibujos guardados todavía: distinta de cualquier fila existente. */
    static final String NEW = "new";

    /** Lo guardado, o una lista vacía si no hay nada o ya no se entiende. */
    @Transactional(readOnly = true)
    public Versioned get(UUID userId, String symbol) {
        return repository.findById(new ChartDrawings.Key(userId, key(symbol)))
                .map(row -> {
                    try {
                        return new Versioned(parse(json.readTree(row.getDrawings())), version(row));
                    } catch (JacksonException | ApiException e) {
                        log.warn("Dibujos de {} ilegibles: {}", symbol, e.getMessage());
                        return new Versioned(List.<ChartDrawing>of(), version(row));
                    }
                })
                .orElse(new Versioned(List.of(), NEW));
    }

    /**
     * Sustituye todos los dibujos del valor. Si llega {@code ifMatch} (la versión con la que el cliente leyó la lista)
     * y ya no es la actual, es un conflicto (409): otro dispositivo ha guardado después y no se le pisa en silencio.
     */
    @Transactional
    public Versioned save(UUID userId, String symbol, JsonNode body, String ifMatch) {
        List<ChartDrawing> drawings = parse(body);
        ChartDrawings existing = repository.findById(new ChartDrawings.Key(userId, key(symbol))).orElse(null);
        String current = existing == null ? NEW : version(existing);
        if (ifMatch != null && !matches(ifMatch, current)) {
            throw ApiException.conflict("Los dibujos de este valor han cambiado en otro sitio. Se han recargado; vuelve a hacer el cambio.");
        }
        Set<String> stored = dates(existing == null ? null : existing.getDrawings());
        for (ChartDrawing d : drawings) {
            for (ChartDrawing.Point p : d.points()) {
                // Solo lo nuevo: el cliente reenvía la lista entera, también un punto imposible que ya estuviera guardado.
                if (!Moments.exists(p.t()) && !stored.contains(p.t())) {
                    throw ApiException.badRequest("Dibujo no válido (la fecha " + p.t() + " no existe).");
                }
            }
        }
        String serialized = json.writeValueAsString(drawings);
        if (!drawings.isEmpty()) checkQuotas(userId, key(symbol), existing, serialized);
        ChartDrawings row = existing;
        if (row == null) {
            row = new ChartDrawings();
            row.setUserId(userId);
            row.setSymbol(key(symbol));
        }
        row.setDrawings(serialized);
        // saveAndFlush: la versión nueva (y un posible choque con otra petición a la vez) se conoce ya.
        row = repository.saveAndFlush(row);
        return new Versioned(drawings, version(row));
    }

    /**
     * Topes de dibujos por cuenta ({@link Quotas}): cuántos valores los tienen y cuánto ocupan entre todos. Solo frenan
     * lo que añade: quitar dibujos o cambiar los de un valor sin que ocupen más se puede siempre, también por encima
     * del tope.
     */
    private void checkQuotas(UUID userId, String symbol, ChartDrawings existing, String serialized) {
        // pg_column_size y no la longitud del texto: es lo que ocupa de verdad y no obliga a leer los dibujos enteros.
        Object[] others = (Object[]) entityManager.createNativeQuery("""
                        select count(*) filter (where drawings <> cast('[]' as jsonb)),
                               coalesce(sum(pg_column_size(drawings)), 0)
                        from {h-schema}chart_drawings where user_id = :userId and symbol <> :symbol""")
                .setParameter("userId", userId).setParameter("symbol", symbol).getSingleResult();
        long symbolsWithDrawings = ((Number) others[0]).longValue();
        long bytes = ((Number) others[1]).longValue();
        String before = existing == null ? "[]" : json.writeValueAsString(json.readTree(existing.getDrawings()));
        if (before.equals("[]")) Quotas.check(symbolsWithDrawings + 1, Quotas.MAX_DRAWING_SYMBOLS, "valores con dibujos");
        if (bytes + serialized.length() > Quotas.MAX_DRAWINGS_BYTES && serialized.length() > before.length()) {
            throw ApiException.limit("Has llegado al límite de espacio para dibujos de la cuenta. Borra dibujos de algún valor para añadir más.");
        }
    }

    private static String version(ChartDrawings row) {
        return String.valueOf(row.getVersion());
    }

    /** Compara con la cabecera If-Match: admite comillas, el prefijo débil {@code W/} y {@code *}. */
    private static boolean matches(String ifMatch, String current) {
        String value = ifMatch.trim();
        if (value.equals("*")) return true;
        if (value.startsWith("W/")) value = value.substring(2);
        if (value.length() >= 2 && value.startsWith("\"") && value.endsWith("\"")) value = value.substring(1, value.length() - 1);
        return value.equals(current);
    }

    /**
     * Los dibujos de una copia, listos para guardar: con el mismo formato y las mismas reglas que al dibujarlos. Los que
     * ya no valen se descartan de uno en uno, en vez de rechazar la copia entera: una copia antigua puede llevar un
     * dibujo que esta versión no entiende, y eso no puede impedir recuperar listas y cartera. Con la forma
     * equivocada o demasiados dibujos, sí se rechaza.
     */
    public String restorable(String symbol, JsonNode body) {
        if (body == null || !body.isArray()) throw ApiException.badRequest("Los dibujos de " + symbol + " tienen que ser una lista.");
        if (body.size() > MAX) throw ApiException.badRequest("Los dibujos de " + symbol + " son demasiados: como mucho " + MAX + " por valor.");
        List<ChartDrawing> valid = new ArrayList<>();
        for (JsonNode d : body) {
            try {
                valid.addAll(parse(json.createArrayNode().add(d)));
            } catch (ApiException e) {
                log.warn("Dibujo de {} descartado al restaurar: {}", symbol, e.getMessage());
            }
        }
        return json.writeValueAsString(valid);
    }

    /**
     * Antes de escribir los dibujos de una copia: fuera los que tienen una fecha que no existe y no estaba ya guardada
     * para ese valor ({@code current}, null si no hay). No rechaza la copia: la pudo escribir la propia app.
     */
    public String withoutNewImpossibleDates(String wanted, String current) {
        Set<String> stored = dates(current);
        ArrayNode kept = json.createArrayNode();
        for (JsonNode d : json.readTree(wanted)) {
            boolean ok = true;
            for (JsonNode p : d.path("points")) {
                String t = p.path("t").asString("");
                ok &= Moments.exists(t) || stored.contains(t);
            }
            if (ok) kept.add(d);
        }
        return json.writeValueAsString(kept);
    }

    /** Las fechas de los puntos de unos dibujos guardados. */
    private Set<String> dates(String drawings) {
        Set<String> dates = new HashSet<>();
        if (drawings == null) return dates;
        for (JsonNode d : json.readTree(drawings)) {
            for (JsonNode p : d.path("points")) dates.add(p.path("t").asString(""));
        }
        return dates;
    }

    /** Los topes de la cuenta ({@link Quotas}) tras restaurar una copia; si no caben, la restauración se deshace. */
    public void checkRestoredQuotas(UUID userId) {
        repository.flush();
        Object[] all = (Object[]) entityManager.createNativeQuery("""
                        select count(*) filter (where drawings <> cast('[]' as jsonb)),
                               coalesce(sum(pg_column_size(drawings)), 0)
                        from {h-schema}chart_drawings where user_id = :userId""")
                .setParameter("userId", userId).getSingleResult();
        Quotas.check(((Number) all[0]).longValue(), Quotas.MAX_DRAWING_SYMBOLS, "valores con dibujos");
        if (((Number) all[1]).longValue() > Quotas.MAX_DRAWINGS_BYTES) {
            throw ApiException.limit("Los dibujos de la copia ocupan más de lo que admite una cuenta.");
        }
    }

    private List<ChartDrawing> parse(JsonNode body) {
        if (body == null || !body.isArray()) throw ApiException.badRequest("Los dibujos tienen que ser una lista.");
        if (body.size() > MAX) throw ApiException.badRequest("Como mucho " + MAX + " dibujos por valor.");
        ArrayNode upgraded = json.createArrayNode();
        body.forEach(d -> upgraded.add(upgrade(d)));
        List<ChartDrawing> drawings;
        try {
            drawings = json.convertValue(upgraded, LIST);
        } catch (IllegalArgumentException | JacksonException e) {
            throw ApiException.badRequest("Los dibujos no son válidos.");
        }
        for (ChartDrawing d : drawings) {
            if (d == null) throw ApiException.badRequest("Dibujo no válido (vacío).");
            Set<ConstraintViolation<ChartDrawing>> errors = validator.validate(d);
            if (!errors.isEmpty()) {
                ConstraintViolation<ChartDrawing> first = errors.iterator().next();
                String field = first.getPropertyPath().toString();
                String why = field.isEmpty() || field.startsWith("pointCount") ? first.getMessage() : field + ": " + first.getMessage();
                throw ApiException.badRequest("Dibujo no válido (" + why + ").");
            }
        }
        return drawings;
    }

    /** Las líneas horizontales de antes guardaban {@code price} en vez de un punto. */
    private JsonNode upgrade(JsonNode d) {
        if (d instanceof ObjectNode o && o.has("price") && !o.has("points")) {
            ObjectNode copy = o.deepCopy();
            JsonNode price = copy.remove("price");
            copy.putArray("points").addObject().put("t", "1970-01-01").set("p", price);
            return copy;
        }
        return d;
    }

    private static String key(String symbol) {
        return symbol.trim().toUpperCase(Locale.ROOT);
    }
}
