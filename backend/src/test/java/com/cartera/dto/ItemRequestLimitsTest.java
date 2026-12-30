package com.cartera.dto;

import com.cartera.exception.ApiException;
import com.cartera.exception.InvalidDataException;
import com.cartera.util.JsonPatches;
import jakarta.validation.Validation;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;
import tools.jackson.databind.node.ObjectNode;

import java.nio.file.Files;
import java.nio.file.Path;
import java.util.Arrays;
import java.util.List;
import java.util.Map;
import java.util.TreeSet;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * Lo que admite cada campo de un valor, justo dentro y justo fuera. Los mismos valores los prueba la web
 * ({@code importTable.limites.test.ts}): un límite que cambie solo aquí hace fallar esta prueba, porque una celda que la
 * web dejara pasar tumbaría el Excel entero.
 */
class ItemRequestLimitsTest {

    private static final Path CASES = Path.of("..", "frontend", "src", "lib", "importTable.limites.json");
    private static final JsonMapper JSON = JsonMapper.builder().build();
    private static final JsonPatches PATCHES = new JsonPatches(JSON, Validation.buildDefaultValidatorFactory().getValidator());

    @Test
    void everyFieldKeepsTheLimitsTheWebKnows() throws Exception {
        JsonNode cases = JSON.readTree(Files.readString(CASES));
        List<String> fields = Arrays.stream(ItemRequest.class.getRecordComponents()).map(c -> c.getName()).filter(f -> !f.equals("listId")).toList();
        assertThat(new TreeSet<>(cases.propertyNames())).isEqualTo(new TreeSet<>(fields));
        for (Map.Entry<String, JsonNode> field : cases.properties()) {
            field.getValue().get("vale").forEach(v -> assertThat(accepts(field.getKey(), v)).as("%s = %s", field.getKey(), v).isTrue());
            field.getValue().get("noVale").forEach(v -> assertThat(accepts(field.getKey(), v)).as("%s = %s", field.getKey(), v).isFalse());
        }
    }

    private static boolean accepts(String field, JsonNode value) {
        ObjectNode item = JSON.createObjectNode().put("listId", 1).put("symbol", "SAN.MC");
        if (value.has("letras")) item.put(field, "a".repeat(value.get("letras").asInt()));
        else item.set(field, value);
        try {
            PATCHES.convert(item, ItemRequest.class, null);
            return true;
        } catch (ApiException | InvalidDataException e) {
            return false;
        }
    }
}
