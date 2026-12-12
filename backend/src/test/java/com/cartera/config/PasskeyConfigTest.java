package com.cartera.config;

import org.junit.jupiter.api.Test;

import static org.assertj.core.api.Assertions.assertThat;

class PasskeyConfigTest {

    @Test
    void theDomainComesFromThePublicUrl() {
        assertThat(PasskeyConfig.rpId("", "https://cartera.raclos.es")).isEqualTo("cartera.raclos.es");
        assertThat(PasskeyConfig.rpId(null, "http://localhost:5173")).isEqualTo("localhost");
        assertThat(PasskeyConfig.rpId(" raclos.es ", "https://cartera.raclos.es")).isEqualTo("raclos.es");
    }

    @Test
    void theOriginsDefaultToThePublicUrl() {
        assertThat(PasskeyConfig.origins("", "https://cartera.raclos.es/")).containsExactly("https://cartera.raclos.es");
        assertThat(PasskeyConfig.origins("https://a.test, https://b.test", "https://cartera.raclos.es"))
                .containsExactlyInAnyOrder("https://a.test", "https://b.test");
    }
}
