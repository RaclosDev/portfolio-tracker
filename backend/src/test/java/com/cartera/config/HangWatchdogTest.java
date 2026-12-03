package com.cartera.config;

import org.junit.jupiter.api.Test;

import static org.assertj.core.api.Assertions.assertThat;

class HangWatchdogTest {

    @Test
    void reiniciaSoloTrasLosFallosSeguidos() {
        var c = new HangWatchdog.Counter(4);
        assertThat(c.record(false)).isFalse();
        assertThat(c.record(false)).isFalse();
        assertThat(c.record(false)).isFalse();
        assertThat(c.record(false)).isTrue();
        assertThat(c.failures()).isEqualTo(4);
    }

    @Test
    void unaRespuestaBuenaVuelveACero() {
        var c = new HangWatchdog.Counter(4);
        c.record(false);
        c.record(false);
        c.record(false);
        assertThat(c.record(true)).isFalse();
        assertThat(c.failures()).isZero();
        assertThat(c.record(false)).isFalse();
    }

    @Test
    void avisaUnaSolaVez() {
        var c = new HangWatchdog.Counter(2);
        c.record(false);
        assertThat(c.record(false)).isTrue();
        assertThat(c.record(false)).isFalse();
    }

    @Test
    void elVolcadoIncluyeLosHilosVirtuales() throws Exception {
        var started = new java.util.concurrent.CountDownLatch(1);
        var release = new java.util.concurrent.CountDownLatch(1);
        Thread v = Thread.ofVirtual().name("virtual-de-prueba").start(() -> {
            started.countDown();
            try {
                release.await();
            } catch (InterruptedException ignored) {
            }
        });
        started.await();
        try {
            String dump = HangWatchdog.threadDump();
            assertThat(dump).contains(Thread.currentThread().getName()).contains("virtual-de-prueba");
        } finally {
            release.countDown();
            v.join();
        }
    }
}
