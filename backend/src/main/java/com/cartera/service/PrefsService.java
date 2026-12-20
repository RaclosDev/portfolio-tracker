package com.cartera.service;

import com.cartera.exception.ApiException;
import com.cartera.model.UserSettings;
import com.cartera.repository.UserSettingsRepository;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import tools.jackson.core.JacksonException;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;
import tools.jackson.databind.node.ObjectNode;

import java.util.Map;
import java.util.UUID;
import java.util.regex.Pattern;

/**
 * Preferencias de uso de la interfaz, iguales en todos los dispositivos de la cuenta: indicadores y vista del
 * gráfico, orden y filtros de las tablas… Es un mapa clave → valor JSON que interpreta el navegador (cada pantalla
 * valida lo suyo); aquí solo se limita el tamaño. Los dibujos del gráfico van aparte, por valor.
 */
@Service
@RequiredArgsConstructor
@Slf4j
public class PrefsService {

    static final int MAX_KEYS = 300;
    static final int MAX_BYTES = 64 * 1024;
    private static final Pattern KEY = Pattern.compile("[A-Za-z0-9._:-]{1,80}");

    private final UserSettingsRepository repository;
    private final JsonMapper json;

    @Transactional(readOnly = true)
    public ObjectNode get(UUID userId) {
        return repository.findById(userId).map(row -> parse(userId, row.getPrefs())).orElseGet(json::createObjectNode);
    }

    /** Fusiona {@code patch}: cada clave se sustituye por su valor y un {@code null} la borra. */
    @Transactional
    public ObjectNode update(UUID userId, JsonNode patch) {
        if (patch == null || !patch.isObject()) throw ApiException.badRequest("Las preferencias tienen que ser un objeto.");
        repository.ensureExists(userId);
        UserSettings row = repository.findForUpdate(userId).orElseThrow();
        ObjectNode prefs = parse(userId, row.getPrefs());
        for (Map.Entry<String, JsonNode> e : patch.properties()) {
            if (!KEY.matcher(e.getKey()).matches()) throw ApiException.badRequest("Nombre de preferencia no válido.");
            if (e.getValue().isNull()) prefs.remove(e.getKey());
            else prefs.set(e.getKey(), e.getValue());
        }
        if (prefs.size() > MAX_KEYS) throw ApiException.badRequest("Demasiadas preferencias guardadas.");
        String text = json.writeValueAsString(prefs);
        if (text.length() > MAX_BYTES) throw ApiException.badRequest("Las preferencias ocupan demasiado.");
        row.setPrefs(text);
        return prefs;
    }

    private ObjectNode parse(UUID userId, String text) {
        try {
            if (json.readTree(text) instanceof ObjectNode o) return o;
        } catch (JacksonException e) {
            log.warn("Preferencias de {} ilegibles; se empieza de cero.", userId);
        }
        return json.createObjectNode();
    }
}
