package com.cartera.model;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.Id;
import jakarta.persistence.Table;
import lombok.AllArgsConstructor;
import lombok.Builder;
import lombok.Getter;
import lombok.NoArgsConstructor;
import lombok.Setter;

import java.time.Instant;
import java.util.UUID;

/**
 * Reto de un registro o un inicio de sesión con llave de acceso en curso. Va en la base y no en memoria para que
 * sobreviva a un reinicio entre las dos peticiones. Un solo uso: se borra al comprobarlo.
 */
@Entity
@Table(name = "passkey_challenges")
@Getter
@Setter
@Builder
@NoArgsConstructor
@AllArgsConstructor
public class PasskeyChallenge {

    @Id
    @Column(length = 64)
    private String id;

    /** Cuenta que añade la llave; null en los inicios de sesión. */
    private UUID userId;

    @Column(nullable = false, columnDefinition = "TEXT")
    private String requestJson;

    @Column(nullable = false)
    private Instant expiresAt;
}
