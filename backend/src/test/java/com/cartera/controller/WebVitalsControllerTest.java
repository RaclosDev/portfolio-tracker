package com.cartera.controller;

import com.cartera.controller.WebVitalsController.WebVitals;
import org.junit.jupiter.api.Test;

import static org.assertj.core.api.Assertions.assertThat;

class WebVitalsControllerTest {

    private final WebVitalsController vitals = new WebVitalsController();

    @Test
    void summarisesThe75thPercentileByDeviceAndPageAndStartsAgain() {
        for (double lcp : new double[] {900, 1200, 2400, 9000}) vitals.report(new WebVitals("movil", "lista", lcp, null, null));
        vitals.report(new WebVitals("escritorio", "cartera", 700.0, 3000.0, 0.02));

        assertThat(vitals.summary()).isEqualTo("escritorio cartera CLS ≤0.05 (1); escritorio cartera INP >2000 (1); "
                + "escritorio cartera LCP ≤1000 (1); movil lista LCP ≤2500 (4)");
        assertThat(vitals.summary()).isEmpty();
    }

    @Test
    void rejectsUnknownPagesAndIgnoresImpossibleValues() {
        assertThat(vitals.report(new WebVitals("movil", "/valor/SAN.MC", 1.0, null, null)).getStatusCode().value()).isEqualTo(400);
        assertThat(vitals.report(new WebVitals(null, "lista", 1.0, null, null)).getStatusCode().value()).isEqualTo(400);
        vitals.report(new WebVitals("movil", "lista", Double.NaN, -1.0, null));
        assertThat(vitals.summary()).isEmpty();
    }
}
