package com.cartera.service.market;

import com.github.benmanes.caffeine.cache.Cache;
import com.github.benmanes.caffeine.cache.Caffeine;
import com.github.benmanes.caffeine.cache.Ticker;

import java.time.Duration;

/**
 * Símbolos que una fuente no tiene: durante un rato no se le vuelve a preguntar por ellos. Sin esto se pedían en cada
 * vuelta del vigilante (cada 10 s), y 20 ISIN que no existen la alargaban 10 s. Con tope y caducidad, porque salen de
 * lo que escribe el usuario. Solo para lo que es del símbolo: un 429 o una caída ya pausan la fuente entera.
 */
final class SymbolMisses {

    static final int MAX = 5_000;
    static final Duration TTL = Duration.ofHours(1);

    private final Cache<String, Boolean> missing;

    SymbolMisses() {
        this(Ticker.systemTicker());
    }

    SymbolMisses(Ticker ticker) {
        this.missing = Caffeine.newBuilder().maximumSize(MAX).expireAfterWrite(TTL).ticker(ticker).build();
    }

    boolean contains(String symbol) {
        return missing.getIfPresent(symbol) != null;
    }

    void add(String symbol) {
        missing.put(symbol, true);
    }

    long size() {
        missing.cleanUp();
        return missing.estimatedSize();
    }
}
