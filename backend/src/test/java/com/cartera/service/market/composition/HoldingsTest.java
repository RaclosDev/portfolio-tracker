package com.cartera.service.market.composition;

import com.cartera.dto.market.FundHolding;
import com.cartera.service.market.FakeMarketHttp;
import com.cartera.service.market.MarketHttp;
import com.cartera.service.market.MarketSourceException;
import org.junit.jupiter.api.Test;

import java.net.http.HttpClient;
import java.util.ArrayList;
import java.util.List;
import java.util.Map;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/** Limpieza común de las composiciones y lectura de las respuestas (auditoría del 20-dic, T4). */
class HoldingsTest {

    private static final HttpClient CLIENT = MarketHttp.noRedirectClient();

    @Test
    void descartaPesosImposiblesRepetidosYSinNombreYOrdenaPorPeso() {
        CompositionSource.Result r = Holdings.clean(List.of(
                new FundHolding("Apple", "US0378331005", null, 0.04),
                new FundHolding("NVIDIA", "US67066G1040", null, 0.051234567),
                new FundHolding("Apple Inc (otra línea)", "US0378331005", null, 0.01),
                new FundHolding("microsoft", null, null, 0.03),
                new FundHolding("Microsoft", null, null, 0.02),
                new FundHolding("", null, null, 0.1),
                new FundHolding(null, null, null, 0.1),
                new FundHolding("Negativo", null, null, -0.01),
                new FundHolding("Más del total", null, null, 1.5),
                new FundHolding("NaN", null, null, Double.NaN)), "2026-11-30");
        // Repetido por ISIN o, sin él, por nombre sin mayúsculas: vale el primero. Pesos a seis decimales.
        assertThat(r.holdings()).containsExactly(
                new FundHolding("NVIDIA", "US67066G1040", null, 0.051235),
                new FundHolding("Apple", "US0378331005", null, 0.04),
                new FundHolding("microsoft", null, null, 0.03));
        assertThat(r.asOf()).isEqualTo("2026-11-30");
    }

    @Test
    void unaFechaMalFormadaSeQuitaPeroNoLaComposicion() {
        CompositionSource.Result r = Holdings.clean(List.of(new FundHolding("A", null, null, 0.5)), "30/11/2026");
        assertThat(r.holdings()).hasSize(1);
        assertThat(r.asOf()).isNull();
        assertThat(Holdings.clean(List.of(new FundHolding("A", null, null, 0.5)), null).asOf()).isNull();
    }

    @Test
    void siSumaMasDelCienONoQuedaNadaNoEsUnaComposicion() {
        assertThat(Holdings.clean(List.of(new FundHolding("A", null, null, 0.6), new FundHolding("B", null, null, 0.43)), null))
                .isNull();
        // Un 2 % de margen por redondeos de la fuente.
        assertThat(Holdings.clean(List.of(new FundHolding("A", null, null, 0.6), new FundHolding("B", null, null, 0.415)), null))
                .isNotNull();
        assertThat(Holdings.clean(List.of(new FundHolding("A", null, null, 0)), null)).isNull();
        assertThat(Holdings.clean(List.of(), null)).isNull();
    }

    @Test
    void seDanLasMayoresHastaElTope() {
        List<FundHolding> many = new ArrayList<>();
        for (int i = 1; i <= 40; i++) many.add(new FundHolding("Empresa " + i, null, null, i / 1000.0));
        CompositionSource.Result r = Holdings.clean(many, null);
        assertThat(r.holdings()).hasSize(Holdings.MAX_HOLDINGS);
        assertThat(r.holdings().getFirst().name()).isEqualTo("Empresa 40");
        assertThat(Holdings.clean(many, null, 5).holdings()).extracting(FundHolding::name)
                .containsExactly("Empresa 40", "Empresa 39", "Empresa 38", "Empresa 37", "Empresa 36");
    }

    @Test
    void camposDeTextoNumeroEIsin() {
        FakeMarketHttp http = new FakeMarketHttp();
        var n = http.readTree("{\"a\":\"  x \",\"b\":\"   \",\"c\":3,\"d\":\"3\",\"i\":\"ie00b4l5y983\",\"j\":\"ES123\"}");
        assertThat(Holdings.str(n, "a")).isEqualTo("x");
        assertThat(Holdings.str(n, "b")).isNull();
        assertThat(Holdings.str(n, "c")).isNull();
        assertThat(Holdings.num(n, "c")).isEqualTo(3.0);
        assertThat(Holdings.num(n, "d")).isNull();
        assertThat(Holdings.isinOrNull(n, "i")).isEqualTo("IE00B4L5Y983");
        assertThat(Holdings.isinOrNull(n, "j")).isNull();
        assertThat(Holdings.str(null, "a")).isNull();
    }

    @Test
    void un404EsQueNoLoConoceYOtroErrorLanzaConElCodigo() {
        FakeMarketHttp http = new FakeMarketHttp().on("/no", 404, "").on("/mal", 502, "Bad Gateway").on("/bien", "{\"ok\":true}");
        assertThat(Holdings.fetch(http, CLIENT, "https://x.test/no", Map.of(), "Prueba")).isNull();
        assertThat(Holdings.fetchJson(http, CLIENT, "https://x.test/no", Map.of(), "Prueba")).isNull();
        assertThat(Holdings.fetchJson(http, CLIENT, "https://x.test/bien", Map.of(), "Prueba").get("ok").asBoolean()).isTrue();
        assertThatThrownBy(() -> Holdings.fetch(http, CLIENT, "https://x.test/mal", Map.of(), "Prueba"))
                .isInstanceOfSatisfying(MarketSourceException.class, e -> {
                    assertThat(e.status()).isEqualTo(502);
                    assertThat(e.getMessage()).isEqualTo("Prueba HTTP 502");
                });
    }
}
