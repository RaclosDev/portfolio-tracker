package com.cartera.model;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.GeneratedValue;
import jakarta.persistence.GenerationType;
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
 * Llave de acceso (WebAuthn) de una cuenta: entrar con Face ID, Touch ID, huella o Windows Hello.
 * Solo se guarda la clave pública; la privada nunca sale del dispositivo.
 */
@Entity
@Table(name = "passkeys")
@Getter
@Setter
@Builder
@NoArgsConstructor
@AllArgsConstructor
public class Passkey {

    @Id
    @GeneratedValue(strategy = GenerationType.IDENTITY)
    private Long id;

    @Column(nullable = false)
    private UUID userId;

    @Column(nullable = false, unique = true)
    private byte[] credentialId;

    /** Identificador aleatorio de la cuenta para el autenticador; el mismo en todas sus llaves. */
    @Column(nullable = false)
    private byte[] userHandle;

    @Column(nullable = false)
    private byte[] publicKeyCose;

    @Column(nullable = false)
    private long signatureCount;

    @Column(nullable = false, length = 60)
    private String name;

    @Column(nullable = false, updatable = false)
    @Builder.Default
    private Instant createdAt = Instant.now();

    private Instant lastUsedAt;
}
