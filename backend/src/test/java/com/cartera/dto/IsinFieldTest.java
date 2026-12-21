package com.cartera.dto;

import com.cartera.dto.portfolio.InstrumentRequest;
import jakarta.validation.Validation;
import jakarta.validation.Validator;
import org.junit.jupiter.api.Test;

import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;

/**
 * El campo ISIN de lo que se guarda (valor vigilado, valor de la cartera, visitado): solo letras y números. Entra un
 * ISIN y también otros códigos que alguien haya escrito a mano (un WKN); no entra nada que pueda cambiar una URL.
 */
class IsinFieldTest {

    private static final Validator VALIDATOR = Validation.buildDefaultValidatorFactory().getValidator();

    private static ItemRequest item(String isin) {
        return new ItemRequest(1L, "IWDA.AS", null, isin, null, null, null, null, null, null, null, null, null, null, null,
                null, null, null, null);
    }

    private static InstrumentRequest instrument(String isin) {
        return new InstrumentRequest("IWDA", "IWDA.AS", null, null, "EUR", isin, null, null);
    }

    private static VisitedRequest visited(String isin) {
        return new VisitedRequest("IWDA.AS", null, null, null, isin);
    }

    private static boolean valid(Object dto) {
        return VALIDATOR.validate(dto).isEmpty();
    }

    @Test
    void anIsinAnotherPlainCodeOrNothingAreAccepted() {
        for (String ok : new String[]{"IE00B4L5Y983", "ie00b4l5y983", "A0RPWH", "037833100", "", null}) {
            assertThat(valid(item(ok))).as("valor vigilado: %s", ok).isTrue();
            assertThat(valid(instrument(ok))).as("valor de la cartera: %s", ok).isTrue();
            assertThat(valid(visited(ok))).as("visitado: %s", ok).isTrue();
        }
    }

    /** Los símbolos de otras fuentes (BORSA:2FADB…, 0P0000XXXX.F) van en el campo del símbolo, no en este. */
    @Test
    void whatCouldChangeAUrlIsRejected() {
        for (String bad : List.of("../x", "A/B", "X?y=1", "IE00B4L5Y98#", "A B", "A.B", "BORSA:2FADB", "IE00%2F", "IE00B4L5Y9831")) {
            assertThat(valid(item(bad))).as("valor vigilado: %s", bad).isFalse();
            assertThat(valid(instrument(bad))).as("valor de la cartera: %s", bad).isFalse();
            assertThat(valid(visited(bad))).as("visitado: %s", bad).isFalse();
        }
        assertThat(VALIDATOR.validate(item("../x")).iterator().next().getMessage()).contains("letras y números");
    }
}
