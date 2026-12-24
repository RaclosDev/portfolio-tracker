package com.cartera.controller;

import com.cartera.util.AppThreads;
import com.cartera.config.CurrentUser;
import com.cartera.dto.ListResponse;
import com.cartera.dto.Settings;
import com.cartera.dto.VisitedResponse;
import com.cartera.dto.WatchlistView;
import com.cartera.dto.alerts.AlertDtos.TouchedOrderResponse;
import com.cartera.dto.portfolio.PortfolioDtos.CarteraView;
import com.cartera.service.PrefsService;
import com.cartera.service.SettingsService;
import com.cartera.service.VisitedService;
import com.cartera.service.alerts.AlertService;
import com.cartera.service.portfolio.PortfolioService;
import com.cartera.service.watchlist.WatchListService;
import com.cartera.service.watchlist.WatchlistViewService;
import java.util.List;
import java.util.UUID;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.CompletionException;
import lombok.RequiredArgsConstructor;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import jakarta.validation.constraints.Pattern;
import tools.jackson.databind.JsonNode;

/**
 * Todo lo que pinta la primera pantalla en una sola petición: ajustes y preferencias, listas, visitados, órdenes tocadas, la lista
 * abierta y la cartera. Antes eran nueve peticiones a la vez que, con 0,1 CPU, el servidor atendía en fila, y la
 * cartera llegaba después que la lista (la tabla se movía al rellenarse).
 */
@RestController
@RequestMapping("/api/bootstrap")
@RequiredArgsConstructor
public class BootstrapController {

    /** El id de «Visitados» en el front ({@code VISITED_LIST_ID}). */
    static final long VISITED_LIST_ID = -1;

    private final SettingsService settings;
    private final PrefsService prefs;
    private final WatchListService lists;
    private final VisitedService visited;
    private final AlertService alerts;
    private final WatchlistViewService views;
    private final PortfolioService portfolio;

    public record Bootstrap(Settings settings, List<ListResponse> lists, List<VisitedResponse> visited,
                            List<TouchedOrderResponse> touchedOrders, Long listId, WatchlistView watchlist,
                            CarteraView portfolio, JsonNode prefs) {
    }

    /**
     * {@code list}: la lista que el navegador tenía abierta (si ya no existe, la primera). {@code page} (la pantalla
     * visible) se acepta pero ya no cambia nada: los precios salen de la caché normal, no casi en directo, porque
     * pedirlos a la fuente retrasaba la primera pantalla 2-3 s y la pantalla visible los refresca enseguida. Si han
     * caducado salen los últimos y se renuevan por detrás ({@code renew}).
     */
    @GetMapping
    public Bootstrap get(@AuthenticationPrincipal CurrentUser user,
                         @RequestParam(required = false) Long list,
                         @RequestParam(required = false) @Pattern(regexp = "lista|cartera") String page) {
        UUID id = user.id();
        long maxAge = portfolio.defaultMaxAgeMs();
        // La cartera en paralelo: si hay que pedir cotizaciones, las dos esperas a la fuente se solapan.
        CompletableFuture<CarteraView> pf = CompletableFuture.supplyAsync(
                () -> portfolio.firstView(id, maxAge),
                r -> AppThreads.start("bootstrap-cartera", r));

        List<ListResponse> all = lists.all(id);
        Long listId = list != null && list == VISITED_LIST_ID ? Long.valueOf(VISITED_LIST_ID)
                : all.stream().map(ListResponse::id).filter(l -> l.equals(list)).findFirst()
                        .orElse(all.isEmpty() ? null : all.getFirst().id());
        WatchlistView wl = listId == null ? null
                : listId == VISITED_LIST_ID ? views.visited(id, false, null, true) : views.view(id, listId, false, null, true);

        try {
            return new Bootstrap(settings.get(id), all, visited.list(id), alerts.touchedOrders(id), listId, wl, pf.join(),
                    prefs.get(id));
        } catch (CompletionException e) {
            if (e.getCause() instanceof RuntimeException r) throw r;
            throw e;
        }
    }
}
