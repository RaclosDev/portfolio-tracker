package com.cartera.service.portfolio;

import com.cartera.dto.portfolio.InstrumentRequest;
import com.cartera.dto.portfolio.InstrumentResponse;
import com.cartera.dto.portfolio.OperationRequest;
import com.cartera.dto.portfolio.OperationResponse;
import com.cartera.dto.portfolio.PortfolioDtos.BulkBrokerRequest;
import com.cartera.dto.portfolio.PortfolioDtos.BulkBrokerResponse;
import com.cartera.dto.portfolio.PortfolioDtos.ImportRequest;
import com.cartera.dto.portfolio.PortfolioDtos.ImportResponse;
import com.cartera.exception.ApiException;
import com.cartera.exception.InvalidDataException;
import com.cartera.service.Quotas;
import com.cartera.model.Instrument;
import com.cartera.model.Operation;
import com.cartera.model.OperationType;
import com.cartera.repository.InstrumentRepository;
import com.cartera.repository.OperationRepository;
import com.cartera.repository.WatchItemRepository;
import com.cartera.service.backup.BackupService;
import com.cartera.util.JsonPatches;
import lombok.RequiredArgsConstructor;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.node.ObjectNode;

import java.math.BigDecimal;
import java.math.MathContext;
import java.text.Normalizer;
import java.time.Instant;
import java.util.ArrayList;
import java.util.HashSet;
import java.util.List;
import java.util.Set;
import java.util.UUID;

/**
 * Altas, cambios y bajas del registro de la cartera. Cada cambio se valida sobre el registro completo dentro de la
 * misma transacción y con la cartera del usuario bloqueada: dos peticiones a la vez (dos ventas, venta y borrado…)
 * no pueden pasar la validación cada una por su lado y dejar juntas un registro que no cuadra.
 */
@Service
@RequiredArgsConstructor
public class OperationService {

    private static final MathContext TWELVE = new MathContext(12);
    /** El tope de «orden en el día» ({@link OperationRequest}). */
    private static final int MAX_DAY_ORDER = 99;

    private final OperationRepository operations;
    private final InstrumentRepository instruments;
    private final WatchItemRepository watchItems;
    private final BackupService backup;
    private final JsonPatches patches;

    /**
     * Alta de una operación. Crea el valor si es nuevo; falla si el registro deja de cuadrar.
     * <p>Con {@code clientId} (un UUID por formulario), repetirla devuelve la operación ya guardada sin tocar nada: el
     * cliente reintenta cuando se pierde la respuesta. Se mira con la cartera bloqueada, así que dos iguales a la vez
     * tampoco crean dos. Va junto a la operación y no dentro: no es un dato suyo ni sale en las copias.
     * <p>Con {@code before} (las que iban detrás ese día), es una operación borrada que se recupera: vuelve a su puesto.
     */
    @Transactional
    public OperationResponse create(UUID userId, JsonNode body) {
        if (body == null || !body.isObject() || !body.path("operation").isObject()) {
            throw ApiException.badRequest("La petición no es válida.");
        }
        OperationRequest data = patches.convert(body.path("operation"), OperationRequest.class, "operation");
        rejectOutOfRange(data.outOfRange());
        JsonNode instrument = instrumentPatch(body);
        UUID clientId = clientId(body);
        Set<Long> before = beforeIds(body);
        operations.lockPortfolio(userId);
        Operation saved = clientId == null ? null : operations.findByUserIdAndClientId(userId, clientId).orElse(null);
        if (saved != null) return OperationResponse.of(saved);
        assertCurrencyUnchanged(userId, data.ticker(), currencyIn(instrument), null);
        Operation op = new Operation();
        op.setUserId(userId);
        op.setClientId(clientId);
        PortfolioMapper.apply(op, data);
        operations.save(op);
        if (!before.isEmpty()) putBack(userId, op, before);
        saveInstrument(userId, data.ticker(), instrument);
        assertWithinQuotas(userId);
        assertValid(userId);
        return OperationResponse.of(op);
    }

    /**
     * Coloca una operación recuperada delante de las que tenía detrás ese día. Su número es nuevo y el número desempata,
     * así que sin esto pasaría a ser la última y cambiarían los lotes, la ganancia y la Renta. Si ya queda delante, no se
     * toca nada; si no, se numeran («orden en el día») ella y las que van antes, sin cambiar el orden de las demás.
     */
    private void putBack(UUID userId, Operation op, Set<Long> before) {
        List<Operation> day = new ArrayList<>(Ledger.sorted(operations.findAllOrdered(userId)).stream()
                .filter(o -> o.getDate().equals(op.getDate())).toList());
        int at = 0;
        while (at < day.size() && !before.contains(day.get(at).getId())) at++;
        if (at == day.size() || day.indexOf(op) < at) return;
        day.remove(op);
        day.add(at, op);
        int last = at;
        for (int i = at; i < day.size(); i++) if (day.get(i).getDayOrder() != null) last = i;
        if (last >= MAX_DAY_ORDER) return;
        for (int i = 0; i <= last; i++) {
            Operation o = day.get(i);
            if (Integer.valueOf(i + 1).equals(o.getDayOrder())) continue;
            o.setDayOrder(i + 1);
            o.setUpdatedAt(Instant.now());
        }
        operations.flush();
    }

    /** Sin la versión con la que se leyó (cabecera, cuerpo o ninguna): como antes, sin comprobar. */
    public OperationResponse update(UUID userId, Long id, JsonNode body) {
        return update(userId, id, body, null);
    }

    /**
     * Acepta {@code {operation, instrument?}} o la operación sola. La versión con la que el cliente abrió la operación
     * llega en {@code ifMatch} (cabecera If-Match, como los dibujos) o en {@code operation.version}; si ya no es la
     * actual, otra pestaña o dispositivo la ha cambiado después y no se pisa (409). Sin versión no se comprueba
     * (clientes de antes de esta comprobación).
     * <p>El importe de un traspaso completo es el mismo en sus dos mitades: al cambiarlo en una, cambia en la otra. En
     * {@code linked} ({@code {id, version}}) llega la otra como la conoce el cliente; si ya no es esa, 409.
     */
    @Transactional
    public OperationResponse update(UUID userId, Long id, JsonNode body, String ifMatch) {
        if (body == null || !body.isObject()) throw ApiException.badRequest("La petición no es válida.");
        boolean wrapped = body.path("operation").isObject();
        JsonNode operation = wrapped ? body.get("operation") : body;
        OperationRequest data = patches.convert(operation, OperationRequest.class, wrapped ? "operation" : null);
        String expected = ifMatch != null ? ifMatch
                : operation.path("version").isIntegralNumber() ? operation.get("version").asString() : null;
        JsonNode instrument = wrapped ? instrumentPatch(body) : null;
        operations.lockPortfolio(userId);
        Operation op = operations.findByIdAndUserId(id, userId)
                .orElseThrow(() -> ApiException.notFound("Operación no encontrada."));
        // Repetir un cambio que ya se guardó (se perdió la respuesta) no es pisar el de otra pestaña.
        OperationRequest before = OperationResponse.of(op).toRequest();
        boolean changed = !before.equals(data);
        if (changed) assertVersion(op, expected);
        // Lo que ya estaba fuera de los límites (de antes de que los hubiera) no impide corregir el resto.
        List<String> outOfRange = data.outOfRange();
        if (!outOfRange.isEmpty()) outOfRange.removeAll(before.outOfRange());
        rejectOutOfRange(outOfRange);
        assertCurrencyUnchanged(userId, data.ticker(), currencyIn(instrument), id);
        if (changed) {
            matchTransferAmount(userId, op, data, wrapped ? body.path("linked") : null);
            PortfolioMapper.apply(op, data);
            op.setUpdatedAt(Instant.now());
        }
        saveInstrument(userId, data.ticker(), instrument);
        assertWithinQuotas(userId);
        assertValid(userId);
        // La respuesta lleva la versión nueva: el cliente la usa en el siguiente cambio.
        operations.flush();
        return OperationResponse.of(op);
    }

    /** Solo el importe: es lo único que las dos mitades comparten además de la referencia, que es lo que las une. */
    private void matchTransferAmount(UUID userId, Operation op, OperationRequest data, JsonNode linked) {
        OperationType other = op.getType() == OperationType.TRANSFER_OUT ? OperationType.TRANSFER_IN
                : op.getType() == OperationType.TRANSFER_IN ? OperationType.TRANSFER_OUT : null;
        if (other == null || op.getTransferRef() == null || data.type() != op.getType()
                || !op.getTransferRef().equals(data.transferRef()) || op.getAmountEur() == data.amountEur()) return;
        Operation half = operations.findAllOrdered(userId).stream()
                .filter(o -> o.getType() == other && op.getTransferRef().equals(o.getTransferRef())).findFirst().orElse(null);
        if (half == null) return;
        if (linked != null && linked.path("version").isIntegralNumber()
                && (linked.path("id").asLong() != half.getId() || linked.path("version").asLong() != half.getVersion())) {
            throw ApiException.conflict("La otra mitad del traspaso ha cambiado en otra pestaña o dispositivo. Recarga y vuelve a hacer el cambio.");
        }
        half.setAmountEur(data.amountEur());
        half.setUpdatedAt(Instant.now());
    }

    public void delete(UUID userId, Long id) {
        delete(userId, id, null);
    }

    /** Con {@code ifMatch}, no se borra una operación que otra pestaña ha cambiado después de abrirla aquí. */
    @Transactional
    public void delete(UUID userId, Long id, String ifMatch) {
        operations.lockPortfolio(userId);
        Operation op = operations.findByIdAndUserId(id, userId)
                .orElseThrow(() -> ApiException.notFound("Operación no encontrada."));
        assertVersion(op, ifMatch);
        operations.delete(op);
        assertValid(userId);
    }

    private static void assertVersion(Operation op, String expected) {
        if (expected == null || matches(expected, String.valueOf(op.getVersion()))) return;
        throw ApiException.conflict("Esta operación ha cambiado en otra pestaña o dispositivo. Recarga y vuelve a hacer el cambio.");
    }

    /** Compara con la cabecera If-Match: admite comillas, el prefijo débil {@code W/} y {@code *} (como los dibujos). */
    static boolean matches(String ifMatch, String current) {
        String value = ifMatch.trim();
        if (value.equals("*")) return true;
        if (value.startsWith("W/")) value = value.substring(2);
        if (value.length() >= 2 && value.startsWith("\"") && value.endsWith("\"")) value = value.substring(1, value.length() - 1);
        return value.equals(current);
    }

    /** El bróker decide el FIFO por cuenta: se valida el registro igual que en un alta. */
    @Transactional
    public BulkBrokerResponse setBroker(UUID userId, BulkBrokerRequest req) {
        operations.lockPortfolio(userId);
        int updated = operations.setBroker(userId, req.ids(), req.broker(), req.needsReview(), Instant.now());
        assertValid(userId);
        return new BulkBrokerResponse(updated);
    }

    @Transactional
    public InstrumentResponse updateInstrument(UUID userId, String ticker, JsonNode patch) {
        if (patch == null || !patch.isObject()) throw ApiException.badRequest("La petición no es válida.");
        operations.lockPortfolio(userId);
        Instrument current = instruments.findByUserIdAndTicker(userId, ticker.trim().toUpperCase())
                .orElseThrow(() -> ApiException.notFound("Valor no encontrado."));
        assertCurrencyUnchanged(userId, current.getTicker(), currencyIn(patch), null);
        ObjectNode merged = patches.tree(InstrumentResponse.of(current).toRequest());
        JsonPatches.mergeShallow(merged, patch);
        merged.put("ticker", current.getTicker());
        PortfolioMapper.apply(current, patches.convert(merged, InstrumentRequest.class, null));
        // Cambiar el ISIN junta o separa posiciones, y el tipo decide si un traspaso vale: el registro tiene que
        // seguir cuadrando.
        if (patch.has("isin") || patch.has("kind")) assertValid(userId);
        return InstrumentResponse.of(current);
    }

    private static void rejectOutOfRange(List<String> issues) {
        if (!issues.isEmpty()) throw new InvalidDataException(issues);
    }

    /** Añade movimientos con copia previa y valida la cartera completa en una sola transacción. */
    @Transactional
    public ImportResponse importOperations(UUID userId, ImportRequest data) {
        // Serializa importaciones y altas manuales para comprobar duplicados sobre el estado definitivo.
        operations.lockPortfolio(userId);
        SeenOperations seen = new SeenOperations();
        operations.findAllOrdered(userId).forEach(o -> seen.add(OperationResponse.of(o).toRequest()));
        boolean allowDuplicates = Boolean.TRUE.equals(data.allowDuplicates());
        List<OperationRequest> additions = new ArrayList<>();
        for (OperationRequest op : data.operations()) {
            if (!allowDuplicates && seen.contains(op)) continue;
            seen.add(op);
            additions.add(op);
        }
        rejectOutOfRange(additions.stream()
                .flatMap(op -> op.outOfRange().stream().map(w -> op.ticker() + " · " + op.date() + " · " + w)).toList());
        int skipped = data.operations().size() - additions.size();
        if (additions.isEmpty()) return new ImportResponse(0, skipped, null);
        Quotas.check(operations.countByUserId(userId) + additions.size(), Quotas.MAX_OPERATIONS, "operaciones");

        Long savedTo = backup.snapshot(userId, "antes de importar la cartera", true);
        for (OperationRequest op : additions) {
            Operation o = new Operation();
            o.setUserId(userId);
            PortfolioMapper.apply(o, op);
            operations.save(o);
        }
        Set<String> tickers = new HashSet<>();
        additions.forEach(op -> tickers.add(op.ticker()));
        if (data.renewed() != null) renewIsins(userId, data);
        Set<String> hasSplit = new HashSet<>();
        operations.findAllOrdered(userId).stream().filter(o -> o.getType() == OperationType.SPLIT)
                .forEach(o -> hasSplit.add(o.getTicker()));
        for (InstrumentRequest i : data.instruments()) {
            if (!tickers.contains(i.ticker())) continue;
            Instrument cur = instruments.findByUserIdAndTicker(userId, i.ticker()).orElse(null);
            if (cur == null) {
                Instrument created = new Instrument(userId, i.ticker());
                PortfolioMapper.apply(created, i);
                instruments.save(created);
                continue;
            }
            // Un split estrena ISIN: el extracto puede traer el viejo o el nuevo del mismo valor.
            boolean renewed = hasSplit.contains(i.ticker());
            if (!cur.getCurrency().equals(i.currency())
                    || (!renewed && cur.getIsin() != null && i.isin() != null && !cur.getIsin().equals(i.isin()))) {
                throw ApiException.badRequest("La divisa o el ISIN de " + i.ticker() + " no coincide con el valor guardado.");
            }
            // Lo ya guardado (cotización, nombre, notas…) manda sobre lo que trae el Excel.
            PortfolioMapper.apply(cur, new InstrumentRequest(i.ticker(), first(cur.getSymbol(), i.symbol()),
                    first(cur.getName(), i.name()), first(cur.getSector(), i.sector()), i.currency(),
                    first(cur.getIsin(), i.isin()), first(cur.getNotes(), i.notes()), first(cur.getKind(), i.kind())));
        }
        tickers.forEach(t -> ensureInstrument(userId, t));
        assertWithinQuotas(userId);
        assertValid(userId);
        return new ImportResponse(additions.size(), skipped, savedTo);
    }

    /** Un cambio de ISIN vale para todos los tickers que lo comparten y para las listas, como tras un split. */
    private void renewIsins(UUID userId, ImportRequest data) {
        Set<String> renewed = new HashSet<>();
        data.renewed().forEach(t -> renewed.add(t.trim().toUpperCase()));
        for (InstrumentRequest i : data.instruments()) {
            Instrument cur = renewed.contains(i.ticker()) && i.isin() != null
                    ? instruments.findByUserIdAndTicker(userId, i.ticker()).orElse(null) : null;
            if (cur == null || cur.getIsin() == null || cur.getIsin().equals(i.isin())) continue;
            String old = cur.getIsin();
            for (Instrument same : instruments.findByUserIdOrderByTicker(userId)) {
                if (!old.equals(same.getIsin())) continue;
                same.setIsin(i.isin());
                same.setUpdatedAt(Instant.now());
                if (same.getSymbol() != null) watchItems.renewIsin(userId, same.getSymbol(), old, i.isin());
            }
        }
    }

    /** Huella para no importar dos veces el mismo movimiento (no cuentan el origen, las notas ni la revisión). */
    public static String fingerprint(OperationRequest o) {
        return movement(o) + "|" + normalizeText(o.broker());
    }

    /** La huella sin el bróker, que se puede haber asignado después. */
    static String movement(OperationRequest o) {
        return String.join("|", o.date(), o.ticker().toUpperCase(), o.type().code(), n(o.shares()), n(o.price()),
                n(o.amountEur()), n(o.fees()), n(o.fxRate()), n(zero(o.withholdingEs())), n(zero(o.withholdingForeign())),
                n(o.splitRatio()), String.valueOf(o.transferRef()));
    }

    // ------------------------------------------------------------------------------------------------------------

    /** Tras guardar, dentro de la transacción: si se pasa algún tope, todo se deshace. */
    private void assertWithinQuotas(UUID userId) {
        Quotas.check(operations.countByUserId(userId), Quotas.MAX_OPERATIONS, "operaciones");
        Quotas.check(instruments.countByUserId(userId), Quotas.MAX_INSTRUMENTS, "valores de la cartera");
    }

    private void assertValid(UUID userId) {
        PortfolioService.assertValid(operations.findAllOrdered(userId), instruments.findByUserIdOrderByTicker(userId));
    }

    /**
     * Cambiar la divisa de un valor descuadraría los precios ya apuntados en la divisa anterior. Sí se permite
     * mientras ninguna otra operación tenga precio (vincular la cotización más tarde).
     */
    private void assertCurrencyUnchanged(UUID userId, String ticker, String currency, Long exceptId) {
        if (currency == null) return;
        Instrument current = instruments.findByUserIdAndTicker(userId, ticker.toUpperCase()).orElse(null);
        if (current == null || current.getCurrency().equals(currency)) return;
        if (operations.existsPriced(userId, ticker, exceptId)) {
            throw ApiException.badRequest(ticker + " ya tiene operaciones en " + current.getCurrency()
                    + ": no se puede cambiar su divisa.");
        }
    }

    private JsonNode instrumentPatch(JsonNode body) {
        JsonNode node = body.get("instrument");
        if (node == null || node.isNull()) return null;
        if (!node.isObject()) throw ApiException.badRequest("instrument: debe ser un objeto");
        return node;
    }

    private static UUID clientId(JsonNode body) {
        JsonNode node = body.get("clientId");
        if (node == null || node.isNull()) return null;
        try {
            return UUID.fromString(node.asString());
        } catch (RuntimeException e) {
            throw ApiException.badRequest("clientId: identificador no válido");
        }
    }

    private static Set<Long> beforeIds(JsonNode body) {
        JsonNode node = body.get("before");
        Set<Long> ids = new HashSet<>();
        if (node == null || node.isNull()) return ids;
        if (!node.isArray()) throw ApiException.badRequest("before: debe ser una lista");
        for (JsonNode id : node) {
            if (!id.isIntegralNumber()) throw ApiException.badRequest("before: identificador no válido");
            ids.add(id.asLong());
        }
        return ids;
    }

    private static String currencyIn(JsonNode patch) {
        // Una lista o un objeto no se pueden leer como texto: los rechaza después la conversión del valor, con un 400.
        if (patch == null || !patch.hasNonNull("currency") || !patch.get("currency").isValueNode()) return null;
        return patch.get("currency").asString().trim().toUpperCase();
    }

    /** Crea el valor si es nuevo y, si llega, fusiona encima el valor que acompaña a la operación. */
    private void saveInstrument(UUID userId, String ticker, JsonNode patch) {
        Instrument instrument = ensureInstrument(userId, ticker);
        if (patch == null) return;
        ObjectNode merged = patches.tree(InstrumentResponse.of(instrument).toRequest());
        JsonPatches.mergeShallow(merged, patch);
        merged.put("ticker", ticker);
        PortfolioMapper.apply(instrument, patches.convert(merged, InstrumentRequest.class, "instrument"));
    }

    private Instrument ensureInstrument(UUID userId, String ticker) {
        return instruments.findByUserIdAndTicker(userId, ticker)
                .orElseGet(() -> instruments.save(new Instrument(userId, ticker)));
    }

    private static String first(String a, String b) {
        return a != null ? a : b;
    }

    private static Double zero(Double v) {
        return v == null ? 0 : v;
    }

    private static String n(Double v) {
        if (v == null) return "null";
        return new BigDecimal(v).round(TWELVE).stripTrailingZeros().toPlainString();
    }

    static String normalizeText(String v) {
        String s = Normalizer.normalize(v == null ? "" : v.trim(), Normalizer.Form.NFD);
        return s.replaceAll("\\p{M}", "").toLowerCase().replaceAll("[_\\s.-]+", " ");
    }
}
