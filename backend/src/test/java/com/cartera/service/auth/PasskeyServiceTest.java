package com.cartera.service.auth;

import org.junit.jupiter.api.Test;

import static org.assertj.core.api.Assertions.assertThat;

class PasskeyServiceTest {

    @Test
    void namesAreCleanedAndCut() {
        assertThat(PasskeyService.cleanName(null)).isEqualTo("Llave de acceso");
        assertThat(PasskeyService.cleanName("  ")).isEqualTo("Llave de acceso");
        assertThat(PasskeyService.cleanName(" iPhone\u0007 ")).isEqualTo("iPhone");
        assertThat(PasskeyService.cleanName("x".repeat(80))).hasSize(PasskeyService.MAX_NAME_LENGTH);
    }
}
