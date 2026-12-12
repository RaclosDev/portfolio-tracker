package com.cartera.repository;

import com.cartera.model.Passkey;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Query;

import java.util.List;
import java.util.Optional;
import java.util.UUID;

public interface PasskeyRepository extends JpaRepository<Passkey, Long> {

    List<Passkey> findByUserIdOrderByCreatedAtAsc(UUID userId);

    long countByUserId(UUID userId);

    Optional<Passkey> findByCredentialId(byte[] credentialId);

    Optional<Passkey> findFirstByUserId(UUID userId);

    Optional<Passkey> findFirstByUserHandle(byte[] userHandle);

    Optional<Passkey> findByIdAndUserId(Long id, UUID userId);

    @Query("SELECT p.credentialId FROM Passkey p WHERE p.userId = :userId")
    List<byte[]> findCredentialIdsByUserId(UUID userId);
}
