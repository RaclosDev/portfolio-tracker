package com.cartera.service.auth;

import com.cartera.model.RefreshToken;
import com.cartera.model.WidgetToken;
import com.cartera.repository.RefreshTokenRepository;
import com.cartera.repository.WidgetTokenRepository;
import lombok.RequiredArgsConstructor;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.security.SecureRandom;
import java.time.Instant;
import java.util.Base64;
import java.util.Optional;
import java.util.UUID;

/**
 * Permiso del widget de la app de Android. El widget no tiene la sesión de la web (vive en Chrome): se le da un token
 * aparte que solo sirve para leer el valor de la cartera y que muere con la sesión que lo pidió.
 */
@Service
@RequiredArgsConstructor
public class WidgetTokenService {

    private static final int TOKEN_BYTES = 32;
    private static final SecureRandom RANDOM = new SecureRandom();

    private final WidgetTokenRepository widgets;
    private final RefreshTokenRepository sessions;

    /** Un permiso nuevo para la sesión de este refresh token (sustituye al que tuviera); vacío si no está vigente. */
    @Transactional
    public Optional<String> issue(String refreshToken) {
        if (refreshToken == null || refreshToken.isBlank()) return Optional.empty();
        Instant now = Instant.now();
        Optional<RefreshToken> session = sessions.findByTokenHashForUpdate(SessionService.hash(refreshToken))
                .filter(t -> t.getRotatedAt() == null && now.isBefore(t.getExpiresAt()));
        if (session.isEmpty()) return Optional.empty();
        byte[] raw = new byte[TOKEN_BYTES];
        RANDOM.nextBytes(raw);
        String token = Base64.getUrlEncoder().withoutPadding().encodeToString(raw);
        widgets.save(new WidgetToken(session.get().getFamilyId(), session.get().getUserId(), SessionService.hash(token), now));
        return Optional.of(token);
    }

    @Transactional(readOnly = true)
    public Optional<UUID> user(String token) {
        if (token == null || token.isBlank()) return Optional.empty();
        return widgets.findLiveUser(SessionService.hash(token), Instant.now());
    }

    @Scheduled(cron = "0 20 4 * * *")
    @Transactional
    public void purgeOrphans() {
        widgets.deleteOrphans();
    }
}
