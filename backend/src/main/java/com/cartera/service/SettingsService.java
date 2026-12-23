package com.cartera.service;

import com.cartera.dto.Settings;
import com.cartera.exception.ApiException;
import com.cartera.exception.InvalidDataException;
import com.cartera.model.UserSettings;
import com.cartera.repository.UserSettingsRepository;
import com.cartera.util.JsonPatches;
import com.cartera.util.Moments;
import jakarta.validation.ConstraintViolation;
import com.github.benmanes.caffeine.cache.Cache;
import com.github.benmanes.caffeine.cache.Caffeine;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.node.ArrayNode;
import tools.jackson.databind.node.ObjectNode;

import java.time.Instant;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Set;
import java.util.UUID;
import java.util.function.Consumer;

/** Ajustes del usuario: lo guardado sobre los valores de serie, y cambios parciales con PATCH. */
@Service
@RequiredArgsConstructor
@Slf4j
public class SettingsService {

    private final UserSettingsRepository repository;
    private final JsonPatches patches;

    /**
     * Ajustes ya leídos, por su JSON guardado: se piden muchas veces por petición y en cada vuelta de avisos, y
     * mezclarlos con los de serie y validarlos cuesta más que la consulta. Al cambiar el JSON cambia la clave, así
     * que no hay que invalidar nada.
     */
    private final Cache<String, Settings> parsed = Caffeine.newBuilder().maximumSize(1_000).build();

    @Transactional(readOnly = true)
    public Settings get(UUID userId) {
        return repository.findById(userId).map(row -> parsed.get(row.getData(), data -> read(userId, data)))
                .orElse(Settings.DEFAULTS);
    }

    /** Aplica {@code patch} con la semántica de JSON Merge Patch: un {@code null} vuelve al valor de serie. */
    @Transactional
    public Settings update(UUID userId, JsonNode patch) {
        if (patch == null || !patch.isObject()) throw ApiException.badRequest("La petición no es válida.");
        return change(userId, next -> JsonPatches.mergeDeep(next, patch, defaults()), false);
    }

    /**
     * Los ajustes de una copia. Como {@link #update}, salvo que una hora o una fecha que no existe no hace fallar la
     * restauración: la copia la puede haber escrito la propia app antes de que se comprobaran. Si la cuenta ya la tiene,
     * se queda; si no, no se escribe (la hora sigue como estaba y el aviso de línea, que nunca llegó a sonar, no entra).
     */
    @Transactional
    public Settings restore(UUID userId, JsonNode patch) {
        return change(userId, next -> JsonPatches.mergeDeep(next, patch, defaults()), true);
    }

    /** Crea el aviso de precio {@code id} o cambia el que hay, en su sitio; los demás no se tocan. */
    @Transactional
    public Settings putPriceAlert(UUID userId, String id, JsonNode alert) {
        if (alert == null || !alert.isObject()) throw ApiException.badRequest("La petición no es válida.");
        ObjectNode value = ((ObjectNode) alert).deepCopy().put("id", id);
        return change(userId, next -> {
            ArrayNode alerts = (ArrayNode) next.get("priceAlerts");
            for (int i = 0; i < alerts.size(); i++) {
                if (hasId(alerts.get(i), id)) {
                    alerts.set(i, value);
                    return;
                }
            }
            alerts.add(value);
        }, false);
    }

    /** Quita el aviso de precio {@code id}, si está. */
    @Transactional
    public Settings deletePriceAlert(UUID userId, String id) {
        return change(userId, next -> next.withArray("priceAlerts").removeIf(a -> hasId(a, id)), false);
    }

    private static boolean hasId(JsonNode alert, String id) {
        return id.equals(alert.path("id").asString(null));
    }

    /** Cambia los ajustes guardados con la fila bloqueada (dos cambios a la vez se suman) y valida el resultado entero. */
    private Settings change(UUID userId, Consumer<ObjectNode> edit, boolean restoring) {
        repository.ensureExists(userId);
        UserSettings row = repository.findForUpdate(userId).orElseThrow();
        ObjectNode before = patches.tree(read(userId, row.getData()));
        ObjectNode next = before.deepCopy();
        edit.accept(next);
        Settings settings = patches.convert(next, Settings.class, null);
        ObjectNode checked = patches.tree(settings);
        List<String> impossible = undoImpossible(before, checked);
        if (!impossible.isEmpty()) {
            if (!restoring) throw new InvalidDataException(impossible);
            settings = patches.convert(checked, Settings.class, null);
        }
        row.setData(patches.write(settings));
        row.setUpdatedAt(Instant.now());
        return settings;
    }

    /**
     * Horas y fechas que no existen y que este cambio trae de nuevo: se deshacen en {@code next} y se devuelven como
     * errores. Solo se mira lo nuevo, al escribir: lo que ya estaba guardado se sigue leyendo y no impide cambiar lo
     * demás (hacerlo en la validación de {@link Settings} devolvería al de serie todos los avisos al leerlos).
     */
    private static List<String> undoImpossible(ObjectNode before, ObjectNode next) {
        List<String> issues = new ArrayList<>();
        ObjectNode notifications = (ObjectNode) next.get("notifications");
        for (String field : List.of("quietFrom", "quietTo", "dailySummaryAt")) {
            String value = notifications.get(field).asString();
            String old = before.get("notifications").get(field).asString();
            // «24:00» vale como final del silencio: las horas se comparan como texto.
            if (value.equals(old) || Moments.isTime(value) || (value.equals("24:00") && !field.equals("dailySummaryAt"))) continue;
            issues.add("notifications." + field + ": Esa hora no existe");
            notifications.put(field, old);
        }
        Set<String> stored = new HashSet<>();
        for (JsonNode alert : before.get("priceAlerts")) {
            stored.add(alert.path("line").path("t1").asString(""));
            stored.add(alert.path("line").path("t2").asString(""));
        }
        int[] index = {0};
        ((ArrayNode) next.get("priceAlerts")).removeIf(alert -> {
            int i = index[0]++;
            JsonNode line = alert.path("line");
            if (!line.isObject()) return false;
            for (String end : List.of("t1", "t2")) {
                String t = line.path(end).asString("");
                if (!Moments.exists(t) && !stored.contains(t)) {
                    issues.add("priceAlerts." + i + ".line." + end + ": Esa fecha no existe");
                    return true;
                }
            }
            return false;
        });
        return issues;
    }

    /**
     * Lo guardado se completa con los valores de serie. Si algún ajuste guardado ya no es válido
     * (cambió el formato en una versión nueva), solo ese vuelve al de serie.
     */
    private Settings read(UUID userId, String data) {
        try {
            ObjectNode tree = defaults();
            JsonPatches.mergeDeep(tree, patches.readTree(data), defaults());
            Settings settings = patches.read(patches.write(tree), Settings.class);
            Set<ConstraintViolation<Settings>> violations = patches.violations(settings);
            if (violations.isEmpty()) return settings;
            ObjectNode fallback = defaults();
            for (ConstraintViolation<Settings> v : violations) {
                String key = v.getPropertyPath().iterator().next().getName();
                tree.set(key, fallback.get(key));
            }
            log.warn("Ajustes de {} no válidos ({}); vuelven a los de serie.", userId, violations.size());
            return patches.read(patches.write(tree), Settings.class);
        } catch (RuntimeException e) {
            log.warn("Ajustes de {} ilegibles; se usan los de serie.", userId, e);
            return Settings.DEFAULTS;
        }
    }

    private ObjectNode defaults() {
        return patches.tree(Settings.DEFAULTS);
    }
}
