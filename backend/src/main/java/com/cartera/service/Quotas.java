package com.cartera.service;

import com.cartera.exception.ApiException;

/**
 * Topes por cuenta. Están muy por encima de cualquier uso real de una persona y existen para que una sola cuenta (o una
 * copia de 12 MB restaurada una y otra vez) no llene la base de datos. Al pasarlos la API responde 422 con un mensaje
 * claro; lo ya guardado nunca se borra por superar un tope nuevo.
 */
public final class Quotas {

    public static final int MAX_LISTS = 50;
    /** Valores vigilados en total, sumando todas las listas. */
    public static final int MAX_WATCH_ITEMS = 2_000;
    public static final int MAX_INSTRUMENTS = 1_000;
    public static final int MAX_OPERATIONS = 20_000;
    /** Dispositivos con avisos push por cuenta. */
    public static final int MAX_PUSH_DEVICES = 10;
    /**
     * Lo que suman, como mucho, las copias guardadas de una cuenta (se borran las más antiguas; la última se conserva
     * siempre). Se mide el JSON sin comprimir, no lo que ocupa en la base: PostgreSQL lo guarda comprimido unas nueve
     * veces. Medido con una cuenta de 20.000 operaciones: cada copia son 7,5 MB de JSON y 0,86 MB en la base, así que
     * este tope le deja 8 copias (unos 7 MB reales, menos que los 10 MB de su propia tabla de operaciones). Con 10 MB
     * le quedaría una sola copia, la de justo antes de restaurar, y perdería las diarias sin ahorrar apenas espacio.
     */
    public static final long MAX_SNAPSHOT_BYTES = 64L * 1024 * 1024;
    /**
     * Valores con dibujos en el gráfico. Cada valor admite 200 dibujos, pero antes no había tope de valores (cualquier
     * texto de hasta 32 caracteres vale como símbolo). Quien más vigila tiene 2.000 valores; dibujar en mil ya es
     * mucho más de lo que hace nadie a mano.
     */
    public static final int MAX_DRAWING_SYMBOLS = 1_000;
    /**
     * Lo que ocupan en la base, como mucho, todos los dibujos de una cuenta. Un dibujo normal son unos 200 bytes y un
     * trazo a mano alzada, hasta 18 kB: una cuenta con 300 valores y 30 dibujos en cada uno no llega a 2 MB. Sin este
     * tope, mil valores con 200 trazos largos cada uno eran más de 3 GB en una base de 0,5 GB.
     */
    public static final long MAX_DRAWINGS_BYTES = 8L * 1024 * 1024;

    private Quotas() {
    }

    /** Falla con un 422 si {@code count} supera el tope. */
    public static void check(long count, int max, String what) {
        if (count > max) throw ApiException.limit("Has llegado al límite de " + what + " por cuenta (" + max + ").");
    }
}
