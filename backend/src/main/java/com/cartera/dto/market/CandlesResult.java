package com.cartera.dto.market;

import com.fasterxml.jackson.annotation.JsonInclude;
import com.fasterxml.jackson.annotation.JsonInclude.Include;

import java.util.List;

/**
 * Velas del gráfico; {@code stale} si las fuentes fallaron y se sirve lo último guardado. {@code renew} solo viene
 * cuando se ha contestado con lo guardado para no esperar: conviene pedir a continuación las de ahora.
 */
public record CandlesResult(List<Candle> candles, boolean stale, @JsonInclude(Include.NON_NULL) Boolean renew) {

    public CandlesResult(List<Candle> candles, boolean stale) {
        this(candles, stale, null);
    }
}
