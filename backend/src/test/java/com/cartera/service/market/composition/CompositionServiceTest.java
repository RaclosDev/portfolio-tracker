package com.cartera.service.market.composition;

import com.cartera.dto.market.FundComposition;
import com.cartera.dto.market.FundHolding;
import com.cartera.repository.MarketCacheRepository;
import com.cartera.service.market.MarketSourceException;
import com.cartera.service.market.OpenFigiClient;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.json.JsonMapper;

import java.util.List;
import java.util.Map;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyList;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

class CompositionServiceTest {

    @Test
    void aSlowOpenFigiDoesNotHoldBackTheCompositionAndTheTickerArrivesLater() throws Exception {
        CountDownLatch release = new CountDownLatch(1);
        OpenFigiClient figi = mock(OpenFigiClient.class);
        when(figi.homeTickers(anyList())).thenAnswer(i -> {
            release.await(10, TimeUnit.SECONDS);
            return Map.of("US4592001014", "IBM");
        });
        CompositionSource source = new CompositionSource() {
            @Override
            public String id() {
                return "prueba";
            }

            @Override
            public Result getComposition(Ref ref) {
                return new Result(List.of(new FundHolding("IBM", "US4592001014", null, 0.5)), null);
            }
        };
        CompositionService service = new CompositionService(List.of(source), mock(MarketCacheRepository.class),
                JsonMapper.builder().build(), figi);
        service.figiWaitMs = 100;

        long start = System.nanoTime();
        FundComposition first = service.getComposition(new CompositionSource.Ref("IE00B4L5Y983", "IWDA.AS"));
        long tookMs = TimeUnit.NANOSECONDS.toMillis(System.nanoTime() - start);

        // Sin esperar a OpenFIGI (que sigue en segundo plano): la composición sale, aún sin el ticker.
        assertThat(tookMs).isLessThan(5_000);
        assertThat(first.holdings().getFirst().ticker()).isNull();

        release.countDown();
        FundComposition later = null;
        for (int i = 0; i < 100; i++) {
            later = service.getComposition(new CompositionSource.Ref("IE00B4L5Y983", "IWDA.AS"));
            if ("IBM".equals(later.holdings().getFirst().ticker())) break;
            Thread.sleep(50);
        }
        assertThat(later.holdings().getFirst().ticker()).isEqualTo("IBM");
    }

    /** Una fuente que apunta con qué se le pregunta. */
    private static final class Recording implements CompositionSource {
        final List<Ref> asked = new java.util.ArrayList<>();

        @Override
        public String id() {
            return "prueba";
        }

        @Override
        public Result getComposition(Ref ref) {
            asked.add(ref);
            return new Result(List.of(new FundHolding("IBM", "US4592001014", "IBM", 0.5)), null);
        }
    }

    /** La composición guardada (hasta 2.000 posiciones) no se relee ni se vuelve a analizar en cada petición. */
    @Test
    void aStoredCompositionIsReadFromTheDatabaseOnlyOnce() {
        JsonMapper json = JsonMapper.builder().build();
        List<FundHolding> holdings = java.util.stream.IntStream.range(0, 2_000)
                .mapToObj(i -> new FundHolding("Empresa " + i, null, "T" + i, 0.0005)).toList();
        FundComposition saved = new FundComposition(holdings, "2026-11-30", "Financial Hub", "2026-12-19T00:00:00.000Z");
        MarketCacheRepository cache = mock(MarketCacheRepository.class);
        when(cache.find(CompositionService.KIND, "IE00B4L5Y983"))
                .thenReturn(new MarketCacheRepository.Row(json.valueToTree(saved), System.currentTimeMillis()));
        Recording source = new Recording();
        CompositionService service = new CompositionService(List.of(source), cache, json, mock(OpenFigiClient.class));

        for (int i = 0; i < 5; i++) {
            assertThat(service.getComposition(new CompositionSource.Ref("IE00B4L5Y983", "IWDA.AS")).holdings()).hasSize(2_000);
        }

        org.mockito.Mockito.verify(cache, org.mockito.Mockito.times(1)).find(CompositionService.KIND, "IE00B4L5Y983");
        assertThat(source.asked).as("está vigente: no se pregunta a las fuentes").isEmpty();
    }

    /** El ISIN lo guarda el usuario en su valor: uno que no lo es no llega a las fuentes ni hace de clave compartida. */
    @Test
    void anIsinThatIsNotOneIsIgnoredAndTheSymbolIsUsed() {
        MarketCacheRepository cache = mock(MarketCacheRepository.class);
        Recording source = new Recording();
        CompositionService service = new CompositionService(List.of(source), cache, JsonMapper.builder().build(),
                mock(OpenFigiClient.class));

        service.getComposition(new CompositionSource.Ref("../../v1/x?y=", "IWDA.AS"));
        service.getComposition(new CompositionSource.Ref(" ie00b4l5y983 ", "IWDA.AS"));

        assertThat(source.asked).containsExactly(new CompositionSource.Ref(null, "IWDA.AS"),
                new CompositionSource.Ref("IE00B4L5Y983", "IWDA.AS"));
        org.mockito.Mockito.verify(cache).find(CompositionService.KIND, "IWDA.AS");
        org.mockito.Mockito.verify(cache).find(CompositionService.KIND, "IE00B4L5Y983");
        org.mockito.Mockito.verify(cache, org.mockito.Mockito.never()).find(CompositionService.KIND, "../../V1/X?Y=");
    }

    // --- Tickers de OpenFIGI

    /** 25 empresas con ISIN, de menos a más peso. */
    private CompositionService bigFund(OpenFigiClient figi) {
        List<FundHolding> big = java.util.stream.IntStream.range(0, 25)
                .mapToObj(i -> new FundHolding("Empresa " + i, "US" + (1000000000L + i), null, i / 1000.0)).toList();
        when(best.id()).thenReturn("completa");
        when(best.getComposition(any())).thenReturn(new CompositionSource.Result(big, null));
        return new CompositionService(List.of(best), saved, mapper, figi);
    }

    private static Map<String, String> known(List<String> isins) {
        return isins.stream().collect(java.util.stream.Collectors.toMap(i -> i, i -> "T" + i.substring(10)));
    }

    private static long tickers(FundComposition c) {
        return c.holdings().stream().filter(h -> h.ticker() != null).count();
    }

    @Test
    void lasEmpresasDeMasPesoSeCompletanPrimeroYTrasElLimiteNoSeEsperaNiSeInsiste() {
        OpenFigiClient figi = mock(OpenFigiClient.class);
        List<List<String>> asked = new java.util.concurrent.CopyOnWriteArrayList<>();
        when(figi.homeTickers(anyList())).thenAnswer(i -> {
            asked.add(List.copyOf(i.getArgument(0)));
            return asked.size() == 1 ? known(i.getArgument(0)) : Map.of(); // a la segunda, 429
        });
        CompositionService service = bigFund(figi);

        for (int i = 0; i < 3; i++) {
            FundComposition c = service.getComposition(WITH_ISIN);
            assertThat(tickers(c)).isEqualTo(10);
            assertThat(c.holdings().subList(15, 25)).allMatch(h -> h.ticker() != null);
        }
        assertThat(asked).as("tras el límite no se vuelve a preguntar").hasSize(2);
        assertThat(asked.getFirst().getFirst()).isEqualTo("US1000000024");
    }

    @Test
    void conUnaConsultaEnMarchaLaSiguientePeticionNoEsperaNiLaRepite() {
        CountDownLatch release = new CountDownLatch(1);
        OpenFigiClient figi = mock(OpenFigiClient.class);
        when(figi.homeTickers(anyList())).thenAnswer(i -> {
            release.await(20, TimeUnit.SECONDS);
            return known(i.getArgument(0));
        });
        CompositionService service = bigFund(figi);
        service.figiWaitMs = 100;
        service.getComposition(WITH_ISIN);
        service.figiWaitMs = 10_000;

        long start = System.nanoTime();
        for (int i = 0; i < 3; i++) service.getComposition(WITH_ISIN);
        assertThat(TimeUnit.NANOSECONDS.toMillis(System.nanoTime() - start)).isLessThan(3_000);

        release.countDown();
        verify(figi, org.mockito.Mockito.timeout(5_000).times(3)).homeTickers(anyList());
        org.awaitility.Awaitility.await().until(() -> tickers(service.getComposition(WITH_ISIN)) == 25);
        verify(figi, times(3)).homeTickers(anyList());
    }

    // --- Una fuente mejor falla

    private static final CompositionSource.Ref WITH_ISIN = new CompositionSource.Ref("IE00B4L5Y983", "IWDA.AS");
    private static final long DAY = 24 * 3_600_000L;
    private final JsonMapper mapper = JsonMapper.builder().build();
    private final MarketCacheRepository saved = mock(MarketCacheRepository.class);
    private final CompositionSource best = mock(CompositionSource.class);
    private final CompositionSource other = mock(CompositionSource.class);

    private CompositionService twoSources() {
        when(best.id()).thenReturn("completa");
        when(other.id()).thenReturn("diez");
        when(other.getComposition(any())).thenReturn(new CompositionSource.Result(holdings(10), null));
        return new CompositionService(List.of(best, other), saved, mapper, mock(OpenFigiClient.class));
    }

    private static List<FundHolding> holdings(int n) {
        return java.util.stream.IntStream.range(0, n).mapToObj(i -> new FundHolding("Empresa " + i, null, "T" + i, 1.0 / n)).toList();
    }

    private void stored(String key, int size, long ageMs) {
        when(saved.find(CompositionService.KIND, key)).thenReturn(new MarketCacheRepository.Row(
                mapper.valueToTree(new FundComposition(holdings(size), null, "completa", "")), System.currentTimeMillis() - ageMs));
    }

    @Test
    void siFallaLaFuenteBuenaSeConservaLaGuardadaMasCompletaYNoSeInsisteEnCadaPeticion() {
        stored("IE00B4L5Y983", 1300, 8 * DAY);
        CompositionService service = twoSources();
        when(best.getComposition(any())).thenThrow(new MarketSourceException("caída"));

        for (int i = 0; i < 3; i++) assertThat(service.getComposition(WITH_ISIN).holdings()).hasSize(1300);

        verify(best, times(1)).getComposition(any());
        verify(saved, never()).save(eq(CompositionService.KIND), any(), any());
    }

    @Test
    void sinNadaGuardadoLaAlternativaSaleEnseguidaPeroNoSeGuardaUnaSemana() {
        CompositionService service = twoSources();
        when(best.getComposition(any())).thenThrow(new MarketSourceException("caída"));

        for (int i = 0; i < 3; i++) assertThat(service.getComposition(WITH_ISIN).holdings()).hasSize(10);

        verify(best, times(1)).getComposition(any());
        verify(saved, never()).save(eq(CompositionService.KIND), any(), any());
    }

    @Test
    void unaComposicionCortaLegitimaSustituyeALaLarga() {
        stored("IE00B4L5Y983", 1300, 8 * DAY);
        CompositionService service = twoSources();
        when(best.getComposition(any())).thenReturn(new CompositionSource.Result(holdings(30), null));

        assertThat(service.getComposition(WITH_ISIN).holdings()).hasSize(30);
        verify(saved).save(eq(CompositionService.KIND), eq("IE00B4L5Y983"), any());

        // «No la tiene» no es un fallo: vale la siguiente fuente, y se guarda.
        when(best.getComposition(any())).thenReturn(null);
        stored("IE00B5BMR087", 500, 8 * DAY);
        assertThat(service.getComposition(new CompositionSource.Ref("IE00B5BMR087", "CSPX.AS")).holdings()).hasSize(10);
        verify(saved).save(eq(CompositionService.KIND), eq("IE00B5BMR087"), any());
    }

    @Test
    void siLaFuenteBuenaFallaSiempreLaGuardadaNoSeQuedaMasDeUnMes() {
        stored("IE00B4L5Y983", 1300, 31 * DAY);
        CompositionService service = twoSources();
        when(best.getComposition(any())).thenThrow(new MarketSourceException("caída"));

        assertThat(service.getComposition(WITH_ISIN).holdings()).hasSize(10);
    }

    @Test
    void elIsinDeUnSimboloSeRecuerdaYLaClaveNoCambiaSiLaCotizacionNoLoTrae() {
        CompositionService service = twoSources();
        when(best.getComposition(any())).thenReturn(new CompositionSource.Result(holdings(1300), null));
        service.rememberIsin("IWDA.AS", "IE00B4L5Y983");
        service.rememberIsin("IWDA.AS", "IE00B4L5Y983");
        verify(saved, times(1)).save(CompositionService.SYMBOL_ISIN_KIND, "IWDA.AS", "IE00B4L5Y983");

        service.getComposition(WITH_ISIN);
        assertThat(service.getComposition(new CompositionSource.Ref(null, "IWDA.AS")).holdings()).hasSize(1300);
        verify(best, times(1)).getComposition(WITH_ISIN);

        // Tras un reinicio, el ISIN sale de la base de datos.
        when(saved.find(CompositionService.SYMBOL_ISIN_KIND, "IWDA.AS"))
                .thenReturn(new MarketCacheRepository.Row(mapper.valueToTree("IE00B4L5Y983"), System.currentTimeMillis()));
        twoSources().getComposition(new CompositionSource.Ref(null, "IWDA.AS"));
        verify(best, times(2)).getComposition(WITH_ISIN);
    }

    @Test
    void loGuardadoConElSimboloSirveDeReservaCuandoYaSeSabeElIsin() {
        stored("IWDA.AS", 1300, DAY);
        CompositionService service = twoSources();
        when(best.getComposition(any())).thenThrow(new MarketSourceException("caída"));
        // El ISIN que escribe un usuario no basta para darle lo del símbolo a todos.
        assertThat(service.getComposition(WITH_ISIN).holdings()).hasSize(10);

        CompositionService again = twoSources();
        again.rememberIsin("IWDA.AS", "IE00B4L5Y983");
        assertThat(again.getComposition(WITH_ISIN).holdings()).hasSize(1300);
    }

    @Test
    void theSourcesThatAskByIsinDoNotGoOutWithSomethingElse() {
        com.cartera.service.market.MarketHttp http = mock(com.cartera.service.market.MarketHttp.class);
        CompositionSource.Ref notAnIsin = new CompositionSource.Ref("../../v1/x?y=", "IWDA.AS");

        assertThat(new OnvistaComposition(http).getComposition(notAnIsin)).isNull();
        assertThat(new ExtraEtfComposition(http).getComposition(notAnIsin)).isNull();
        org.mockito.Mockito.verifyNoInteractions(http);
    }
}
