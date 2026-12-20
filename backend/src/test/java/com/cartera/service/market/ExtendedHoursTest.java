package com.cartera.service.market;

import com.cartera.dto.market.Candle;
import com.cartera.dto.market.Quote;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

import java.util.ArrayList;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;

class ExtendedHoursTest {

    private static final JsonMapper JSON = JsonMapper.builder().build();

    private static List<Candle> parse(String bars) {
        List<Candle> out = new ArrayList<>();
        for (JsonNode p : JSON.readTree(bars)) {
            Candle c = FinancialHubProvider.extendedCandle(p);
            if (c != null) out.add(c);
        }
        return FinancialHubProvider.labelSessions(out);
    }

    @Test
    void separaPreapertura_sesionYDespuesDelCierre() {
        List<Candle> c = parse("""
                [{"time":"2026-12-17T02:00:00.000Z","open":1,"high":1,"low":1,"close":1,"session":"overnight"},
                 {"time":"2026-12-17T12:00:00.000Z","open":1,"high":1,"low":1,"close":1,"session":"extended"},
                 {"time":"2026-12-17T20:55:00.000Z","open":1,"high":1,"low":1,"close":1,"session":"regular"},
                 {"time":"2026-12-17T21:30:00.000Z","open":1,"high":1,"low":1,"close":1,"session":"extended"}]""");
        assertThat(c).extracting(Candle::s).containsExactly("overnight", "pre", null, "post");
        assertThat(c.getFirst().t()).isEqualTo("2026-12-17T02:00Z");
    }

    @Test
    void elDespuesDelCierreQuePasaDeMedianocheSigueSiendoPost() {
        List<Candle> c = parse("""
                [{"time":"2026-12-16T20:55:00.000Z","open":1,"high":1,"low":1,"close":1,"session":"regular"},
                 {"time":"2026-12-17T00:30:00.000Z","open":1,"high":1,"low":1,"close":1,"session":"extended"},
                 {"time":"2026-12-17T11:00:00.000Z","open":1,"high":1,"low":1,"close":1,"session":"extended"},
                 {"time":"2026-12-17T14:30:00.000Z","open":1,"high":1,"low":1,"close":1,"session":"regular"}]""");
        assertThat(c).extracting(Candle::s).containsExactly(null, "post", "pre", null);
    }

    @Test
    void sinSesionDespuesSeMiraCuantoHaceDelUltimoCierre() {
        List<Candle> c = parse("""
                [{"time":"2026-12-17T20:55:00.000Z","open":1,"high":1,"low":1,"close":1,"session":"regular"},
                 {"time":"2026-12-17T22:00:00.000Z","open":1,"high":1,"low":1,"close":1,"session":"extended"},
                 {"time":"2026-12-18T12:00:00.000Z","open":1,"high":1,"low":1,"close":1,"session":"extended"},
                 {"time":"2026-12-18T12:05:00.000Z","close":-1,"session":"extended"}]""");
        assertThat(c).extracting(Candle::s).containsExactly(null, "post", "pre");
        assertThat(parse("""
                [{"time":"2026-12-18T12:00:00.000Z","open":1,"high":1,"low":1,"close":1,"session":"extended"}]"""))
                .extracting(Candle::s).containsExactly("pre");
    }

    @Test
    void elPrecioFueraDeHorarioSeComparaConElDeLaSesion() {
        Quote q = new Quote("AAPL", "Apple", "USD", 200d, 0.01, 198d, null, null, "EQUITY", "Nasdaq", "PRE",
                "x", null, null, null, null, null, false, false).withExtended(202, "2026-12-18T12:15Z");
        assertThat(q.extPrice()).isEqualTo(202d);
        assertThat(q.extChangePct()).isCloseTo(0.01, org.assertj.core.data.Offset.offset(1e-9));
        assertThat(q.withStale(true).withSymbol("X").extTime()).isEqualTo("2026-12-18T12:15Z");
    }

    @Test
    void laVelaYLaCotizacionSinHorarioAmpliadoNoSacanLosCamposNuevos() {
        assertThat(JSON.writeValueAsString(new Candle("2026-12-18", 1, 1, 1, 1))).doesNotContain("\"s\"");
        Quote q = new Quote("A", null, "USD", 1d, null, null, null, null, null, null, null, "x", null, null, null,
                null, null, false, false);
        assertThat(JSON.writeValueAsString(q)).doesNotContain("ext");
    }
}
