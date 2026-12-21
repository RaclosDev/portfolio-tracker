package com.cartera.util;

import org.junit.jupiter.api.Test;

import static org.assertj.core.api.Assertions.assertThat;

/** Los céntimos comunes con el navegador están en ParityTest; aquí, lo que solo hace el servidor. */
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

    @Test
    void formatoEspanolComoElNavegador() {
        assertThat(Money.format(1234.5)).isEqualTo("1234,5");
        assertThat(Money.format(9999)).isEqualTo("9999");
        assertThat(Money.format(10_000)).isEqualTo("10.000");
        assertThat(Money.format(12_345.678912)).isEqualTo("12.345,6789");
        assertThat(Money.format(-12_345.5)).isEqualTo("-12.345,5");
        assertThat(Money.format(0.00004)).isEqualTo("0");
        assertThat(Money.format(3)).isEqualTo("3");
    }
}
