package com.cartera.service.market;

import org.junit.jupiter.api.Test;

import java.util.concurrent.atomic.AtomicLong;

import static org.assertj.core.api.Assertions.assertThat;

class SymbolMissesTest {

    private final AtomicLong nanos = new AtomicLong();
    private final SymbolMisses misses = new SymbolMisses(nanos::get);

    @Test
    void caducan() {
        misses.add("NOPE");
        nanos.set(SymbolMisses.TTL.toNanos() - 1);
        assertThat(misses.contains("NOPE")).isTrue();
        nanos.set(SymbolMisses.TTL.toNanos());
        assertThat(misses.contains("NOPE")).isFalse();
    }

    @Test
    void tienenTope() {
        for (int i = 0; i < SymbolMisses.MAX * 2; i++) misses.add("X" + i);
        assertThat(misses.size()).isLessThanOrEqualTo(SymbolMisses.MAX);
    }
}
