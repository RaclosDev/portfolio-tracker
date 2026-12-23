package com.cartera.service.portfolio;

import com.cartera.dto.portfolio.OperationRequest;

import java.util.HashMap;
import java.util.HashSet;
import java.util.Map;
import java.util.Set;

/**
 * Operaciones ya vistas al importar. Sin bróker en una de las dos, coincide con cualquiera: se pudo asignar después.
 * Igual que {@code seenOperations} en la web, que es quien avisa de «Posible duplicada».
 */
final class SeenOperations {

    private final Map<String, Set<String>> brokers = new HashMap<>();

    boolean contains(OperationRequest o) {
        Set<String> known = brokers.get(OperationService.movement(o));
        if (known == null) return false;
        String broker = OperationService.normalizeText(o.broker());
        return broker.isEmpty() || known.contains("") || known.contains(broker);
    }

    void add(OperationRequest o) {
        brokers.computeIfAbsent(OperationService.movement(o), k -> new HashSet<>()).add(OperationService.normalizeText(o.broker()));
    }
}
