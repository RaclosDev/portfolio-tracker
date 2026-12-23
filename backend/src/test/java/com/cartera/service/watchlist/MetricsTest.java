package com.cartera.service.watchlist;

import com.cartera.dto.ItemResponse;
import com.cartera.dto.Settings;
import com.cartera.dto.WatchlistView.LevelStatus;
import com.cartera.dto.WatchlistView.RowMetrics;
import com.cartera.dto.market.Quote;
import org.junit.jupiter.api.Test;

import java.time.LocalDate;
import java.util.List;

import static org.assertj.core.api.Assertions.assertThat;

/** Los casos comunes con el navegador están en ParityTest; aquí, los bordes. */
class MetricsTest {

    private static final Settings.Bands BANDS = new Settings.Bands(5, 10, 20);
    private static final LocalDate TODAY = LocalDate.parse("2026-12-21");

    private static ItemResponse item(List<Double> buyPrices, Double investAmount, boolean orderActive, Double orderPrice,
                                     LocalDate orderUntil) {
        return new ItemResponse(1L, 1L, "SAN.MC", "SAN", null, null, buyPrices, null, null, investAmount, null,
                orderActive, orderPrice, orderUntil, List.of(), false, null, null, null, null, null, null);
    }

    private static Quote quote(Double price) {
        return new Quote("SAN.MC", "SAN", "EUR", price, null, null, null, null, null, null, null, null, null, null, null,
                null, null, false, false);
    }

    @Test
    void sinPrecioOPrecioNoPositivoNoSeSabe() {
        assertThat(Metrics.levelStatus(10, null, BANDS)).isEqualTo(LevelStatus.unknown);
        assertThat(Metrics.levelStatus(10, 0.0, BANDS)).isEqualTo(LevelStatus.unknown);
        assertThat(Metrics.levelStatus(10, -1.0, BANDS)).isEqualTo(LevelStatus.unknown);
    }

    @Test
    void tramosEnSusLimites() {
        assertThat(Metrics.levelStatus(10, 10.0, BANDS)).isEqualTo(LevelStatus.reached);
        assertThat(Metrics.levelStatus(10, 9.99, BANDS)).isEqualTo(LevelStatus.reached);
        assertThat(Metrics.levelStatus(95, 100.0, BANDS)).isEqualTo(LevelStatus.veryNear);
        assertThat(Metrics.levelStatus(90, 100.0, BANDS)).isEqualTo(LevelStatus.near);
        assertThat(Metrics.levelStatus(80, 100.0, BANDS)).isEqualTo(LevelStatus.far);
        assertThat(Metrics.levelStatus(79.9, 100.0, BANDS)).isEqualTo(LevelStatus.veryFar);
    }

    private static Quote quoteOf(String type, double price) {
        return new Quote("X", "X", "EUR", price, null, null, null, null, type, null, null, null, null, null, null,
                null, null, false, false);
    }

    @Test
    void lasCriptomonedasSeCompranEnFraccionesYLosIndicesNoSeCompran() {
        // Los mismos números que calc.test.ts.
        RowMetrics btc = Metrics.compute(item(List.of(55000.0), 2500.0, false, null, null),
                quoteOf("CRYPTOCURRENCY", 61234.56), null, 1.0, Settings.DEFAULTS, TODAY);
        assertThat(btc.shares()).isEqualTo(0.04545454);
        assertThat(btc.netBase()).isCloseTo(2500, org.assertj.core.api.Assertions.within(0.01));
        for (String type : List.of("INDEX", "CURRENCY")) {
            RowMetrics m = Metrics.compute(item(List.of(11000.0), 2500.0, false, null, null), quoteOf(type, 12345), null,
                    1.0, Settings.DEFAULTS, TODAY);
            assertThat(m.sharesCalc()).isNull();
            assertThat(m.shares()).isNull();
            assertThat(m.netBase()).isNull();
        }
        assertThat(Metrics.compute(item(List.of(10.0), 1005.0, false, null, null), quoteOf("EQUITY", 12), null, 1.0,
                Settings.DEFAULTS, TODAY).shares()).isEqualTo(101);
    }

    @Test
    void elMejorEstadoEsElMasUrgente() {
        assertThat(Metrics.bestStatus(List.of())).isEqualTo(LevelStatus.unknown);
        assertThat(Metrics.bestStatus(List.of(LevelStatus.far, LevelStatus.reached, LevelStatus.near)))
                .isEqualTo(LevelStatus.reached);
    }

    @Test
    void unCambioACeroCuentaComoSinCambio() {
        // Como en JavaScript: 0 no es un cambio válido, así que no hay acciones calculadas ni importe en euros.
        RowMetrics m = Metrics.compute(item(List.of(10.0), null, false, null, null), quote(11.0), null, 0.0,
                Settings.DEFAULTS, TODAY);
        assertThat(m.sharesCalc()).isNull();
        assertThat(m.shares()).isNull();
        assertThat(m.netBase()).isNull();
        assertThat(m.investAmount()).isEqualTo(Settings.DEFAULTS.defaultInvest());
    }

    @Test
    void laOrdenSoloCuentaSiEstaActivaYConPrecio() {
        // Orden inactiva: el precio de entrada es el primer nivel; la fecha no da días.
        RowMetrics inactiva = Metrics.compute(item(List.of(10.0, 8.0), 1000.0, false, 9.0, TODAY.plusDays(3)),
                quote(12.0), null, 1.0, Settings.DEFAULTS, TODAY);
        assertThat(inactiva.entryPrice()).isEqualTo(10.0);
        assertThat(inactiva.orderDaysLeft()).isNull();
        assertThat(inactiva.orderExpired()).isFalse();
        // Activa pero sin precio: también el primer nivel; vence hoy, así que no ha caducado.
        RowMetrics sinPrecio = Metrics.compute(item(List.of(10.0), 1000.0, true, null, TODAY), quote(12.0), null, 1.0,
                Settings.DEFAULTS, TODAY);
        assertThat(sinPrecio.entryPrice()).isEqualTo(10.0);
        assertThat(sinPrecio.orderDaysLeft()).isZero();
        assertThat(sinPrecio.orderExpired()).isFalse();
        // Sin niveles ni orden: no hay precio de entrada ni acciones.
        RowMetrics vacio = Metrics.compute(item(List.of(), 1000.0, false, null, null), quote(12.0), null, 1.0,
                Settings.DEFAULTS, TODAY);
        assertThat(vacio.entryPrice()).isNull();
        assertThat(vacio.shares()).isNull();
        assertThat(vacio.nearestDistancePct()).isNull();
    }
}
