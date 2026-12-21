package com.cartera.service.market.composition;

import com.cartera.dto.market.FundComposition;
import com.cartera.dto.market.FundHolding;
import com.cartera.repository.MarketCacheRepository;
import com.cartera.service.market.OpenFigiClient;
import org.junit.jupiter.api.Test;
import tools.jackson.databind.json.JsonMapper;

import java.util.List;
import java.util.Map;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.anyList;
import static org.mockito.Mockito.mock;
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

    @Test
    void theSourcesThatAskByIsinDoNotGoOutWithSomethingElse() {
        com.cartera.service.market.MarketHttp http = mock(com.cartera.service.market.MarketHttp.class);
        CompositionSource.Ref notAnIsin = new CompositionSource.Ref("../../v1/x?y=", "IWDA.AS");

        assertThat(new OnvistaComposition(http).getComposition(notAnIsin)).isNull();
        assertThat(new ExtraEtfComposition(http).getComposition(notAnIsin)).isNull();
        org.mockito.Mockito.verifyNoInteractions(http);
    }
}
