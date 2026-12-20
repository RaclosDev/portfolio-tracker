package com.cartera.dto;

import com.fasterxml.jackson.annotation.JsonInclude;
import jakarta.validation.Valid;
import jakarta.validation.constraints.AssertTrue;
import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Pattern;
import jakarta.validation.constraints.Size;

import java.util.List;
import java.util.Map;

/** Un dibujo del gráfico de velas: soporte, tendencia, canal, texto… */
@JsonInclude(JsonInclude.Include.NON_NULL)
public record ChartDrawing(
        @NotBlank @Size(max = 40) String id,
        @NotNull @Pattern(regexp = "hline|hray|vline|text|trend|ray|extended|fib|rect|arrow|channel|long|short|cross|pricelabel|flag|note|info|regression|fibtime|fibfan|gannbox|gannfan|gannsquare|anchoredtext|comment|signpost|pricenote|pricerange|daterange|datepricerange|circle|ellipse|callout|pitchfork|fibext|fibchannel|triangle|abcd|xabcd|elliott|hs|cypher|threedrives|trianglepat|elliottabc|arc|curve|rotrect|emoji|brush|path") String type,
        @NotNull @Size(min = 1, max = 400) List<@Valid @NotNull Point> points,
        @Pattern(regexp = "#[0-9a-fA-F]{6}") String color,
        @Min(1) @Max(4) Integer width,
        @Pattern(regexp = "solid|dashed|dotted") String style,
        Boolean locked,
        @Size(max = 200) String text,
        @Size(max = 24) List<@NotNull @Min(-10) @Max(10) Double> levels,
        @Size(max = 9) List<@NotNull @Pattern(regexp = "1m|5m|15m|30m|1h|4h|D|W|M") String> hideOn) {

    /** Puntos que lleva cada tipo de dibujo. */
    public static final Map<String, Integer> POINTS = Map.ofEntries(
            Map.entry("hline", 1), Map.entry("hray", 1), Map.entry("vline", 1), Map.entry("text", 1),
            Map.entry("trend", 2), Map.entry("ray", 2), Map.entry("extended", 2), Map.entry("fib", 2),
            Map.entry("rect", 2), Map.entry("arrow", 2),
            Map.entry("channel", 3), Map.entry("long", 3), Map.entry("short", 3),
            Map.entry("cross", 1), Map.entry("pricelabel", 1), Map.entry("flag", 1), Map.entry("note", 1), Map.entry("info", 2), Map.entry("regression", 2), Map.entry("fibtime", 2), Map.entry("fibfan", 2), Map.entry("gannbox", 2), Map.entry("gannfan", 2), Map.entry("pricerange", 2), Map.entry("daterange", 2), Map.entry("datepricerange", 2), Map.entry("circle", 2), Map.entry("ellipse", 2), Map.entry("callout", 2), Map.entry("pitchfork", 3), Map.entry("fibext", 3), Map.entry("fibchannel", 3), Map.entry("triangle", 3), Map.entry("abcd", 4), Map.entry("xabcd", 5), Map.entry("elliott", 6), Map.entry("hs", 7),
            Map.entry("cypher", 5), Map.entry("threedrives", 7), Map.entry("trianglepat", 4), Map.entry("elliottabc", 4), Map.entry("arc", 3), Map.entry("curve", 3), Map.entry("rotrect", 3), Map.entry("emoji", 1),
            Map.entry("gannsquare", 2), Map.entry("anchoredtext", 1), Map.entry("comment", 1), Map.entry("signpost", 1), Map.entry("pricenote", 2));

    /** Dibujos a mano alzada o por tramos: llevan los puntos que se hagan (al menos dos). */
    public static final java.util.Set<String> FREE = java.util.Set.of("brush", "path");

    /** Fecha de sesión, o fecha y hora UTC (YYYY-MM-DDTHH:MMZ) si se dibujó en un intervalo intradía. */
    public record Point(@NotNull @Pattern(regexp = "\\d{4}-\\d{2}-\\d{2}(T\\d{2}:\\d{2}Z)?") String t,
                        @NotNull Double p) {
        @AssertTrue(message = "el precio no es un número")
        boolean isFinitePrice() {
            return p == null || Double.isFinite(p);
        }
    }

    @AssertTrue(message = "Número de puntos incorrecto para el dibujo")
    boolean isPointCountRight() {
        if (type == null || points == null) return true;
        if (FREE.contains(type)) return points.size() >= 2;
        return !POINTS.containsKey(type) || points.size() == POINTS.get(type);
    }
}
