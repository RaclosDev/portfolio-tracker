package com.cartera.service.backup;

import tools.jackson.databind.JsonNode;
import tools.jackson.databind.node.ArrayNode;
import tools.jackson.databind.node.ObjectNode;

import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;

/**
 * Las preferencias que nombran listas y operaciones por su número. Al restaurar, listas y operaciones se crean de nuevo
 * con otros números: sin pasarlas a los nuevos, el orden y los filtros de cada lista se perdían y el efectivo escrito
 * volvía a sumar (o restar) operaciones que ya contaba.
 */
final class CopiedIds {

    /** «cartera.efectivo» de la web (ver {@code CashBalance} en {@code plan.ts}). */
    static final String CASH = "cartera.efectivo";
    private static final List<String> BY_LIST = List.of("watchlist.orden.", "watchlist.filtros.");

    /** Una operación restaurada: el número que tenía (null si no se sabe), el nuevo y su fecha. */
    record Restored(Long before, long now, String date) {
    }

    private CopiedIds() {
    }

    /** {@code lists}: número de antes → el nuevo. {@code operations}: null si la cartera no se ha tocado. */
    static ObjectNode translate(ObjectNode prefs, Map<Long, Long> lists, List<Restored> operations) {
        ObjectNode out = prefs.deepCopy();
        for (Map.Entry<String, JsonNode> e : prefs.properties()) {
            Long list = listOf(e.getKey());
            if (list == null) continue;
            out.remove(e.getKey());
        }
        // En otra vuelta: el número nuevo de una lista puede ser el de antes de otra.
        for (Map.Entry<String, JsonNode> e : prefs.properties()) {
            Long list = listOf(e.getKey());
            Long now = list == null ? null : lists.get(list);
            if (now != null) out.set(e.getKey().substring(0, e.getKey().lastIndexOf('.') + 1) + now, e.getValue());
        }
        if (operations != null && out.get(CASH) instanceof ObjectNode cash) {
            for (JsonNode balance : cash) {
                if (balance instanceof ObjectNode b) translateBalance(b, operations);
            }
        }
        return out;
    }

    /** El número de lista de una preferencia, o null si no es de una lista guardada («Visitados» y la 0 no lo son). */
    private static Long listOf(String key) {
        for (String prefix : BY_LIST) {
            String id = key.startsWith(prefix) ? key.substring(prefix.length()) : "";
            if (id.matches("[1-9][0-9]{0,17}")) return Long.valueOf(id);
        }
        return null;
    }

    /**
     * El saldo ya contaba las operaciones hasta {@code lastOpId} y las de {@code included}. Todas las restauradas tienen
     * un número mayor, así que las que contaba se nombran una a una; las anteriores al día del saldo no hacen falta
     * (la web no las mira).
     */
    private static void translateBalance(ObjectNode balance, List<Restored> operations) {
        JsonNode last = balance.path("lastOpId");
        JsonNode date = balance.path("date");
        if (!last.isNumber() || !date.isString()) return;
        Set<Long> included = new HashSet<>();
        for (JsonNode id : balance.path("included")) if (id.isNumber()) included.add(id.asLong());
        balance.put("lastOpId", 0);
        balance.remove("included");
        ArrayNode now = balance.arrayNode();
        for (Restored o : operations) {
            if (o.before() == null || o.date().compareTo(date.asString()) < 0) continue;
            if (o.before() <= last.asDouble() || included.contains(o.before())) now.add(o.now());
        }
        if (!now.isEmpty()) balance.set("included", now);
    }
}
