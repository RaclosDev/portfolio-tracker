package com.cartera.repository;

import com.cartera.model.WidgetToken;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;

import java.time.Instant;
import java.util.Optional;
import java.util.UUID;

public interface WidgetTokenRepository extends JpaRepository<WidgetToken, UUID> {

    /** La cuenta del permiso, solo si la sesión que lo pidió sigue abierta. */
    @Query("""
            SELECT w.userId FROM WidgetToken w
            WHERE w.tokenHash = :hash
              AND EXISTS (SELECT 1 FROM RefreshToken t
                          WHERE t.familyId = w.familyId AND t.rotatedAt IS NULL AND t.expiresAt > :now)""")
    Optional<UUID> findLiveUser(String hash, Instant now);

    /** Los de sesiones que ya no existen. */
    @Modifying
    @Query("DELETE FROM WidgetToken w WHERE NOT EXISTS (SELECT 1 FROM RefreshToken t WHERE t.familyId = w.familyId)")
    int deleteOrphans();
}
