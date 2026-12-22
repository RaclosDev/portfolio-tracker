package com.cartera.dto.market;

/** Split de una acción: {@code date} (AAAA-MM-DD, día de la bolsa) y acciones nuevas por cada antigua. */
public record Split(String date, double ratio) {
}
