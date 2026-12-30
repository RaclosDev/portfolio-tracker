package com.cartera.service.alerts;

import com.cartera.dto.ItemResponse;
import com.cartera.dto.ListResponse;
import com.cartera.dto.Settings;
import com.cartera.dto.WatchlistView;
import com.cartera.dto.WatchlistView.LevelStatus;
import com.cartera.dto.WatchlistView.Row;
import com.cartera.dto.WatchlistView.RowMetrics;
import com.cartera.dto.alerts.AlertDtos.PushPayload;
import com.cartera.dto.alerts.AlertDtos.SendResult;
import com.cartera.dto.market.Candle;
import com.cartera.dto.market.CandlesResult;
import com.cartera.dto.market.PriceJump;
import com.cartera.dto.market.Quote;
import com.cartera.event.UserDataChangedEvent;
import com.cartera.model.AlertState;
import com.cartera.repository.AlertRecordRepository;
import com.cartera.repository.AlertStateRepository;
import com.cartera.repository.TouchedOrderRepository;
import com.cartera.repository.WatchItemRepository;
import com.cartera.service.backup.BackupService;
import com.cartera.service.market.MarketService;
import com.cartera.service.watchlist.WatchlistViewService;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.springframework.dao.QueryTimeoutException;
import org.springframework.transaction.support.TransactionTemplate;
import tools.jackson.databind.json.JsonMapper;

import java.time.Duration;
import java.time.Instant;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.doThrow;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

/** El vigilante no pide precios de más, no pierde avisos por fallos de lo accesorio y no repite lo ya avisado. */
class AlertServiceTest {

    /** Jueves a mediodía en Madrid. */
    private static final Instant NOON = Instant.parse("2026-11-26T11:00:00Z");

    private final UUID user = UUID.randomUUID();
    private final AlertStateRepository states = mock(AlertStateRepository.class);
    private final WatchlistViewService watchlist = mock(WatchlistViewService.class);
    private final BackupService backup = mock(BackupService.class);
    private final WebPushService push = mock(WebPushService.class);
    private final AlertWorkset workset = mock(AlertWorkset.class);
    private final TouchedOrderRepository touched = mock(TouchedOrderRepository.class);
    private final MarketService market = mock(MarketService.class);
    private final TransactionTemplate tx = mock(TransactionTemplate.class);
    /** Sin vigilante en marcha en esta instancia: el relevo no pregunta nada y siempre deja avisar. */
    private final AlertService service = service(new AlertLease(null, null));

    private AlertService service(AlertLease lease) {
        return new AlertService(mock(AlertRecordRepository.class), states, touched, mock(WatchItemRepository.class),
                watchlist, backup, push, JsonMapper.builder().build(), tx, workset,
                market, lease);
    }

    private List<Row> rows = List.of();

    @BeforeEach
    void setUp() {
        when(states.findById(user)).thenReturn(Optional.empty());
        when(states.save(any(AlertState.class))).thenAnswer(i -> i.getArgument(0));
        when(watchlist.build(any(), any(), any(), any()))
                .thenAnswer(i -> {
                    java.util.Objects.requireNonNull(i.getArgument(3), "cotizaciones"); // la vista de verdad las necesita
                    return new WatchlistView(null, Settings.DEFAULTS, rows, Map.of(), List.of(), "", null);
                });
        use(settings(true, false));
    }

    private static Settings settings(boolean enabled, boolean summary) {
        return settings(enabled, summary, false);
    }

    /** {@code quiet}: con horas de silencio de 22:00 a 08:00. */
    private static Settings settings(boolean enabled, boolean summary, boolean quiet) {
        Settings d = Settings.DEFAULTS;
        Settings.Notifications n = new Settings.Notifications(enabled, true, true, true, false, quiet, "22:00", "08:00",
                summary, "00:00");
        return new Settings(d.baseCurrency(), d.defaultInvest(), d.bands(), d.statusNames(), d.tagNames(),
                d.blinkReached(), d.refreshSeconds(), d.colors(), d.theme(), d.density(),
                d.fontSize(), d.hiddenColumns(), d.extraColumns(), n, d.priceAlerts());
    }

    private void use(Settings settings) {
        use(settings, new ItemResponse(1L, 1L, "SAN.MC", "SAN", null, "Santander", List.of(), null, null, null,
                null, false, null, null, List.of(), false, null, null, null, null, null, null));
    }

    private void use(Settings settings, ItemResponse item) {
        when(workset.get(user)).thenReturn(new AlertWorkset.UserData(settings,
                List.of(new AlertWorkset.ListData(new ListResponse(7L, "Lista", 1), List.of(item)))));
    }

    /** Un valor de la lista 7 con una orden activa a 12 que cotiza a 10: la orden está tocada. */
    private static final ItemResponse WITH_ORDER = new ItemResponse(1L, 7L, "SAN.MC", "SAN", null, "Santander",
            List.of(), null, null, null, null, true, 12d, null, List.of(), false, null, null, null, null, null, null);

    private static Row orderRow(String marketState) {
        Row base = row(marketState);
        return new Row(WITH_ORDER, base.quote(), null, base.metrics());
    }

    /** Un valor de la lista 7 que cotiza por debajo de su precio de compra: la primera comprobación avisa. */
    private static Row reachedRow() {
        Row base = row("REGULAR");
        ItemResponse item = new ItemResponse(1L, 7L, "SAN.MC", "SAN", null, "Santander", List.of(11d), null, null, null,
                null, false, null, null, List.of(), false, null, null, null, null, null, null);
        RowMetrics metrics = new RowMetrics(List.of(new WatchlistView.LevelView(11d, 0d, LevelStatus.reached)),
                LevelStatus.reached, null, null, 0, null, null, null, null, null, null, null, null, null, false,
                List.of(), LevelStatus.unknown, null, null, false);
        return new Row(item, base.quote(), null, metrics);
    }

    /** Jueves a las 23:00 en Madrid: dentro de las horas de silencio. */
    private static final Instant NIGHT = Instant.parse("2026-11-26T22:00:00Z");

    private static Row row(String marketState) {
        ItemResponse item = new ItemResponse(1L, 1L, "SAN.MC", "SAN", null, "Santander", List.of(), null, null, null,
                null, false, null, null, List.of(), false, null, null, null, null, null, null);
        Quote quote = new Quote("SAN.MC", "Santander", "EUR", 10d, 0d, 10d, null, null, null, null, marketState, null,
                null, null, null, null, null, false, false);
        RowMetrics metrics = new RowMetrics(List.of(), LevelStatus.unknown, null, null, 0, null, null, null, null,
                null, null, null, null, null, false, List.of(), LevelStatus.unknown, null, null, false);
        return new Row(item, quote, null, metrics);
    }

    private void tick(Instant at) {
        service.tick(user, at, false, 9_500L);
    }

    @Test
    void withAlertsOffThePricesAreNotRequestedEveryTenSeconds() {
        use(settings(false, false));
        rows = List.of(row("REGULAR"));
        tick(NOON);
        tick(NOON.plusSeconds(10));
        tick(NOON.plusSeconds(20));
        verify(watchlist, times(1)).build(any(), any(), any(), any());
        tick(NOON.plus(AlertService.SLOW_INTERVAL).plusSeconds(1));
        verify(watchlist, times(2)).build(any(), any(), any(), any());
    }

    @Test
    void withTheMarketsClosedThePricesAreNotRequestedEveryTenSeconds() {
        rows = List.of(row("CLOSED"), row("CLOSED"));
        tick(NOON);
        tick(NOON.plusSeconds(10));
        verify(watchlist, times(1)).build(any(), any(), any(), any());
    }

    @Test
    void anOpenMarketKeepsTheNormalPace() {
        rows = List.of(row("CLOSED"), row("REGULAR"));
        tick(NOON);
        tick(NOON.plusSeconds(10));
        verify(watchlist, times(2)).build(any(), any(), any(), any());
    }

    @Test
    void anEditByTheUserEndsTheSlowPaceAtOnce() {
        rows = List.of(row("CLOSED"));
        tick(NOON);
        service.onUserDataChanged(new UserDataChangedEvent(user));
        tick(NOON.plusSeconds(10));
        verify(watchlist, times(2)).build(any(), any(), any(), any());
    }

    @Test
    void aFailedDailyBackupDoesNotStopTheAlertsAndIsNotRetriedEveryTick() {
        doThrow(new IllegalStateException("BD caída")).when(backup).dailySnapshot(any());
        rows = List.of(row("REGULAR"));
        tick(NOON);
        tick(NOON.plusSeconds(10));
        // Los precios se siguen mirando (los avisos funcionan) y la copia se intenta una sola vez por ahora.
        verify(watchlist, times(2)).build(any(), any(), any(), any());
        verify(backup, times(1)).dailySnapshot(any());
        tick(NOON.plus(AlertService.BACKUP_RETRY).plusSeconds(1));
        verify(backup, times(2)).dailySnapshot(any());
    }

    @Test
    void theDailySummaryGivesUpAfterAFewAttemptsWhenEveryDeviceFails() {
        use(settings(true, true));
        rows = List.of(row("REGULAR"));
        when(push.sendAll(any(), any())).thenReturn(new SendResult(0, 2));
        Instant at = NOON;
        for (int i = 0; i < 10; i++) {
            tick(at);
            at = at.plusSeconds(10);
        }
        // Reintentos espaciados: dentro de los mismos minutos no se manda más de una vez.
        verify(push, times(1)).sendAll(any(), any());
        for (int i = 0; i < 5; i++) {
            at = at.plus(AlertService.SUMMARY_RETRY).plusSeconds(1);
            tick(at);
        }
        verify(push, times(AlertService.MAX_SUMMARY_ATTEMPTS)).sendAll(any(), any());
    }

    @Test
    void aSummaryThatReachesADeviceIsNotSentAgain() {
        use(settings(true, true));
        rows = List.of(row("REGULAR"));
        when(push.sendAll(any(), any())).thenReturn(new SendResult(1, 0));
        tick(NOON);
        tick(NOON.plusSeconds(10));
        tick(NOON.plus(Duration.ofHours(1)));
        verify(push, times(1)).sendAll(any(), any());
    }

    @Test
    void unValorSilenciadoNoSaleEnElResumen() {
        Row reached = reachedRow();
        ItemResponse i = reached.item();
        ItemResponse muted = new ItemResponse(i.id(), i.listId(), i.symbol(), i.ticker(), null, i.name(), i.buyPrices(), null,
                null, null, null, false, null, null, List.of(), false, null, null, null, "2026-12-31", null, null);
        use(settings(true, true), muted);
        rows = List.of(new Row(muted, reached.quote(), null, reached.metrics()));
        when(push.sendAll(any(), any())).thenReturn(new SendResult(1, 0));
        tick(NOON);
        verify(push, never()).sendAll(any(), any());
    }

    @Test
    void ifTheStateCannotBeSavedTheInMemoryOneIsKeptAndSavingIsRetried() {
        when(states.save(any(AlertState.class)))
                .thenThrow(new IllegalStateException("BD caída"))
                .thenAnswer(i -> i.getArgument(0));
        rows = List.of(row("REGULAR"));
        // No lanza: el fallo de guardado no debe tirar la vuelta ni perder lo ya avisado.
        tick(NOON);
        // Un cambio del usuario no debe hacer releer el estado antiguo de la base de datos.
        service.onUserDataChanged(new UserDataChangedEvent(user));
        tick(NOON.plusSeconds(10));
        verify(states, times(2)).save(any(AlertState.class));
        verify(states, times(1)).findById(eq(user));
        // Guardado: ya no se vuelve a escribir sin cambios.
        tick(NOON.plusSeconds(20));
        verify(states, times(2)).save(any(AlertState.class));
        assertThat(rows).hasSize(1);
    }

    // --- B4: las órdenes tocadas se apuntan también en horas de silencio

    @Test
    void inQuietHoursATouchedOrderIsStillRecordedAndNothingIsSent() {
        use(settings(true, false, true), WITH_ORDER);
        rows = List.of(orderRow("REGULAR"));
        when(touched.findByUserIdOrderByTouchedAtAscIdAsc(user)).thenReturn(List.of());
        tick(NIGHT);
        verify(touched, times(1)).saveAndFlush(any());
        verify(push, never()).sendAll(any(), any());
    }

    @Test
    void inQuietHoursPricesAreNotRequestedWithoutOrdersNorEveryTickWithTheMarketClosed() {
        // Sin órdenes activas no se pide ningún precio.
        use(settings(true, false, true));
        rows = List.of(row("REGULAR"));
        tick(NIGHT);
        tick(NIGHT.plusSeconds(10));
        verify(watchlist, never()).build(any(), any(), any(), any());
        // Con una orden y su bolsa cerrada se mira de vez en cuando, no cada vuelta.
        service.onUserDataChanged(new UserDataChangedEvent(user));
        use(settings(true, false, true), WITH_ORDER);
        rows = List.of(orderRow("CLOSED"));
        tick(NIGHT.plusSeconds(20));
        tick(NIGHT.plusSeconds(30));
        verify(watchlist, times(1)).build(any(), any(), any(), any());
        tick(NIGHT.plusSeconds(20).plus(AlertService.SLOW_INTERVAL).plusSeconds(1));
        verify(watchlist, times(2)).build(any(), any(), any(), any());
    }

    // --- B5: un aviso que no llega a ningún dispositivo se reintenta, pocas veces

    @Test
    void anAlertThatReachesNoDeviceIsRetriedAFewTimesAndThenDropped() {
        rows = List.of(reachedRow());
        when(push.sendAll(any(), any())).thenReturn(new SendResult(0, 1));
        Instant at = NOON;
        for (int i = 0; i < 6; i++) {
            tick(at);
            at = at.plusSeconds(10);
        }
        // Dentro del mismo minuto no se insiste: un dispositivo que falla siempre no recibe un envío cada 10 s.
        verify(push, times(1)).sendAll(any(), any());
        for (int i = 0; i < 6; i++) {
            at = at.plus(AlertService.PUSH_RETRY).plusSeconds(1);
            tick(at);
        }
        verify(push, times(AlertService.MAX_PUSH_ATTEMPTS)).sendAll(any(), any());
    }

    @Test
    void aRetriedAlertThatFinallyArrivesIsNotSentAgain() {
        rows = List.of(reachedRow());
        when(push.sendAll(any(), any())).thenThrow(new IllegalStateException("BD caída"))
                .thenReturn(new SendResult(1, 0));
        tick(NOON);
        tick(NOON.plus(AlertService.PUSH_RETRY).plusSeconds(1));
        tick(NOON.plus(AlertService.PUSH_RETRY.multipliedBy(3)));
        verify(push, times(2)).sendAll(any(), any());
    }

    // --- F12: el aviso lleva la dirección de la lista del valor

    @Test
    void theAlertCarriesTheRouteOfTheListOfTheValue() {
        rows = List.of(reachedRow());
        tick(NOON);
        var payload = org.mockito.ArgumentCaptor.forClass(com.cartera.dto.alerts.AlertDtos.PushPayload.class);
        verify(push).sendAll(eq(user), payload.capture());
        assertThat(payload.getValue().url()).isEqualTo("/lista/7?valor=SAN.MC");
        // Un aviso de precio de un valor que no está en ninguna lista abre su ficha sobre la última pantalla.
        var price = new com.cartera.dto.alerts.AlertDtos.Alert(com.cartera.dto.alerts.AlertDtos.AlertKind.price, 0,
                "^IBEX", "t", "b");
        assertThat(AlertService.urlOf(price, rows)).isEqualTo("/?valor=%5EIBEX");
    }

    // --- O12: durante un despliegue solo avisa la instancia que tiene el relevo

    @Test
    void anInstanceWithoutTheLeaseNeitherAlertsNorSavesItsState() {
        AlertLease lease = mock(AlertLease.class);
        when(lease.confirm()).thenReturn(false);
        AlertService relieved = service(lease);
        rows = List.of(reachedRow());
        relieved.tick(user, NOON, false, 9_500L);
        verify(push, never()).sendAll(any(), any());
        verify(states, never()).save(any(AlertState.class));
        // Cuando el relevo vuelve a ser suyo (la otra instancia murió), avisa: no había dado el aviso por hecho.
        when(lease.confirm()).thenReturn(true);
        relieved.tick(user, NOON.plusSeconds(10), false, 9_500L);
        verify(push, times(1)).sendAll(any(), any());
    }

    @Test
    void aTickWithoutNewsDoesNotAskForTheLease() {
        AlertLease lease = mock(AlertLease.class);
        when(lease.confirm()).thenReturn(true);
        AlertService leader = service(lease);
        rows = List.of(row("REGULAR"));
        leader.tick(user, NOON, false, 9_500L);
        leader.tick(user, NOON.plusSeconds(10), false, 9_500L);
        leader.tick(user, NOON.plusSeconds(20), false, 9_500L);
        // Solo la primera vuelta tiene algo que guardar (el estado inicial); las demás no tocan la base de datos.
        verify(lease, org.mockito.Mockito.atMost(1)).confirm();
    }

    // --- P2-16: el resumen con su hora en las horas de silencio o durante la pausa de 5 minutos

    /** Avisos encendidos, bolsas y horas a medida. */
    private void useSummaryAt(String at, boolean quiet, String from, String to) {
        use(custom(new Settings.Notifications(true, true, true, true, false, quiet, from, to, true, at)));
    }

    private static Settings custom(Settings.Notifications n) {
        Settings d = Settings.DEFAULTS;
        return new Settings(d.baseCurrency(), d.defaultInvest(), d.bands(), d.statusNames(), d.tagNames(),
                d.blinkReached(), d.refreshSeconds(), d.colors(), d.theme(), d.density(),
                d.fontSize(), d.hiddenColumns(), d.extraColumns(), n, d.priceAlerts());
    }

    private void everyMinute(Instant from, Duration length) {
        for (Instant at = from; at.isBefore(from.plus(length)); at = at.plusSeconds(60)) tick(at);
    }

    /** La app ya publicada solo admite estas etiquetas; con otra, todos los avisos compartían una y se pisaban. */
    @Test
    void thePriceTagIsAcceptedByTheAppAndDifferentForEachSymbol() {
        List<String> symbols = List.of("^IBEX", "IBEX", "_IBEX", "_5e_IBEX", "^GSPC", "EURUSD=X", "EURUSDX", "SAN.MC", "BRK-B", "ÑÑ", "A&B");
        List<String> tags = symbols.stream().map(AlertService::priceTag).toList();
        assertThat(tags).doesNotHaveDuplicates().allMatch(t -> t.matches("[A-Za-z0-9_.:-]{1,64}"));
        assertThat(AlertService.priceTag("SAN.MC")).isEqualTo("precio-SAN.MC"); // los de siempre no cambian
        assertThat(AlertService.priceTag("^IBEX")).isEqualTo("precio-_5e_IBEX");
    }

    /** 26-11-2026 a las 00:00 en Madrid. */
    private static final Instant MIDNIGHT = Instant.parse("2026-11-25T23:00:00Z");

    @Test
    void aSummaryInsideTheQuietHoursIsSentWhenTheyEndOnceADay() {
        useSummaryAt("22:30", true, "22:00", "08:00");
        rows = List.of(row("REGULAR"));
        when(push.sendAll(any(), any())).thenReturn(new SendResult(1, 0));
        everyMinute(MIDNIGHT, Duration.ofHours(8)); // hasta las 07:59
        verify(push, never()).sendAll(any(), any());
        everyMinute(MIDNIGHT.plus(Duration.ofHours(8)), Duration.ofMinutes(1));
        verify(push, times(1)).sendAll(any(), any());
        everyMinute(MIDNIGHT.plus(Duration.ofHours(8)), Duration.ofHours(23)); // hasta las 06:59 del día siguiente
        verify(push, times(1)).sendAll(any(), any());
        everyMinute(MIDNIGHT.plus(Duration.ofHours(31)), Duration.ofHours(2));
        verify(push, times(2)).sendAll(any(), any());
    }

    @Test
    void aSummaryJustBeforeMidnightOrTheQuietHoursDoesNotGetLostInTheSlowPace() {
        rows = List.of(row("CLOSED"));
        when(push.sendAll(any(), any())).thenReturn(new SendResult(1, 0));
        useSummaryAt("23:58", false, "22:00", "08:00");
        // La última mirada, a las 23:56, deja la pausa hasta las 00:01.
        tick(MIDNIGHT.minusSeconds(4 * 60));
        everyMinute(MIDNIGHT.minusSeconds(3 * 60), Duration.ofMinutes(10));
        verify(push, times(1)).sendAll(any(), any());

        useSummaryAt("21:58", true, "22:00", "08:00");
        Instant ten = MIDNIGHT.plus(Duration.ofHours(22));
        tick(ten.minusSeconds(4 * 60));
        everyMinute(ten.minusSeconds(3 * 60), Duration.ofMinutes(10));
        verify(push, times(2)).sendAll(any(), any());
    }

    @Test
    void theSlowPaceIsKeptOnceTheSummaryIsSent() {
        useSummaryAt("09:00", false, "22:00", "08:00");
        rows = List.of(row("CLOSED"));
        when(push.sendAll(any(), any())).thenReturn(new SendResult(1, 0));
        tick(NOON);
        tick(NOON.plusSeconds(10));
        verify(watchlist, times(1)).build(any(), any(), any(), any());
    }

    // --- P2-17: una orden tocada no se pierde si la base de datos falla

    @Test
    void aTouchedOrderThatCannotBeSavedIsRetriedAndDoesNotStopTheAlerts() {
        use(settings(true, false), WITH_ORDER);
        rows = List.of(orderRow("REGULAR"));
        when(touched.findByUserIdOrderByTouchedAtAscIdAsc(user)).thenReturn(List.of());
        when(touched.saveAndFlush(any())).thenThrow(new QueryTimeoutException("BD caída")).thenAnswer(i -> i.getArgument(0));
        tick(NOON);
        verify(push, times(1)).sendAll(any(), any()); // el aviso de la orden sale igual
        tick(NOON.plusSeconds(10));
        verify(touched, times(2)).saveAndFlush(any());
        tick(NOON.plusSeconds(20));
        verify(touched, times(2)).saveAndFlush(any());
    }

    // --- P3-8: un split no es una caída

    private String onlyPush() {
        ArgumentCaptor<PushPayload> payload = ArgumentCaptor.forClass(PushPayload.class);
        verify(push).sendAll(eq(user), payload.capture());
        return (payload.getValue().title() + " | " + payload.getValue().body()).replace('\u00a0', ' ');
    }

    @Test
    void aConfirmedSplitIsExplainedInsteadOfAnnouncingABuy() {
        rows = List.of(reachedRow());
        when(market.recentJump("SAN.MC")).thenReturn(new PriceJump(20, 10, NOON, 2d, NOON));
        tick(NOON);
        assertThat(onlyPush()).contains("ha habido un split").contains("20,00").contains("10,00").doesNotContain("en zona de compra");
        // Las siguientes entradas en zona, con el salto ya visto, son avisos normales.
        assertThat(service.tick(user, NOON.plusSeconds(10), false, 9_500L)).isEmpty();
        Row lower = reachedRow();
        ItemResponse i = lower.item();
        ItemResponse edited = new ItemResponse(1L, 7L, i.symbol(), i.ticker(), null, i.name(), List.of(10.5), null, null,
                null, null, false, null, null, List.of(), false, null, null, null, null, null, null);
        rows = List.of(new Row(edited, lower.quote(), null, new RowMetrics(List.of(new WatchlistView.LevelView(10.5, 0d, LevelStatus.reached)),
                LevelStatus.reached, null, null, 0, null, null, null, null, null, null, null, null, null, false,
                List.of(), LevelStatus.unknown, null, null, false)));
        assertThat(service.tick(user, NOON.plusSeconds(20), false, 9_500L)).singleElement()
                .satisfies(a -> assertThat(a.title()).isEqualTo("Santander: en zona de compra"));
    }

    @Test
    void aFallThatNobodyConfirmsAsASplitIsStillAnnounced() {
        rows = List.of(reachedRow());
        when(market.recentJump("SAN.MC")).thenReturn(new PriceJump(20, 10, NOON, null, NOON));
        tick(NOON);
        assertThat(onlyPush()).startsWith("Santander: en zona de compra").contains("Ha bajado un 50 % de golpe");
    }

    /** Lo que pide la app al abrir la lista o al deshacer: sin esperar a la siguiente vuelta del vigilante. */
    @Test
    void checkingNowRecordsATouchedOrder() {
        use(settings(true, false), WITH_ORDER);
        rows = List.of(orderRow("REGULAR"));
        when(watchlist.quotes(List.of("SAN.MC"), null)).thenReturn(Map.of("SAN.MC", row("REGULAR").quote()));
        when(tx.execute(any())).thenReturn(List.of());
        assertThat(service.checkTouched(user)).isEmpty();
        verify(watchlist).quotes(List.of("SAN.MC"), null);
        verify(touched, times(1)).saveAndFlush(any());
    }

    @Test
    void trasUnDespliegueElSplitPublicadoDiceQueLaOrdenEsDeAntes() {
        Instant edited = NOON.minus(Duration.ofDays(20));
        use(settings(true, false), WITH_ORDER);
        rows = List.of(new Row(new ItemResponse(1L, 7L, "SAN.MC", "SAN", null, "Santander", List.of(), null, null, null,
                null, true, 12d, null, List.of(), false, null, null, null, null, edited, edited), row("REGULAR").quote(), null, row("REGULAR").metrics()));
        when(touched.findByUserIdOrderByTouchedAtAscIdAsc(user)).thenReturn(List.of());
        java.time.LocalDate day = java.time.LocalDate.parse("2026-11-06");
        java.time.LocalDate today = java.time.LocalDate.parse("2026-11-26");
        when(market.splitAfter("SAN.MC", day, today, true)).thenReturn(true);
        tick(NOON);
        verify(touched, never()).saveAndFlush(any());
        when(market.splitAfter("SAN.MC", day, today, true)).thenReturn(false);
        tick(NOON.plusSeconds(10));
        verify(touched, times(1)).saveAndFlush(any());
    }

    @Test
    void anOrderFromBeforeASplitIsNotTouchedByIt() {
        use(settings(true, false), WITH_ORDER);
        rows = List.of(orderRow("REGULAR"));
        when(touched.findByUserIdOrderByTouchedAtAscIdAsc(user)).thenReturn(List.of());
        when(market.recentJump("SAN.MC")).thenReturn(new PriceJump(20, 10, NOON, 2d, NOON));
        tick(NOON);
        verify(touched, never()).saveAndFlush(any());
        when(market.recentJump("SAN.MC")).thenReturn(new PriceJump(20, 10, NOON, null, NOON));
        tick(NOON.plusSeconds(10));
        verify(touched, times(1)).saveAndFlush(any());
    }

    // --- P3-9 y P2-24: ritmo lento

    private static Row fund(String type, String asOf) {
        Row base = row("REGULAR");
        Quote q = new Quote("ES0112611001", "Fondo", "EUR", 10d, 0d, 10d, null, null, type, null, null, null,
                null, null, asOf, null, null, false, false);
        return new Row(base.item(), q, null, base.metrics());
    }

    @Test
    void aFundInTheListDoesNotCancelTheSlowPaceWithTheMarketsClosed() {
        rows = List.of(row("CLOSED"), fund("MUTUALFUND", "2026-11-25"));
        tick(NOON);
        tick(NOON.plusSeconds(10));
        verify(watchlist, times(1)).build(any(), any(), any(), any());
        // Un valor de bolsa sin estado (la fuente no lo dice) puede estar cotizando: se sigue mirando.
        assertThat(AlertService.allClosed(List.of(fund("ETF", "2026-11-25")))).isFalse();
        assertThat(AlertService.allClosed(List.of(fund("MUTUALFUND", null)))).isFalse();
    }

    private void usePriceAlert(Settings.PriceAlert alert, Quote quote) {
        Settings d = settings(true, false);
        use(new Settings(d.baseCurrency(), d.defaultInvest(), d.bands(), d.statusNames(), d.tagNames(),
                d.blinkReached(), d.refreshSeconds(), d.colors(), d.theme(), d.density(),
                d.fontSize(), d.hiddenColumns(), d.extraColumns(), d.notifications(), List.of(alert)));
        when(watchlist.quotes(any(), any())).thenReturn(Map.of(alert.symbol(), quote));
    }

    /** Con varias listas y un aviso de precio, los precios se piden una sola vez por vuelta, sin repetir valores. */
    @Test
    void allTheListsAndPriceAlertsShareOneQuoteRequest() {
        Settings d = settings(true, false);
        Settings s = new Settings(d.baseCurrency(), d.defaultInvest(), d.bands(), d.statusNames(), d.tagNames(),
                d.blinkReached(), d.refreshSeconds(), d.colors(), d.theme(), d.density(),
                d.fontSize(), d.hiddenColumns(), d.extraColumns(), d.notifications(),
                List.of(new Settings.PriceAlert("a1", "AAPL", null, "below", 5, null, null)));
        ItemResponse san = WITH_ORDER;
        when(workset.get(user)).thenReturn(new AlertWorkset.UserData(s, List.of(
                new AlertWorkset.ListData(new ListResponse(7L, "Una", 1), List.of(san)),
                new AlertWorkset.ListData(new ListResponse(8L, "Otra", 1), List.of(san)))));
        tick(NOON);
        verify(watchlist, times(1)).quotes(any(), any());
        verify(watchlist).quotes(org.mockito.ArgumentMatchers.argThat(l -> l.size() == 2 && l.containsAll(List.of("SAN.MC", "AAPL"))), any());
        verify(watchlist, times(2)).build(any(), any(), any(), any());
    }

    @Test
    void aPriceAlertOnAnOpenMarketKeepsTheNormalPace() {
        rows = List.of(row("CLOSED"));
        usePriceAlert(new Settings.PriceAlert("a1", "AAPL", null, "below", 5, null, null), row("REGULAR").quote());
        tick(NOON);
        tick(NOON.plusSeconds(10));
        verify(watchlist, times(2)).build(any(), any(), any(), any());
        usePriceAlert(new Settings.PriceAlert("a1", "AAPL", null, "below", 5, null, null), row("CLOSED").quote());
        tick(NOON.plusSeconds(20));
        tick(NOON.plusSeconds(30));
        verify(watchlist, times(3)).build(any(), any(), any(), any());
    }

    // --- P2-24: valores silenciados, fines de semana y cambio de tramos

    @Test
    void aMutedValueDoesNotAlertUntilTheDayAfter() {
        Row base = reachedRow();
        ItemResponse i = base.item();
        ItemResponse muted = new ItemResponse(1L, 7L, i.symbol(), i.ticker(), null, i.name(), i.buyPrices(), null, null,
                null, null, false, null, null, List.of(), false, null, null, null, "2026-11-26", null, null);
        rows = List.of(new Row(muted, base.quote(), null, base.metrics()));
        tick(NOON);
        tick(MIDNIGHT.plus(Duration.ofHours(24)).minusSeconds(1)); // 23:59:59 del último día
        verify(push, never()).sendAll(any(), any());
        tick(MIDNIGHT.plus(Duration.ofHours(24)));
        verify(push, times(1)).sendAll(any(), any());
    }

    @Test
    void weekendsAreSilentOnlyIfChosen() {
        rows = List.of(reachedRow());
        Instant saturday = NOON.plus(Duration.ofDays(2));
        use(custom(new Settings.Notifications(true, true, true, true, true, false, "22:00", "08:00", false, "09:00")));
        tick(saturday);
        tick(saturday.plus(Duration.ofDays(1)));
        verify(push, never()).sendAll(any(), any());
        tick(saturday.plus(Duration.ofDays(2)));
        verify(push, times(1)).sendAll(any(), any());

        UUID other = UUID.randomUUID();
        when(states.findById(other)).thenReturn(Optional.empty());
        AlertWorkset.UserData data = new AlertWorkset.UserData(settings(true, false),
                List.of(new AlertWorkset.ListData(new ListResponse(7L, "Lista", 1), List.of(WITH_ORDER))));
        when(workset.get(other)).thenReturn(data);
        service.tick(other, saturday, false, 9_500L);
        verify(push, times(1)).sendAll(eq(other), any());
    }

    /** De viernes noche a lunes con las dos cosas puestas: nada hasta que acaba el silencio del lunes, y una sola vez. */
    @Test
    void quietHoursAndWeekendTogetherWaitUntilMondayMorning() {
        when(push.sendAll(any(), any())).thenReturn(new SendResult(1, 0));
        use(custom(new Settings.Notifications(true, true, true, true, true, true, "22:00", "08:00", true, "22:30")));
        rows = List.of(row("REGULAR"));
        tick(Instant.parse("2026-11-27T20:59:00Z")); // viernes, 21:59: el resumen del día
        verify(push, times(1)).sendAll(any(), any());
        rows = List.of(reachedRow());
        everyMinute(Instant.parse("2026-11-27T21:00:00Z"), Duration.ofHours(58)); // hasta el lunes a las 07:59
        verify(push, times(1)).sendAll(any(), any());
        everyMinute(Instant.parse("2026-11-30T07:00:00Z"), Duration.ofHours(12));
        verify(push, times(3)).sendAll(any(), any()); // el aviso y el resumen del lunes
    }

    /** Los días de 23 y de 25 horas: el silencio acaba a su hora de España y el resumen sale una vez, también a las 02:30. */
    @Test
    void theClockChangeNeitherSkipsNorRepeatsTheSummary() {
        when(push.sendAll(any(), any())).thenReturn(new SendResult(1, 0));
        rows = List.of(row("REGULAR"));
        useSummaryAt("02:30", false, "22:00", "08:00");
        everyMinute(Instant.parse("2027-03-27T23:00:00Z"), Duration.ofHours(23));
        verify(push, times(1)).sendAll(any(), any());
        everyMinute(Instant.parse("2027-10-30T22:00:00Z"), Duration.ofHours(25));
        verify(push, times(2)).sendAll(any(), any());
        useSummaryAt("22:30", true, "22:00", "08:00");
        everyMinute(Instant.parse("2028-03-25T23:00:00Z"), Duration.ofHours(7)); // hasta las 07:59, con una hora menos
        verify(push, times(2)).sendAll(any(), any());
        tick(Instant.parse("2028-03-26T06:00:00Z"));
        verify(push, times(3)).sendAll(any(), any());
    }

    @Test
    void changingTheBandsDoesNotAnnounceNearButDoesAnnounceReached() {
        Row base = reachedRow();
        RowMetrics near = new RowMetrics(List.of(new WatchlistView.LevelView(9.8, -0.02, LevelStatus.veryNear)),
                LevelStatus.veryNear, null, null, 0, null, null, null, null, null, null, null, null, null, false,
                List.of(new WatchlistView.LevelView(10.2, 0.02, LevelStatus.veryNear)), LevelStatus.veryNear, null, null, false);
        rows = List.of(new Row(base.item(), base.quote(), null, near));
        // Primera vuelta tras cambiar los tramos (la memoria no tiene los de ahora): ni compra ni venta.
        AlertState state = new AlertState(user);
        state.setMemory("{\"levels\":{\"1:9.8\":\"far\",\"s:1:10.2\":\"far\"},\"notified\":{},\"bands\":\"1/2/3\"}");
        when(states.findById(user)).thenReturn(Optional.of(state));
        assertThat(service.tick(user, NOON, false, 9_500L)).isEmpty();
        // Y con los mismos tramos, sí.
        UUID other = UUID.randomUUID();
        AlertState same = new AlertState(other);
        var b = Settings.DEFAULTS.bands();
        same.setMemory(state.getMemory().replace("veryNear", "far").replaceAll("\"notified\":\\{[^}]*}", "\"notified\":{}"));
        assertThat(same.getMemory()).contains(AlertRules.num(b.veryNear()) + "/" + AlertRules.num(b.near()));
        when(states.findById(other)).thenReturn(Optional.of(same));
        AlertWorkset.UserData data = workset.get(user);
        when(workset.get(other)).thenReturn(data);
        assertThat(service.tick(other, NOON, false, 9_500L)).hasSize(2);
        // «En zona» se avisa aunque cambien los tramos.
        rows = List.of(reachedRow());
        UUID third = UUID.randomUUID();
        AlertState old = new AlertState(third);
        old.setMemory("{\"levels\":{\"1:11\":\"far\"},\"notified\":{},\"bands\":\"1/2/3\"}");
        when(states.findById(third)).thenReturn(Optional.of(old));
        when(workset.get(third)).thenReturn(data);
        assertThat(service.tick(third, NOON, false, 9_500L)).hasSize(1);
    }

    // --- P2-24: la vela de hoy en los avisos de indicador

    @Test
    void theIndicatorUsesTheLivePriceAsTodaysCandle() {
        // Media de 2 sesiones: enseña si el precio de ahora se ha añadido detrás o ha sustituido a la última vela.
        Settings.PriceAlert alert = new Settings.PriceAlert("i1", "SAN.MC", null, "above", 0, null, null, "indicator", null,
                new Settings.Ind("sma", Map.of("n", 2d), "v", "price", "SMA 2"));
        assertThat(measured(alert, "2026-11-25", "REGULAR")).isEqualTo((20 + 10) / 2d);
        assertThat(measured(alert, "2026-11-26", "REGULAR")).isEqualTo((8 + 10) / 2d);
        assertThat(measured(alert, "2026-11-25", "CLOSED")).isEqualTo((8 + 10) / 2d);
    }

    @Test
    void aCandleTheSourceHasNotGivenYetDoesNotReplaceThePreviousClose() {
        // Precio del jueves y velas hasta el miércoles, con la bolsa ya cerrada (Londres lo da así por la mañana).
        assertThat(lastTwo("2026-11-25", "2026-11-26T16:35:00.000Z", null, "CLOSED")).isEqualTo((20 + 10) / 2d);
        assertThat(lastTwo("2026-11-25", null, "2026-11-26", null)).isEqualTo((20 + 10) / 2d);
        // El precio es el de la última vela: la sustituye, también recién abierta la bolsa y aún sin precio de hoy.
        assertThat(lastTwo("2026-11-26", "2026-11-26T16:35:00.000Z", null, "CLOSED")).isEqualTo((8 + 10) / 2d);
        assertThat(lastTwo("2026-11-25", "2026-11-25T16:35:00.000Z", null, "REGULAR")).isEqualTo((8 + 10) / 2d);
        assertThat(lastTwo("2026-11-25", "basura", "tampoco es fecha", "CLOSED")).isEqualTo((8 + 10) / 2d);
    }

    private double lastTwo(String lastCandle, String priceTime, String asOf, String marketState) {
        when(market.getCandles("SAN.MC", null)).thenReturn(new CandlesResult(List.of(
                new Candle("2026-11-24", 8, 8, 8, 8, null), new Candle(lastCandle, 20, 20, 20, 20, null)), false));
        Quote quote = new Quote("SAN.MC", "Santander", "EUR", 10d, 0d, 10d, null, null, null, null, marketState, null,
                null, null, asOf, priceTime, null, false, false);
        Settings.PriceAlert alert = new Settings.PriceAlert("i1", "SAN.MC", null, "above", 0, null, null, "indicator", null,
                new Settings.Ind("sma", Map.of("n", 2d), "v", "price", "SMA 2"));
        return service.measure(List.of(alert), Map.of("SAN.MC", quote), NOON).get("i1")[1];
    }

    @Test
    void theTrendLineDoesNotMoveUntilThePriceDoes() {
        Settings.PriceAlert alert = new Settings.PriceAlert("l1", "SAN.MC", null, "above", 0, null, null, "line",
                new Settings.Line("2026-11-23", 10, "2026-11-24", 11), null);
        // Jueves a mediodía. El precio es del miércoles (jueves festivo): la línea, también.
        assertThat(lineAt(alert, "2026-11-25T16:35:00.000Z")).isEqualTo(12);
        assertThat(lineAt(alert, "2026-11-26T10:45:00.000Z")).isEqualTo(13);
        assertThat(lineAt(alert, null)).isEqualTo(13);
    }

    @Test
    void theTrendLineWaitsForTheDayOfThePriceWhenThatIsAllTheSourceGives() {
        Settings.PriceAlert alert = new Settings.PriceAlert("l1", "SAN.MC", null, "below", 0, null, null, "line",
                new Settings.Line("2026-11-23", 10, "2026-11-24", 11), null);
        assertThat(lineAt(alert, null, "2026-11-25")).isEqualTo(12);
        assertThat(lineAt(alert, null, "2026-11-25T00:00:00Z")).isEqualTo(12);
        assertThat(lineAt(alert, "basura", "2026-11-25")).isEqualTo(12);
        assertThat(lineAt(alert, "2026-11-24T10:00:00.000Z", "2026-11-25")).isEqualTo(11);
        assertThat(lineAt(alert, null, "")).isEqualTo(13);
        assertThat(lineAt(alert, null, "sin fecha 1")).isEqualTo(13);
    }

    @Test
    void todayIsTheDayOfTheExchange() {
        // En Nueva Zelanda ya es día 16: la vela de hoy está y no se repite.
        when(market.getCandles("AIR.NZ", null)).thenReturn(new CandlesResult(List.of(
                new Candle("2026-12-15", 10, 10, 10, 10, null), new Candle("2026-12-16", 20, 20, 20, 20, null)), false));
        Settings.PriceAlert alert = new Settings.PriceAlert("i1", "AIR.NZ", null, "above", 0, null, null, "indicator", null,
                new Settings.Ind("sma", Map.of("n", 2d), "v", "price", "SMA 2"));
        Quote quote = new Quote("AIR.NZ", "Air NZ", "NZD", 20d, 0d, 20d, null, null, null, null, "REGULAR", null,
                null, null, null, "2026-12-15T22:20:00.000Z", null, false, false);
        assertThat(service.measure(List.of(alert), Map.of("AIR.NZ", quote), Instant.parse("2026-12-15T22:21:00Z")).get("i1")[1]).isEqualTo(15);
    }

    private double lineAt(Settings.PriceAlert alert, String priceTime) {
        return lineAt(alert, priceTime, null);
    }

    private double lineAt(Settings.PriceAlert alert, String priceTime, String asOf) {
        Quote quote = new Quote("SAN.MC", "Santander", "EUR", 10d, 0d, 10d, null, null, null, null, "CLOSED", null,
                null, null, asOf, priceTime, null, false, false);
        return service.measure(List.of(alert), Map.of("SAN.MC", quote), NOON).get("l1")[1];
    }

    private double measured(Settings.PriceAlert alert, String lastCandle, String marketState) {
        when(market.getCandles("SAN.MC", null)).thenReturn(new CandlesResult(List.of(
                new Candle("2026-11-24", 8, 8, 8, 8, null), new Candle(lastCandle, 20, 20, 20, 20, null)), false));
        return service.measure(List.of(alert), Map.of("SAN.MC", row(marketState).quote()), NOON).get("i1")[1];
    }
}
