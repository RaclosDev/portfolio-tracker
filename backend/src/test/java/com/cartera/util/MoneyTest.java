package com.cartera.util;

import org.junit.jupiter.api.Test;

import static org.assertj.core.api.Assertions.assertThat;

/** Los céntimos y los números en español, comunes con el navegador, están en ParityTest; aquí, lo que solo hace el servidor. */
class MoneyTest {

    @Test
    void loNoFinitoPasaTalCual() {
        assertThat(Money.cents(Double.NaN)).isNaN();
        assertThat(Money.cents(Double.POSITIVE_INFINITY)).isEqualTo(Double.POSITIVE_INFINITY);
        assertThat(Money.cents(Double.NEGATIVE_INFINITY)).isEqualTo(Double.NEGATIVE_INFINITY);
    }

    @Test
    void elCeroNegativoQuedaEnCero() {
        // -0,004 redondea a 0: sin signo, para que no salga «-0,00 €».
        assertThat(Double.doubleToRawLongBits(Money.cents(-0.004))).isEqualTo(Double.doubleToRawLongBits(0.0));
    }
}
