package com.cartera.service.market;

import com.cartera.dto.market.AnalystTargets;
import com.cartera.dto.market.Candle;
import com.cartera.dto.market.DailyHistory;
import com.cartera.dto.market.PriceJump;
import com.cartera.dto.market.PricePoint;
import com.cartera.dto.market.Quote;
import com.cartera.dto.market.Split;
import com.cartera.repository.MarketCacheRepository;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.ObjectProvider;
import tools.jackson.databind.json.JsonMapper;

import java.time.Duration;
import java.time.LocalDate;
import java.time.ZoneId;
import java.time.ZonedDateTime;
import java.util.HashMap;
import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Set;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.atomic.AtomicBoolean;
import java.util.stream.IntStream;

import static org.assertj.core.api.Assertions.assertThat;
import static org.junit.jupiter.api.Assertions.assertTimeoutPreemptively;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyList;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.ArgumentMatchers.startsWith;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.timeout;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

/** Qué no se vuelve a pedir enseguida (velas y consenso que fallan) y los saltos de precio que pueden ser un split. */
class MarketServiceRetryTest {

    private final MarketDataProvider provider = mock(MarketDataProvider.class);
    private final MarketCacheRepository cache = mock(MarketCacheRepository.class);
    private final JsonMapper json = JsonMapper.builder().build();
    @SuppressWarnings("unchecked")
    private final MarketService service = new MarketService(provider, cache, json, mock(ObjectProvider.class),
            mock(OpenFigiClient.class), 0, 12);

    // --- Primera carga: el último precio sin esperar a la fuente

    private static Quote quote(String symbol, double price, Duration age) {
        return new Quote(symbol, symbol, "EUR", price, null, null, null, null, "EQUITY", null, "CLOSED",
                java.time.Instant.now().minus(age).toString(), null, null, null, null, null, false, false);
    }

    private void savedQuotes(Quote... quotes) {
        Map<String, MarketCacheRepository.Row> rows = new HashMap<>();
        // La hora de la fila es la de escribirla (al apagar), no la del precio.
        for (Quote q : quotes) rows.put(q.symbol(), new MarketCacheRepository.Row(json.valueToTree(q), System.currentTimeMillis()));
        when(cache.findAll(eq("quote"), anyList())).thenReturn(rows);
    }

    @Test
    void laPrimeraCargaSaleConElUltimoPrecioYSeRenuevaDetrasConUnaSolaPeticion() throws Exception {
        savedQuotes(quote("SAN.MC", 10, Duration.ofMinutes(20)), quote("BBVA.MC", 20, Duration.ofMinutes(20)));
        CountDownLatch release = new CountDownLatch(1);
        when(provider.getQuotes(anyList())).thenAnswer(i -> {
            release.await(10, java.util.concurrent.TimeUnit.SECONDS);
            return List.of(quote("SAN.MC", 11, Duration.ZERO), quote("BBVA.MC", 21, Duration.ZERO));
        });
        MarketService live = live();
        List<String> both = List.of("SAN.MC", "BBVA.MC");

        for (int i = 0; i < 3; i++) {
            AtomicBoolean renew = new AtomicBoolean();
            Map<String, Quote> shown = assertTimeoutPreemptively(Duration.ofSeconds(3), () -> live.getLastQuotes(both, 45_000, renew));
            assertThat(shown.get("SAN.MC").price()).isEqualTo(10);
            assertThat(shown.values()).as("renovarse no es un fallo de la fuente").noneMatch(Quote::stale);
            assertThat(renew).isTrue();
        }
        verify(provider, timeout(3000)).getQuotes(anyList());
        release.countDown();
        // La segunda petición de la web (y los avisos) esperan a la que está en marcha y traen el precio nuevo.
        assertThat(live.getQuotes(both).get("SAN.MC").price()).isEqualTo(11);
        AtomicBoolean renew = new AtomicBoolean();
        assertThat(live.getLastQuotes(both, 45_000, renew).get("BBVA.MC").price()).isEqualTo(21);
        assertThat(renew).isFalse();
        verify(provider, times(1)).getQuotes(anyList());
    }

    @Test
    void unPrecioDeHaceHorasSeEsperaAunqueSeGuardaraAhora() {
        savedQuotes(quote("SAN.MC", 10, Duration.ofHours(9)));
        when(provider.getQuotes(anyList())).thenReturn(List.of(quote("SAN.MC", 5, Duration.ZERO))); // split 2:1 esta noche
        AtomicBoolean renew = new AtomicBoolean();

        assertThat(live().getLastQuotes(List.of("SAN.MC"), 45_000, renew).get("SAN.MC").price()).isEqualTo(5);
        assertThat(renew).isFalse();
    }

    @Test
    void unValorQueLaFuenteNoDaSoloHaceEsperarLaPrimeraVez() {
        savedQuotes(quote("SAN.MC", 10, Duration.ofMinutes(20)), quote("VIEJO.MC", 3, Duration.ofDays(90)));
        when(provider.getQuotes(anyList())).thenReturn(List.of());
        MarketService live = live();
        List<String> symbols = List.of("SAN.MC", "VIEJO.MC", "NADIE");
        assertThat(live.getLastQuotes(symbols, 45_000, new AtomicBoolean()).get("VIEJO.MC").stale()).isTrue();

        when(provider.getQuotes(anyList())).thenAnswer(i -> {
            Thread.sleep(5_000);
            return List.of();
        });
        Map<String, Quote> shown = assertTimeoutPreemptively(Duration.ofSeconds(3), () -> live.getLastQuotes(symbols, 45_000, new AtomicBoolean()));
        assertThat(shown.get("SAN.MC").stale()).isFalse();
        assertThat(shown.get("VIEJO.MC").stale()).as("este sí está sin actualizar").isTrue();
        assertThat(shown).doesNotContainKey("NADIE");
    }

    @Test
    void elCambioDeDivisaTampocoHaceEsperar() {
        savedQuotes(quote("EURUSD=X", 1.1, Duration.ofMinutes(20)));
        when(provider.getQuotes(anyList())).thenAnswer(i -> {
            Thread.sleep(5_000);
            return List.of();
        });
        MarketService live = live();
        AtomicBoolean renew = new AtomicBoolean();
        Set<String> stale = new HashSet<>();
        assertThat(assertTimeoutPreemptively(Duration.ofSeconds(3), () -> live.getLastFxRates("EUR", List.of("USD"), stale, renew)))
                .containsEntry("USD", 1.1);
        assertThat(renew).isTrue();
        assertThat(stale).isEmpty();
    }

    @SuppressWarnings("unchecked")
    private MarketService live() {
        return new MarketService(provider, cache, json, mock(ObjectProvider.class), mock(OpenFigiClient.class), 45, 12);
    }

    // --- P2-14: velas

    @Test
    void lasVelasDeUnSimboloQueNoExisteNoSePidenEnCadaVuelta() {
        when(provider.getCandles(eq("NOPE"), any())).thenThrow(new MarketSourceException("no existe"));
        when(provider.getCandles(eq("VACIO"), any())).thenReturn(List.of());
        for (String s : List.of("NOPE", "VACIO")) {
            for (int i = 0; i < 3; i++) assertThat(service.getCandles(s, null).candles()).isEmpty();
            verify(provider, times(1)).getCandles(eq(s), any());
            verify(cache, times(1)).find("candles-5y", s);
        }
    }

    @Test
    void lasVelasQueFallanPorUnaCaidaSiSeVuelvenAPedir() {
        when(provider.getCandles(eq("SAN.MC"), any())).thenThrow(MarketSourceException.unreachable("caída", null));
        service.getCandles("SAN.MC", null);
        service.getCandles("SAN.MC", null);
        verify(provider, times(2)).getCandles(eq("SAN.MC"), any());
    }

    // --- Histórico guardado primero

    private static final ZoneId NY = ZoneId.of("America/New_York");
    private static final DailyHistory CLOSES = new DailyHistory("EUR", List.of(new PricePoint("2026-12-21", 10)));

    private void savedCloses(ZonedDateTime fetched) {
        when(cache.find(startsWith("daily-v1-"), eq("SAN.MC")))
                .thenReturn(new MarketCacheRepository.Row(json.valueToTree(CLOSES), fetched.toInstant().toEpochMilli()));
        when(provider.getDailyHistory(eq("SAN.MC"), any())).thenReturn(new DailyHistory("EUR", List.of(new PricePoint("2026-12-22", 11))));
    }

    @Test
    void losCierresGuardadosTrasElUltimoCierreSalenYaYSeRenuevanDetrasUnaVez() {
        savedCloses(MarketService.lastUsClose(ZonedDateTime.now(NY)).plusSeconds(1));
        LocalDate from = LocalDate.now().minusYears(1);

        assertThat(service.getDailyHistorySaved("SAN.MC", from).points()).isEqualTo(CLOSES.points());
        service.getDailyHistorySaved("SAN.MC", from);
        // Con menos de una hora (justo tras el cierre) no hace falta renovar nada.
        boolean old = MarketService.lastUsClose(ZonedDateTime.now(NY)).isBefore(ZonedDateTime.now(NY).minusHours(1));
        verify(provider, timeout(3000).times(old ? 1 : 0)).getDailyHistory(eq("SAN.MC"), any());
    }

    @Test
    void losDeAntesDelUltimoCierreSePidenAntesDeContestar() {
        // Más de una hora antes: lo de hace menos vale tal cual, y en la hora siguiente al cierre la prueba fallaba.
        savedCloses(MarketService.lastUsClose(ZonedDateTime.now(NY)).minusMinutes(61));

        assertThat(service.getDailyHistorySaved("SAN.MC", LocalDate.now().minusYears(1)).points().getLast().c()).isEqualTo(11);
    }

    private void savedCandles(ZonedDateTime fetched) {
        when(cache.find(eq("candles-5y"), eq("SAN.MC"))).thenReturn(new MarketCacheRepository.Row(
                json.valueToTree(List.of(new Candle("2026-12-21", 10, 10, 10, 10))), fetched.toInstant().toEpochMilli()));
        when(provider.getCandles(eq("SAN.MC"), any())).thenReturn(List.of(new Candle("2026-12-22", 11, 11, 11, 11)));
    }

    @Test
    void elGraficoSaleConLasVelasGuardadasTrasElUltimoCierreSinEsperarALaFuente() {
        savedCandles(MarketService.lastUsClose(ZonedDateTime.now(NY)).plusSeconds(1));

        assertThat(service.getCandlesSaved("SAN.MC").candles().getLast().c()).isEqualTo(10);
        verify(provider, never()).getCandles(eq("SAN.MC"), any());
        // Quien necesita el dato exacto (la segunda petición de la web, los avisos) sigue preguntando a la fuente.
        assertThat(service.getCandles("SAN.MC", null).candles().getLast().c()).isEqualTo(11);
    }

    @Test
    void conVelasGuardadasDeAntesDelUltimoCierreElGraficoEspera() {
        savedCandles(MarketService.lastUsClose(ZonedDateTime.now(NY)).minusMinutes(1));

        var out = service.getCandlesSaved("SAN.MC");
        assertThat(out.candles().getLast().c()).isEqualTo(11);
        assertThat(out.renew()).isNull();
    }

    @Test
    void elUltimoCierreDeEstadosUnidosSaltaElFinDeSemanaYLasHorasDeSesion() {
        ZonedDateTime friday = ZonedDateTime.of(2026, 12, 18, 16, 30, 0, 0, NY);
        assertThat(MarketService.lastUsClose(friday.plusDays(2))).isEqualTo(friday);
        assertThat(MarketService.lastUsClose(friday.plusDays(3).minusHours(1))).isEqualTo(friday);
        assertThat(MarketService.lastUsClose(friday.plusDays(3).plusMinutes(1))).isEqualTo(friday.plusDays(3));
        // Desde Madrid, a las nueve de la mañana, el último es el de anoche.
        assertThat(MarketService.lastUsClose(ZonedDateTime.of(2026, 12, 22, 9, 0, 0, 0, ZoneId.of("Europe/Madrid"))))
                .isEqualTo(friday.plusDays(3));
    }

    // --- P3-20: consenso

    @Test
    void siYahooNoDaElConsensoSeSigueEnsenandoElUltimoConSuFechaYNoSeInsiste() {
        List<String> symbols = IntStream.range(0, 25).mapToObj(i -> "S" + i).toList();
        AnalystTargets saved = new AnalystTargets(100d, 100d, 120d, 80d, 10, "buy", 2d, null, null, null, null, null,
                "2026-12-14T08:00:00.000Z");
        Map<String, MarketCacheRepository.Row> rows = new HashMap<>();
        long yesterday = System.currentTimeMillis() - Duration.ofHours(24).toMillis();
        for (String s : symbols) rows.put(s, new MarketCacheRepository.Row(json.valueToTree(saved), yesterday));
        when(cache.findAll(anyString(), anyList())).thenReturn(rows);
        when(provider.getTargets(anyString())).thenThrow(new MarketSourceException("sin credencial"));
        service.targetsGapMs = 1;

        for (int i = 0; i < 20; i++) {
            Map<String, AnalystTargets> shown = service.getTargets(symbols, false);
            assertThat(shown).hasSize(25);
            assertThat(shown.values()).allSatisfy(t -> {
                assertThat(t.mean()).isEqualTo(100);
                assertThat(t.fetchedAt()).isEqualTo("2026-12-14T08:00:00.000Z");
            });
            assertTimeoutPreemptively(Duration.ofSeconds(2), () -> Thread.sleep(25));
        }
        // Tres fallos seguidos y el resto se deja para luego, en vez de 25 intentos cada cinco minutos.
        verify(provider, times(MarketService.TARGETS_GIVE_UP)).getTargets(anyString());
        verify(cache, never()).save(anyString(), anyString(), any());
    }

    // --- P3-8: saltos

    private void price(double price) {
        when(provider.getQuotes(anyList())).thenReturn(List.of(new Quote("SAN.MC", "Santander", "EUR", price, null, null,
                null, null, "EQUITY", null, "REGULAR", null, null, null, null, null, null, false, false)));
        assertThat(service.getQuotes(List.of("SAN.MC"), true, 0).get("SAN.MC").price()).isEqualTo(price);
    }

    @Test
    void unSaltoQueLaFuenteConfirmaEsUnSplit() {
        price(100);
        price(90);
        assertThat(service.recentJump("SAN.MC")).as("un 10 % es un día normal").isNull();
        verify(provider, never()).getSplits(anyString(), any(LocalDate.class));
        when(provider.getSplits(eq("SAN.MC"), any())).thenReturn(List.of(new Split("2026-12-21", 2)));
        price(46);
        PriceJump jump = service.recentJump("SAN.MC");
        assertThat(jump.split()).isEqualTo(2);
        assertThat(jump.before()).isEqualTo(90);
        assertThat(jump.after()).isEqualTo(46);
        service.recentJump("SAN.MC");
        verify(provider, times(1)).getSplits(anyString(), any(LocalDate.class));
    }

    /** La orden puesta el día del split o después no es anterior; un scrip o un split aún por llegar no cuentan. */
    @Test
    void losSplitsPublicadosDicenSiUnaOrdenEsDeAntesConUnaSolaPeticion() {
        LocalDate today = LocalDate.now(java.time.ZoneOffset.UTC);
        LocalDate split = today.minusDays(100);
        when(provider.getSplits(eq("SAN.MC"), any())).thenReturn(List.of(new Split(split.toString(), 2),
                new Split(today.minusDays(3).toString(), 1.03), new Split(today.plusDays(5).toString(), 3)));
        assertThat(service.splitAfter("SAN.MC", split.minusDays(1), today, true)).isTrue();
        assertThat(service.splitAfter("SAN.MC", split, today, true)).isFalse();
        assertThat(service.splitAfter("SAN.MC", split.plusDays(1), today, true)).isFalse();
        assertThat(service.splitAfter("SAN.MC", split.minusDays(1), today, false)).as("no sube el precio").isFalse();
        assertThat(service.getSplits("SAN.MC", today.minusDays(90))).extracting(Split::ratio).doesNotContain(2d);
        verify(provider, times(1)).getSplits(anyString(), any(LocalDate.class));

        when(provider.getSplits(eq("BBVA.MC"), any())).thenReturn(List.of(new Split(split.toString(), 0.1)));
        assertThat(service.splitAfter("BBVA.MC", split.minusDays(1), today, false)).as("contrasplit").isTrue();
        when(provider.getSplits(eq("ITX.MC"), any())).thenThrow(MarketSourceException.http(429, "HTTP 429"));
        assertThat(service.splitAfter("ITX.MC", split.minusDays(1), today, true)).as("sin fuente, como siempre").isFalse();
    }

    @Test
    void unaCaidaRealNoSeConfundeConUnSplit() {
        price(100);
        price(50);
        when(provider.getSplits(eq("SAN.MC"), any())).thenReturn(List.of());
        assertThat(service.recentJump("SAN.MC").split()).isNull();
        // Sin confirmar no se pregunta en cada vuelta.
        service.recentJump("SAN.MC");
        verify(provider, times(1)).getSplits(anyString(), any(LocalDate.class));
    }

    @Test
    void unSplitQueNoCasaConElSaltoNoLoExplica() {
        price(100);
        price(50);
        when(provider.getSplits(eq("SAN.MC"), any())).thenReturn(List.of(new Split("2026-12-18", 10)));
        assertThat(service.recentJump("SAN.MC").split()).isNull();
    }

    @Test
    void siNoSePuedeComprobarElSaltoSigueSinConfirmar() {
        price(100);
        price(50);
        when(provider.getSplits(eq("SAN.MC"), any())).thenThrow(MarketSourceException.http(429, "HTTP 429"));
        assertThat(service.recentJump("SAN.MC").split()).isNull();
    }
}
