package com.cartera.dto.market;

import java.time.Instant;

/**
 * Salto brusco entre dos precios seguidos de un valor (la mitad, el doble…), que puede ser un split.
 *
 * @param split acciones nuevas por cada antigua (2 en un «2 por 1», 0,1 al agrupar 10 en 1) si la fuente lo confirma;
 *              null si no se sabe: puede ser una caída o una subida de verdad
 * @param checkAgainAt a partir de cuándo se puede volver a preguntar a la fuente, mientras no lo confirme
 */
public record PriceJump(double before, double after, Instant at, Double split, Instant checkAgainAt) {
}
