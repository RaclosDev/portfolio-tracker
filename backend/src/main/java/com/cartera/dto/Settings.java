package com.cartera.dto;

import com.fasterxml.jackson.annotation.JsonIgnoreProperties;
import com.fasterxml.jackson.annotation.JsonInclude;
import jakarta.validation.Valid;
import jakarta.validation.constraints.DecimalMax;
import jakarta.validation.constraints.DecimalMin;
import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Positive;
import jakarta.validation.constraints.Size;

import java.util.LinkedHashMap;
import java.util.List;
import java.util.Map;

/**
 * Ajustes de la interfaz y de los avisos. Se guardan como JSON; lo que falta toma el valor de
 * {@link #DEFAULTS} y lo que no se conoce se descarta (ver {@code SettingsService}).
 */
@JsonIgnoreProperties(ignoreUnknown = true)
public record Settings(
        @NotNull @Pattern(regexp = "[A-Z]{3}", message = "debe ser un código de divisa de 3 letras") String baseCurrency,
        @NotNull @Positive Double defaultInvest,
        /** Límites (% que le falta caer) de cada tramo; por encima de {@code far}, «muy lejos». */
        @NotNull @Valid Bands bands,
        @NotNull Map<String, @NotBlank @Size(max = 24) String> statusNames,
        @NotNull Map<String, @NotBlank @Size(max = 16) String> tagNames,
        boolean blinkReached,
        @Min(15) @Max(3600) int refreshSeconds,
        @NotNull Map<String, @NotNull @Pattern(regexp = HEX, message = "debe ser un color #RRGGBB") String> colors,
        @NotNull @Pattern(regexp = "system|light|dark") String theme,
        @NotNull @Pattern(regexp = "compact|normal|comfortable") String density,
        @NotNull @Pattern(regexp = "small|normal|large|xlarge") String fontSize,
        @NotNull @Size(max = 30) List<@NotNull @Size(max = 30) String> hiddenColumns,
        @NotNull @Size(max = 30) List<@NotNull @Size(max = 30) String> extraColumns,
        @NotNull @Valid Notifications notifications,
        /** Avisos de precio libres: «avísame si X sube de / baja de». Los vigila el servidor y llegan por push. */
        @NotNull @Size(max = 100) List<@NotNull @Valid PriceAlert> priceAlerts) {

    private static final String HEX = "#[0-9a-fA-F]{6}";
    private static final String HHMM = "[0-9]{2}:[0-9]{2}";

    /**
     * Un aviso: cuando {@code symbol} cruza hacia arriba ({@code above}) o hacia abajo ({@code below}) algo. Según
     * {@code kind}: un precio fijo ({@code price}, el de siempre; las bajadas de un X % y los objetivos de venta se
     * guardan ya convertidos en precio), una línea de tendencia dibujada ({@code line}) o un indicador
     * ({@code ind}: el precio cruza la línea del indicador, o el indicador cruza el nivel {@code price}).
     */
    @JsonIgnoreProperties(ignoreUnknown = true)
    public record PriceAlert(
            @NotBlank @Size(max = 40) String id,
            @NotBlank @Size(max = 32) String symbol,
            @Size(max = 120) String name,
            @NotNull @Pattern(regexp = "above|below") String op,
            double price,
            @Size(max = 40) String createdAt,
            @Size(max = 80) String note,
            @Pattern(regexp = "price|line|indicator") String kind,
            @Valid Line line,
            @Valid Ind ind) {

        public PriceAlert(String id, String symbol, String name, String op, double price, String createdAt, String note) {
            this(id, symbol, name, op, price, createdAt, note, null, null, null);
        }

        /** Tipo del aviso: sin él, de precio (los guardados antes de que hubiera otros). */
        public String kindOrPrice() {
            return kind == null ? "price" : kind;
        }

        @jakarta.validation.constraints.AssertTrue(message = "aviso incompleto")
        public boolean isComplete() {
            if (!Double.isFinite(price)) return false;
            return switch (kindOrPrice()) {
                case "line" -> line != null;
                case "indicator" -> ind != null && ("line".equals(ind.target()) ? ind.other() != null : "price".equals(ind.target()) || Double.isFinite(price));
                default -> price > 0;
            };
        }
    }

    /**
     * Línea de tendencia: dos puntos (fecha o fecha y hora UTC, y precio); se prolonga en el tiempo. {@code step}: minutos
     * de cada vela del gráfico intradía donde se dibujó (null en las diarias y en los avisos anteriores a este dato).
     * {@code ext}: con horario ampliado, velas de fuera de la sesión que pasan entre una y la siguiente (null, ninguna).
     * {@code log}: dibujada con escala logarítmica, es recta en logaritmos. {@code grid}: las velas que tiene de verdad cada
     * sesión del gráfico (null, las del horario de su bolsa y las {@code ext}). {@code every}: en velas de varios días o
     * semanas, las sesiones de cada una; la línea avanza al empezar la vela, contando desde {@code t2}.
     */
    @JsonIgnoreProperties(ignoreUnknown = true)
    public record Line(
            @NotNull @Pattern(regexp = "\\d{4}-\\d{2}-\\d{2}(T\\d{2}:\\d{2}Z)?") String t1,
            double p1,
            @NotNull @Pattern(regexp = "\\d{4}-\\d{2}-\\d{2}(T\\d{2}:\\d{2}Z)?") String t2,
            double p2,
            @Min(1) @Max(1440) Integer step,
            @JsonInclude(JsonInclude.Include.NON_NULL) @Min(0) @Max(1440) Integer ext,
            @JsonInclude(JsonInclude.Include.NON_NULL) Boolean log,
            @JsonInclude(JsonInclude.Include.NON_NULL) @Valid Grid grid,
            @JsonInclude(JsonInclude.Include.NON_NULL) @Min(2) @Max(1000) Integer every) {

        public Line(String t1, double p1, String t2, double p2) {
            this(t1, p1, t2, p2, null, null, null, null, null);
        }

        public Line(String t1, double p1, String t2, double p2, Integer step) {
            this(t1, p1, t2, p2, step, null, null, null, null);
        }

        public Line(String t1, double p1, String t2, double p2, Integer step, Integer ext, Boolean log) {
            this(t1, p1, t2, p2, step, ext, log, null, null);
        }
    }

    /**
     * Las velas de cada sesión en un gráfico intradía: por tramos seguidos, el minuto del día en que empieza cada uno (en la
     * zona {@code tz}) y cuántas velas son.
     */
    @JsonIgnoreProperties(ignoreUnknown = true)
    public record Grid(@NotNull @Size(max = 40) String tz, @NotNull @Size(min = 2, max = 1440) List<@NotNull @Min(0) @Max(1440) Integer> slots) {

        @com.fasterxml.jackson.annotation.JsonIgnore
        @jakarta.validation.constraints.AssertTrue(message = "velas de la línea no válidas")
        public boolean isUsable() {
            if (tz == null || slots == null || slots.isEmpty() || slots.size() % 2 != 0) return false;
            for (int i = 0; i < slots.size(); i += 2) {
                if (slots.get(i) == null || slots.get(i + 1) == null || slots.get(i + 1) < 1) return false;
                if (i > 0 && slots.get(i) <= slots.get(i - 2)) return false;
            }
            try {
                java.time.ZoneId.of(tz);
                return true;
            } catch (java.time.DateTimeException e) {
                return false;
            }
        }
    }

    /**
     * Indicador del aviso, calculado con las velas diarias: {@code target} {@code price} compara el precio con la línea
     * {@code line} del indicador; {@code level}, esa línea con el nivel del aviso (RSI por encima de 70…); {@code line},
     * esa línea con otra ({@code other}): la señal del MACD, otra media (la de 20 cruza la de 200)…
     */
    @JsonIgnoreProperties(ignoreUnknown = true)
    public record Ind(
            @NotNull @Pattern(regexp = "sma|ema|wma|rsi|macd|bb") String kind,
            @Size(max = 8) Map<@NotBlank @Size(max = 12) String, @NotNull Double> params,
            @NotNull @Pattern(regexp = "v|ma|macd|signal|hist|upper|mid|lower") String line,
            @NotNull @Pattern(regexp = "price|level|line") String target,
            @Size(max = 40) String label,
            @Valid Other other) {

        public Ind(String kind, Map<String, Double> params, String line, String target, String label) {
            this(kind, params, line, target, label, null);
        }
    }

    /** La otra línea de un aviso de cruce entre líneas: del mismo indicador o de otro. */
    @JsonIgnoreProperties(ignoreUnknown = true)
    public record Other(
            @NotNull @Pattern(regexp = "sma|ema|wma|rsi|macd|bb") String kind,
            @Size(max = 8) Map<@NotBlank @Size(max = 12) String, @NotNull Double> params,
            @NotNull @Pattern(regexp = "v|ma|macd|signal|hist|upper|mid|lower") String line,
            @Size(max = 40) String label) {
    }

    @JsonIgnoreProperties(ignoreUnknown = true)
    public record Bands(
            @DecimalMin("0") @DecimalMax("100") double veryNear,
            @DecimalMin("0") @DecimalMax("100") double near,
            @DecimalMin("0") @DecimalMax("100") double far) {
    }

    /** Avisos que manda el servidor a los dispositivos suscritos. */
    @JsonIgnoreProperties(ignoreUnknown = true)
    public record Notifications(
            boolean enabled,
            boolean reached,
            boolean near,
            boolean orders,
            /** No comprobar sábados y domingos. */
            boolean skipWeekends,
            /** Sin avisos entre quietFrom y quietTo (hora de España). */
            boolean quietHours,
            @NotNull @Pattern(regexp = HHMM) String quietFrom,
            @NotNull @Pattern(regexp = HHMM) String quietTo,
            boolean dailySummary,
            @NotNull @Pattern(regexp = HHMM) String dailySummaryAt,
            /** Los tres de antes, para la venta. Sin guardar (ajustes de antes de separarlos), lo mismo que en la compra. */
            Boolean sellReached,
            Boolean sellNear,
            Boolean sellOrders) {

        /** Sin los de venta: valen los mismos que en la compra. */
        public Notifications(boolean enabled, boolean reached, boolean near, boolean orders, boolean skipWeekends,
                             boolean quietHours, String quietFrom, String quietTo, boolean dailySummary,
                             String dailySummaryAt) {
            this(enabled, reached, near, orders, skipWeekends, quietHours, quietFrom, quietTo, dailySummary,
                    dailySummaryAt, null, null, null);
        }

        // Con métodos propios y no en el constructor: así lo guardado sigue diciendo «sin elegir» y, si después se
        // apaga la compra desde una versión antigua de la app, la venta la sigue como hasta ahora.
        public boolean sellReachedOn() {
            return sellReached == null ? reached : sellReached;
        }

        public boolean sellNearOn() {
            return sellNear == null ? near : sellNear;
        }

        public boolean sellOrdersOn() {
            return sellOrders == null ? orders : sellOrders;
        }
    }

    public static final Settings DEFAULTS = new Settings(
            "EUR", 2500d,
            new Bands(5, 10, 20),
            ordered("reached", "En zona", "veryNear", "Muy cerca", "near", "Cerca", "far", "Lejos", "veryFar", "Muy lejos"),
            ordered("equity", "ACC", "etf", "ETF", "muted", "Sin avisos"),
            true, 60,
            ordered("reached", "#00ff5e", "veryNear", "#00ff5e", "near", "#ffcb13", "far", "#ff0000",
                    "veryFar", "#000000", "sell", "#ff7a00", "equity", "#64748b", "etf", "#64748b", "base", "#64748b",
                    "fx", "#0284c7", "order", "#001eff", "expired", "#ff0000", "muted", "#a1a1aa",
                    "up", "#00ff1e", "down", "#ff0000", "broker", "#7c3aed", "consensus", "#2563eb"),
            "system", "normal", "normal",
            List.of(), List.of(),
            new Notifications(true, true, true, true, true, true, "22:00", "08:00", true, "09:15"),
            List.of());

    private static Map<String, String> ordered(String... keyValues) {
        Map<String, String> map = new LinkedHashMap<>();
        for (int i = 0; i < keyValues.length; i += 2) map.put(keyValues[i], keyValues[i + 1]);
        return java.util.Collections.unmodifiableMap(map);
    }
}
