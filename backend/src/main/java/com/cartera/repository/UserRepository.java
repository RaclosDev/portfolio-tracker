package com.cartera.repository;

import com.cartera.model.User;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import org.springframework.transaction.annotation.Transactional;

import java.time.Instant;

import java.util.Optional;
import java.util.UUID;

public interface UserRepository extends JpaRepository<User, UUID> {

    Optional<User> findByEmail(String email);

    Optional<User> findByGoogleSubject(String googleSubject);

    /** Anota la versión de la app de Android con la que entra la cuenta (sin cargarla ni tocar nada más). */
    @Transactional
    @Modifying
    @Query("update User u set u.androidAppVersion = :version, u.androidAppSeenAt = :at where u.id = :id")
    int markAndroidApp(UUID id, int version, Instant at);
}
