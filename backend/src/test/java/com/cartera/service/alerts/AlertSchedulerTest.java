package com.cartera.service.alerts;

import org.junit.jupiter.api.Test;
import org.springframework.scheduling.annotation.Scheduled;

import java.time.Duration;

import static org.assertj.core.api.Assertions.assertThat;

class AlertSchedulerTest {

    /** Tras un despliegue el vigilante tiene que empezar enseguida: con 5_000 en segundos estaba 83 minutos parado. */
    @Test
    void laPrimeraVueltaEsEnSegundos() throws NoSuchMethodException {
        Scheduled s = AlertScheduler.class.getMethod("run").getAnnotation(Scheduled.class);
        Duration delay = Duration.of(s.initialDelay(), s.timeUnit().toChronoUnit());
        assertThat(delay).isPositive().isLessThanOrEqualTo(Duration.ofSeconds(30));
    }
}
