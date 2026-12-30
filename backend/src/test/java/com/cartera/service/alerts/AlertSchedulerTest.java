package com.cartera.service.alerts;

import org.junit.jupiter.api.Test;
import org.springframework.scheduling.annotation.Scheduled;

import java.time.Duration;
import java.time.Instant;
import java.util.LinkedHashSet;
import java.util.List;
import java.util.Set;
import java.util.UUID;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;

import static org.assertj.core.api.Assertions.assertThat;
import static org.junit.jupiter.api.Assertions.assertTimeoutPreemptively;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyBoolean;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

class AlertSchedulerTest {

    /** Tras un despliegue el vigilante tiene que empezar enseguida: con 5_000 en segundos estaba 83 minutos parado. */
    @Test
    void laPrimeraVueltaEsEnSegundos() throws NoSuchMethodException {
        Scheduled s = AlertScheduler.class.getMethod("run").getAnnotation(Scheduled.class);
        Duration delay = Duration.of(s.initialDelay(), s.timeUnit().toChronoUnit());
        assertThat(delay).isPositive().isLessThanOrEqualTo(Duration.ofSeconds(30));
    }

    /** Lo que la instancia anterior apuntó mientras esta arrancaba se tiene que ver: se olvida lo leído antes. */
    @Test
    void trasElRelevoSeVuelveALeerLoQueApuntoLaAnterior() {
        AlertService alerts = mock(AlertService.class);
        AlertLease lease = mock(AlertLease.class);
        when(lease.claimed()).thenReturn(false, true);
        when(lease.claim()).thenReturn(true);
        AlertScheduler scheduler = new AlertScheduler(alerts, mock(AlertWorkset.class), new AlertWatchStatus(), lease);
        scheduler.run();
        verify(alerts, never()).forgetPrevious(); // la anterior puede estar acabando su última vuelta
        scheduler.run();
        scheduler.run();
        verify(alerts, times(1)).forgetPrevious();
    }

    /** Lo guardado en la instancia anterior cuando esta ya había leído las cuentas se ve un poco después, una sola vez. */
    @Test
    void pocoDespuesDelRelevoSeVuelveALeerTodoUnaVez() {
        AlertService alerts = mock(AlertService.class);
        AlertWorkset workset = mock(AlertWorkset.class);
        AlertLease lease = mock(AlertLease.class);
        when(lease.claimed()).thenReturn(false, true);
        when(lease.claim()).thenReturn(true);
        AlertScheduler scheduler = new AlertScheduler(alerts, workset, new AlertWatchStatus(), lease);
        scheduler.run();
        scheduler.run();
        scheduler.run();
        verify(workset, never()).reloadAll();

        scheduler = new AlertScheduler(alerts, workset, new AlertWatchStatus(), lease);
        when(lease.claimed()).thenReturn(false, true);
        scheduler.settle = Duration.ZERO;
        for (int i = 0; i < 5; i++) scheduler.run();
        verify(workset, times(1)).reloadAll();
        verify(alerts, times(3)).forgetPrevious();
    }

    /** P2-14: una cuenta cuya comprobación no acaba no deja sin avisos a las demás, y no se le encola otra encima. */
    @Test
    void unaCuentaLentaNoParaALasDemas() throws Exception {
        UUID slow = UUID.randomUUID();
        List<UUID> quick = List.of(UUID.randomUUID(), UUID.randomUUID());
        AlertService alerts = mock(AlertService.class);
        AlertWorkset workset = mock(AlertWorkset.class);
        Set<UUID> all = new LinkedHashSet<>(List.of(slow));
        all.addAll(quick);
        when(workset.users()).thenReturn(all);
        CountDownLatch release = new CountDownLatch(1);
        when(alerts.tick(eq(slow), any(), anyBoolean(), any())).thenAnswer(i -> {
            release.await(30, TimeUnit.SECONDS);
            return List.of();
        });
        AlertLease lease = mock(AlertLease.class);
        when(lease.claimed()).thenReturn(true);
        AlertWatchStatus status = new AlertWatchStatus();
        AlertScheduler scheduler = new AlertScheduler(alerts, workset, status, lease);
        scheduler.budget = Duration.ofMillis(100);
        try {
            assertTimeoutPreemptively(Duration.ofSeconds(10), () -> {
                scheduler.run();
                scheduler.run();
            });
            for (UUID id : quick) verify(alerts, times(2)).tick(eq(id), any(), anyBoolean(), any());
            verify(alerts, times(1)).tick(eq(slow), any(), anyBoolean(), any());
            // Si no acabara nunca, el estado lo diría aunque las vueltas sigan.
            assertThat(status.stalled(Instant.now().plusSeconds(600), Duration.ofMinutes(5))).isTrue();
            assertThat(status.stalled(Instant.now(), Duration.ofMinutes(5))).isFalse();
        } finally {
            release.countDown();
        }
        assertTimeoutPreemptively(Duration.ofSeconds(10), () -> {
            while (status.stalled(Instant.now().plusSeconds(600), Duration.ofMinutes(5))) Thread.sleep(10);
        });
        scheduler.run();
        verify(alerts, times(2)).tick(eq(slow), any(), anyBoolean(), any());
    }
}
