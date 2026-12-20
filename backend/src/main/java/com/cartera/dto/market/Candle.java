package com.cartera.dto.market;

import com.fasterxml.jackson.annotation.JsonInclude;
import com.fasterxml.jackson.annotation.JsonInclude.Include;

/**
 * Vela: fecha AAAA-MM-DD (diaria) o fecha y hora UTC de su inicio (intradía). El volumen (títulos negociados) es
 * null si la fuente no lo da (fondos, sesión completada con FT). {@code s} solo viene en las velas con horario
 * ampliado que caen fuera de la sesión: «pre», «post» u «overnight» (la sesión nocturna de EE. UU.).
 */
public record Candle(String t, double o, double h, double l, double c, Double v,
                     @JsonInclude(Include.NON_NULL) String s) {

    public Candle(String t, double o, double h, double l, double c, Double v) {
        this(t, o, h, l, c, v, null);
    }

    public Candle(String t, double o, double h, double l, double c) {
        this(t, o, h, l, c, null, null);
    }
}
