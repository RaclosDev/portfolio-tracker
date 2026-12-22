package com.cartera.config;

import org.junit.jupiter.api.Test;
import org.junit.jupiter.params.ParameterizedTest;
import org.junit.jupiter.params.provider.ValueSource;

import java.time.Duration;

import static org.assertj.core.api.Assertions.assertThat;
import static org.junit.jupiter.api.Assertions.assertTimeout;

/** Qué direcciones reciben la página de la app y cuáles un 404 sin nada. */
class SpaWebConfigTest {

    @ParameterizedTest
    @ValueSource(strings = {"", "demo", "cartera/SAN.MC", "valor/BRK.B", "demo/cartera/VUSA.L", "no-existe", "valor/0P0000X.F",
            "html", "php", "apis", "un.html/dentro"})
    void routesGetTheApp(String path) {
        assertThat(SpaWebConfig.servesIndex(path)).isTrue();
    }

    @ParameterizedTest
    @ValueSource(strings = {"api", "api/x", ".env", ".git/config", "a/.git/config", "a.b/.env", "index.php", "INDEX.PHP5",
            "config.yml", "perdido.PNG", "assets/x.js", "copia.sql.gz", "v3/api-docs", "V2/api-docs/x", "swagger-ui/a",
            "wp-login", "actuator/env"})
    void filesProbesAndApiDoNot(String path) {
        assertThat(SpaWebConfig.servesIndex(path)).isFalse();
    }

    /** Con la expresión de antes, una dirección así costaba el cuadrado de su longitud. */
    @Test
    void aHugeAddressIsCheap() {
        String path = "./".repeat(200_000) + "\n";
        assertTimeout(Duration.ofSeconds(1), () -> assertThat(SpaWebConfig.servesIndex(path)).isFalse());
        assertTimeout(Duration.ofSeconds(1), () -> assertThat(SpaWebConfig.servesIndex("a.".repeat(200_000) + "\n")).isTrue());
    }
}
