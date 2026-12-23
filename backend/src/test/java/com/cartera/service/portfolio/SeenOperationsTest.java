package com.cartera.service.portfolio;

import com.cartera.dto.portfolio.OperationRequest;
import com.cartera.model.OperationType;
import org.junit.jupiter.api.Test;

import static org.assertj.core.api.Assertions.assertThat;

class SeenOperationsTest {

    private static OperationRequest buy(String broker, double amount) {
        return new OperationRequest("2025-03-14", "SAN", OperationType.BUY, 10.0, 5.0, null, null, amount, null, null, null,
                broker, null, null, null, null, null, null, null);
    }

    private static boolean repeated(String saved, String imported) {
        SeenOperations seen = new SeenOperations();
        seen.add(buy(saved, 50));
        return seen.contains(buy(imported, 50));
    }

    @Test
    void sinBrokerEnUnaDeLasDosCoincideConCualquiera() {
        assertThat(repeated("ING", null)).isTrue();
        assertThat(repeated(null, "ING")).isTrue();
        assertThat(repeated("ING", " ing ")).isTrue();
        assertThat(repeated("ING", "DEGIRO")).isFalse();
        SeenOperations seen = new SeenOperations();
        seen.add(buy(null, 50));
        assertThat(seen.contains(buy(null, 51))).isFalse();
    }

    @Test
    void laHuellaDeLasCopiasSigueDistinguiendoElBroker() {
        assertThat(OperationService.fingerprint(buy("ING", 50))).isNotEqualTo(OperationService.fingerprint(buy(null, 50)));
    }
}
