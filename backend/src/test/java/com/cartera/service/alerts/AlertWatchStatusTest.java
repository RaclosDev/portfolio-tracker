package com.cartera.service.alerts;

import org.junit.jupiter.api.Test;

import java.time.Instant;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;

class AlertWatchStatusTest {

    @Test
    void sinActividadTodoVacio() {
        Map<String, Object> s = new AlertWatchStatus().snapshot(true, false);
        assertThat(s).containsEntry("schedulerEnabled", true).containsEntry("rounds", 0L)
                .containsEntry("lastRoundAt", null).containsEntry("lastRoundMs", null);
        assertThat(push(s)).containsEntry("enabled", false).containsEntry("sent", 0L).containsEntry("lastFailure", null);
    }

    @Test
    void cuentaVueltasErroresYEnvios() {
        AlertWatchStatus status = new AlertWatchStatus();
        Instant t = Instant.parse("2026-11-30T10:00:00Z");
        status.round(t, 120);
        status.round(t.plusSeconds(10), 80);
        status.userError(t.plusSeconds(5));
        status.pushOk(t.plusSeconds(6));
        status.pushFailed(t.plusSeconds(7), "fcm.googleapis.com: HTTP 403");

        Map<String, Object> s = status.snapshot(true, true);
        assertThat(s).containsEntry("rounds", 2L).containsEntry("lastRoundAt", AlertRules.iso(t.plusSeconds(10)))
                .containsEntry("lastRoundMs", 80L).containsEntry("userErrors", 1L);
        assertThat(push(s)).containsEntry("sent", 1L).containsEntry("failed", 1L)
                .containsEntry("lastOkAt", AlertRules.iso(t.plusSeconds(6)))
                .containsEntry("lastFailure", "fcm.googleapis.com: HTTP 403");
    }

    @SuppressWarnings("unchecked")
    private static Map<String, Object> push(Map<String, Object> s) {
        return (Map<String, Object>) s.get("push");
    }
}
