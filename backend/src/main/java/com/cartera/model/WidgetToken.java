package com.cartera.model;

import jakarta.persistence.Column;
import jakarta.persistence.Entity;
import jakarta.persistence.Id;
import jakarta.persistence.Table;
import lombok.AllArgsConstructor;
import lombok.Getter;
import lombok.NoArgsConstructor;

import java.time.Instant;
import java.util.UUID;

/** Permiso de solo lectura del widget de Android, atado a la sesión que lo pidió. En la base solo está su SHA-256. */
@Entity
@Table(name = "widget_tokens")
@Getter
@NoArgsConstructor
@AllArgsConstructor
public class WidgetToken {

    /** La familia de refresh tokens de la sesión. */
    @Id
    private UUID familyId;

    @Column(nullable = false, updatable = false)
    private UUID userId;

    @Column(nullable = false, unique = true, length = 64)
    private String tokenHash;

    @Column(nullable = false)
    private Instant createdAt;
}
