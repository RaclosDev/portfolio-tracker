package com.cartera.service.watchlist;

import com.cartera.dto.ImportResponse;
import com.cartera.dto.ItemRequest;
import com.cartera.dto.ItemResponse;
import com.cartera.exception.ApiException;
import com.cartera.exception.GlobalExceptionHandler;
import com.cartera.service.Quotas;
import com.cartera.model.WatchItem;
import com.cartera.model.WatchList;
import com.cartera.repository.WatchItemRepository;
import com.cartera.service.market.composition.IsinLookup;
import com.cartera.util.JsonPatches;
import lombok.RequiredArgsConstructor;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import org.springframework.transaction.support.TransactionTemplate;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.node.ObjectNode;

import java.sql.SQLException;
import java.time.Instant;
import java.time.LocalDate;
import java.time.format.DateTimeParseException;
import java.util.ArrayList;
import java.util.HashMap;
import java.util.List;
import java.util.Locale;
import java.util.Map;
import java.util.Objects;
import java.util.UUID;

/** Valores vigilados: alta, cambios parciales, borrado e importación desde un fichero. */
@Service
@RequiredArgsConstructor
public class WatchItemService {

    private static final String DUPLICATE = "Ese valor ya está en la lista.";
    /** Código de PostgreSQL. */
    private static final String FOREIGN_KEY_VIOLATION = "23503";

    private final WatchItemRepository items;
    private final WatchListService lists;
    private final JsonPatches patches;
    private final IsinLookup isins;
    private final TransactionTemplate tx;

    /** Los valores de todas las listas del usuario. */
    @Transactional(readOnly = true)
    public List<ItemResponse> all(UUID userId) {
        return items.findAllByUser(userId).stream().map(ItemResponse::of).toList();
    }

    /**
     * Alta de un valor. El ISIN que falte se busca después, ya fuera de la transacción: la búsqueda va a la red
     * (Yahoo, Financial Hub) y no debe retener la conexión ni el bloqueo de la fila mientras tanto.
     */
    public ItemResponse create(UUID userId, ItemRequest request) {
        return fillIsin(tx.execute(s -> {
            Quotas.check(items.countByUser(userId) + 1, Quotas.MAX_WATCH_ITEMS, "valores vigilados");
            return insert(userId, request);
        }));
    }

    /** Alta sin buscar el ISIN, dentro de la transacción de quien llama (restaurar una copia, que ya comprobó los topes). */
    @Transactional
    public ItemResponse insert(UUID userId, ItemRequest request) {
        WatchList list = lists.owned(userId, request.listId());
        WatchItem item = new WatchItem();
        item.setList(list);
        item.setPosition(items.maxPosition(list.getId()) + 1);
        apply(item, request);
        return save(item);
    }

    /**
     * Alta de todos los valores de una lista recién creada (restaurar una copia). La lista se lee una vez, las
     * posiciones se cuentan aquí y hay un solo flush al final: con {@link #insert}, cada valor costaba tres consultas
     * y un flush en vez de una consulta.
     */
    @Transactional
    public List<ItemResponse> insertAll(UUID userId, Long listId, List<ItemRequest> requests) {
        WatchList list = lists.owned(userId, listId);
        int position = items.maxPosition(listId);
        List<WatchItem> saved = new ArrayList<>(requests.size());
        try {
            for (ItemRequest request : requests) {
                WatchItem item = new WatchItem();
                item.setList(list);
                item.setPosition(++position);
                apply(item, request);
                // Sin flush por fila: cada flush repasa todo lo que la transacción tiene cargado, y con cientos de
                // valores el coste crecía con el cuadrado. Un valor repetido salta igual, en el alta o en el flush final.
                saved.add(items.save(item));
            }
            items.flush();
        } catch (DataIntegrityViolationException e) {
            throw clash(e);
        }
        return saved.stream().map(ItemResponse::of).toList();
    }

    public ItemResponse update(UUID userId, Long id, JsonNode patch) {
        if (patch == null || !patch.isObject()) throw ApiException.badRequest("La petición no es válida.");
        return fillIsin(tx.execute(s -> {
            WatchItem item = items.lockOwned(id, userId).orElseThrow(() -> ApiException.notFound("Valor no encontrado."));
            ItemRequest current = ItemResponse.of(item).toRequest();
            ObjectNode merged = patches.tree(current);
            JsonPatches.mergeShallow(merged, patch);
            ItemRequest next = patches.convert(merged, ItemRequest.class, null);
            // Con otra cotización, el ISIN anterior ya no vale si no llega uno nuevo.
            if (!next.symbol().equals(current.symbol()) && !patch.has("isin")) next = next.withIsin(null);
            if (!Objects.equals(next.listId(), current.listId())) {
                item.setList(lists.owned(userId, next.listId()));
                item.setPosition(items.maxPosition(next.listId()) + 1);
            }
            apply(item, next);
            item.setUpdatedAt(Instant.now());
            return save(item);
        }));
    }

    /** Sin ISIN, el de la cotización (o el de Financial Hub en fondos y ETF), si se sabe. Fuera de transacción. */
    public ItemResponse fillIsin(ItemResponse saved) {
        if (saved == null || saved.isin() != null) return saved;
        String isin = isins.isinOf(saved.symbol());
        if (isin == null) return saved;
        Integer done = tx.execute(s -> items.fillIsin(saved.id(), saved.symbol(), isin));
        return done != null && done > 0 ? saved.withIsin(isin) : saved;
    }

    @Transactional
    public void delete(UUID userId, Long id) {
        items.delete(items.findOwned(id, userId).orElseThrow(() -> ApiException.notFound("Valor no encontrado.")));
    }

    /** Un valor que ya está en la lista recibe solo los campos de su fila; uno nuevo se crea. Todo o nada. */
    @Transactional
    public ImportResponse importRows(UUID userId, Long listId, List<ObjectNode> rows) {
        WatchList list = lists.owned(userId, listId);
        Map<String, WatchItem> bySymbol = new HashMap<>();
        for (WatchItem i : items.lockByList(listId)) bySymbol.put(i.getSymbol(), i);
        int position = items.maxPosition(listId);
        long total = items.countByUser(userId);
        int created = 0;
        int updated = 0;
        for (int n = 0; n < rows.size(); n++) {
            String row = "Fila " + (n + 1);
            if (rows.get(n) == null) throw ApiException.badRequest(row + " · no es un valor");
            ObjectNode patch = rows.get(n).deepCopy();
            patch.remove("listId");
            JsonNode symbol = patch.get("symbol");
            if (symbol == null || !symbol.isString() || symbol.asString().isBlank()) {
                throw ApiException.badRequest(row + " · symbol: es obligatorio");
            }
            WatchItem existing = bySymbol.get(symbol.asString().trim().toUpperCase(Locale.ROOT));
            ItemRequest base = existing != null ? ItemResponse.of(existing).toRequest() : empty(listId);
            ObjectNode merged = patches.tree(base);
            JsonPatches.mergeShallow(merged, patch);
            ItemRequest request = patches.convert(merged, ItemRequest.class, row);
            WatchItem item = existing;
            if (item == null) {
                item = new WatchItem();
                item.setList(list);
                Quotas.check(++total, Quotas.MAX_WATCH_ITEMS, "valores vigilados");
                item.setPosition(++position);
                bySymbol.put(request.symbol(), item);
                created++;
            } else {
                item.setUpdatedAt(Instant.now());
                updated++;
            }
            apply(item, request);
            save(item);
        }
        return new ImportResponse(created, updated);
    }

    private ItemResponse save(WatchItem item) {
        try {
            return ItemResponse.of(items.saveAndFlush(item));
        } catch (DataIntegrityViolationException e) {
            throw clash(e);
        }
    }

    /** Sin la lista (se borró o se restauró una copia mientras se guardaba) no se ha guardado: no es un duplicado. */
    private static ApiException clash(DataIntegrityViolationException e) {
        GlobalExceptionHandler.rethrowIfBadValue(e);
        boolean listGone = e.getMostSpecificCause() instanceof SQLException cause && FOREIGN_KEY_VIOLATION.equals(cause.getSQLState());
        return listGone ? ApiException.notFound("Lista no encontrada.") : ApiException.conflict(DUPLICATE);
    }

    private static ItemRequest empty(Long listId) {
        return new ItemRequest(listId, null, null, null, null, null, null, null, null, null, false, null, null, null, false, null, null,
                null, null);
    }

    private static void apply(WatchItem item, ItemRequest r) {
        item.setSymbol(r.symbol());
        item.setTicker(r.ticker());
        item.setIsin(r.isin());
        item.setName(r.name());
        item.setBuyPrices(new ArrayList<>(r.buyPrices()));
        item.setBrokerTarget(r.brokerTarget());
        item.setBrokerName(r.brokerName());
        item.setInvestAmount(r.investAmount());
        item.setSharesOverride(r.sharesOverride());
        item.setOrderActive(r.orderActive());
        item.setOrderPrice(r.orderPrice());
        item.setOrderUntil(r.orderUntil());
        item.setSellPrices(new ArrayList<>(r.sellPrices()));
        item.setSellOrderActive(r.sellOrderActive());
        item.setSellOrderPrice(r.sellOrderPrice());
        item.setSellOrderUntil(r.sellOrderUntil());
        item.setNotes(r.notes());
        item.setMutedForever(ItemRequest.MUTED_FOREVER.equals(r.mutedUntil()));
        item.setMutedUntil(mutedUntil(r));
    }

    /** Hasta qué día calla sus avisos, o null (nunca o siempre). La forma ya está comprobada; que el día exista, no. */
    public static LocalDate mutedUntil(ItemRequest r) {
        if (r.mutedUntil() == null || ItemRequest.MUTED_FOREVER.equals(r.mutedUntil())) return null;
        try {
            return LocalDate.parse(r.mutedUntil());
        } catch (DateTimeParseException e) {
            throw ApiException.badRequest("mutedUntil: la fecha no existe");
        }
    }
}
