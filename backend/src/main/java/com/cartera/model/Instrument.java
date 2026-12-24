package com.cartera.model;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.GeneratedValue;
import jakarta.persistence.GenerationType;
import jakarta.persistence.Id;
import jakarta.persistence.Table;
import org.hibernate.annotations.JdbcTypeCode;
import org.hibernate.type.SqlTypes;
import lombok.Getter;
import lombok.NoArgsConstructor;
import lombok.Setter;

import java.time.Instant;
import java.util.Locale;
import java.util.Set;
import java.util.UUID;

/** Un valor de la cartera: el ticker del registro y cómo se cotiza. */
@Entity
@Table(name = "instruments")
@Getter
@Setter
@NoArgsConstructor
public class Instrument {

    @Id
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    private Long id;

    @Column(nullable = false, updatable = false)
    private UUID userId;

    @Column(nullable = false, length = 32)
    private String ticker;

    /** Símbolo de Yahoo Finance (TEF.MC, IBM…). Sin él no hay precio actual. */
    private String symbol;
    private String name;
    private String sector;

    @Column(nullable = false, length = 3)
    @JdbcTypeCode(SqlTypes.CHAR)
    private String currency = "EUR";

    private String isin;
    private String notes;

    /**
     * Tipo de valor: {@code EQUITY} (acción), {@code GROWTH} (acción de BME Growth o similar), {@code ETF}, {@code FUND} (fondo de
     * inversión no cotizado) u {@code OTHER}. Decide la regla de recompra (dos meses; un año en los fondos y en lo que
     * no está en un mercado regulado, que elige el usuario; art. 33.5.f y g
     * LIRPF) y si se puede traspasar con diferimiento (solo entre fondos; art. 94.1.a). Null: sin saber; el navegador
     * lo deduce entonces de la cotización o del símbolo y el nombre, y el servidor no rechaza nada por él.
     * <p>Se guarda porque deducirlo hacía depender la Renta de que la fuente de cotizaciones respondiera ese día. Lo
     * rellena la cotización la primera vez que se tiene ({@code PortfolioService}) y lo puede corregir el usuario.
     */
    @Column(length = 10)
    private String kind;

    @Column(nullable = false, updatable = false)
    private Instant createdAt = Instant.now();

    @Column(nullable = false)
    private Instant updatedAt = Instant.now();

    public Instrument(UUID userId, String ticker) {
        this.userId = userId;
        this.ticker = ticker;
    }

    public static final String FUND = "FUND";
    /** Los tipos que admite {@link #kind} (el CHECK de la migración V18 tiene los mismos). */
    public static final Set<String> KINDS = Set.of("EQUITY", "GROWTH", "ETF", FUND, "OTHER");

    /**
     * Tipo según el tipo de cotización de la fuente, solo cuando no deja dudas: acción, ETF o fondo. Lo demás
     * (índice, divisa, cripto, un tipo desconocido) da null y no se guarda.
     */
    public static String kindOfQuoteType(String quoteType) {
        if (quoteType == null) return null;
        return switch (quoteType.trim().toUpperCase(Locale.ROOT)) {
            case "EQUITY" -> "EQUITY";
            case "ETF" -> "ETF";
            case "MUTUALFUND", "FUND" -> FUND;
            default -> null;
        };
    }
}
