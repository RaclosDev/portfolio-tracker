package com.cartera.service.auth;

import com.cartera.config.JwtUtil;
import com.cartera.model.RefreshToken;
import com.cartera.model.User;
import com.cartera.repository.RefreshTokenRepository;
import com.cartera.repository.UserRepository;
import jakarta.persistence.EntityManager;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.nio.charset.StandardCharsets;
import java.security.MessageDigest;
import java.security.NoSuchAlgorithmException;
import java.security.SecureRandom;
import java.time.Duration;
import java.time.Instant;
import java.util.Base64;
import java.util.HexFormat;
import java.util.Optional;
import java.util.UUID;

/**
 * Sesiones con refresh token opaco y rotatorio.
 * <ul>
 *   <li>Cada inicio de sesión abre una familia. Cada refresco gasta el token y entrega otro de la misma familia,
 *       con el plazo ({@code app.jwt.refresh-days}) contado de nuevo: la sesión dura mientras se use.</li>
 *   <li>Un token gastado hace menos de {@link #REUSE_GRACE} es un reintento tras perder la respuesta (o la otra
 *       pestaña, que refrescó a la vez): se entrega otro sin revocar nada. Durante ese margen la familia tiene
 *       dos tokens vigentes y el navegador se queda con uno.</li>
 *   <li>Esa bifurcación no dura: al refrescar con un token vigente, los demás vigentes de la familia que ya han
 *       cumplido el margen se dan por gastados. Si quien los tiene es otra persona (copió el token y lo usó dentro
 *       del margen), su siguiente refresco es una reutilización.</li>
 *   <li>Pasado el margen, un token gastado sigue valiendo mientras ninguno de los que lo sustituyeron se haya usado:
 *       la respuesta se perdió (dos veces seguidas en una red mala, o al cerrar la app) y el navegador solo tiene el
 *       de antes. Al volver a usarlo, los que se perdieron se dan por gastados: nunca quedan dos cadenas vivas.</li>
 *   <li>En cuanto uno de los nuevos se usa, volver a ver el anterior significa que alguien tiene una copia: se borra
 *       la familia entera. Lo mismo con un token retirado sin haberse usado (el que se perdió, o el de la cadena
 *       paralela).</li>
 *   <li>Cada operación bloquea antes la fila del usuario: un refresco a medias no puede dejar un token nuevo después
 *       de que un cambio de contraseña haya cerrado todas las sesiones.</li>
 *   <li>En la base solo está el SHA-256 del token; con 256 bits aleatorios no hace falta un hash lento.</li>
 * </ul>
 */
@Service
@RequiredArgsConstructor
@Slf4j
public class SessionService {

    static final Duration REUSE_GRACE = Duration.ofSeconds(30);
    /** Cuánto se guardan los tokens rotados para detectar que se reutilizan. */
    static final Duration REUSE_DETECTION_WINDOW = Duration.ofDays(30);
    private static final int TOKEN_BYTES = 32;
    private static final SecureRandom RANDOM = new SecureRandom();

    private final RefreshTokenRepository tokens;
    private final UserRepository users;
    private final JwtUtil jwtUtil;
    private final EntityManager entityManager;

    @Value("${app.jwt.refresh-days:180}")
    private long refreshDays;

    /** Abre una sesión nueva. */
    @Transactional
    public SessionTokens start(User user) {
        return issue(user, UUID.randomUUID(), null, Instant.now());
    }

    /** Gasta el refresh token y entrega el siguiente; vacío si no vale (desconocido, caducado o reutilizado). */
    @Transactional
    public Optional<SessionTokens> refresh(String refreshToken) {
        if (refreshToken == null || refreshToken.isBlank()) return Optional.empty();
        String hash = hash(refreshToken);
        if (!lockOwner(hash)) return Optional.empty();
        // Se lee con el bloqueo ya cogido: si otra petición acaba de cerrar las sesiones, aquí ya no está.
        Optional<RefreshToken> found = tokens.findByTokenHashForUpdate(hash);
        if (found.isEmpty()) return Optional.empty();
        RefreshToken token = found.get();
        Instant now = Instant.now();
        if (!now.isBefore(token.getExpiresAt())) return Optional.empty();
        Optional<User> user = users.findById(token.getUserId());
        if (user.isEmpty()) return Optional.empty();
        if (token.getRotatedAt() != null) {
            if (now.isBefore(token.getRotatedAt().plus(REUSE_GRACE))) {
                log.info("Reintento de refresco dentro del margen (familia {}).", token.getFamilyId());
                return Optional.of(issue(user.get(), token, now));
            }
            if (tokens.replacementsNeverUsed(token.getId())) {
                log.info("Refresco repetido: el token que lo sustituyó no se ha usado (familia {}).", token.getFamilyId());
                retireSiblings(token, now);
                return Optional.of(issue(user.get(), token, now));
            }
            log.warn("Reutilización de un refresh token ya rotado (usuario {}): se cierra la sesión.", token.getUserId());
            tokens.deleteFamily(token.getFamilyId());
            return Optional.empty();
        }
        token.setRotatedAt(now);
        retireSiblings(token, now);
        return Optional.of(issue(user.get(), token, now));
    }

    /**
     * Bloquea la fila del dueño del token hasta el final de la transacción. Va siempre antes que la del token, en el
     * mismo orden que {@link #endAll}: al revés, un refresco y un cambio de contraseña podrían esperarse uno a otro.
     */
    private boolean lockOwner(String hash) {
        Optional<UUID> owner = tokens.findUserIdByTokenHash(hash);
        owner.ifPresent(this::lockUser);
        return owner.isPresent();
    }

    /** {@code NO KEY}: no frena las altas de otras tablas que apuntan al usuario (operaciones, listas…). */
    private void lockUser(UUID userId) {
        entityManager.createNativeQuery("select 1 from {h-schema}users where id = :id for no key update")
                .setParameter("id", userId).getResultList();
    }

    /**
     * Cierra la bifurcación que deja un reintento dentro del margen: da por gastados los demás tokens vigentes de
     * la familia. Solo los que ya han cumplido {@link #REUSE_GRACE}: uno más reciente puede ser el de una respuesta
     * que aún va de camino al navegador (dos pestañas a la vez, una red móvil que repite la petición), y el navegador
     * puede acabar quedándose con ese. Pasado el margen, el navegador solo conserva uno: el otro, o no lo tiene nadie
     * o lo tiene quien copió el token, y entonces su próximo refresco borra la familia.
     */
    private void retireSiblings(RefreshToken used, Instant now) {
        int retired = entityManager.createQuery("""
                        UPDATE RefreshToken t SET t.rotatedAt = :now
                        WHERE t.familyId = :family AND t.rotatedAt IS NULL AND t.id <> :used AND t.createdAt < :settled""")
                .setParameter("now", now)
                .setParameter("family", used.getFamilyId())
                .setParameter("used", used.getId())
                .setParameter("settled", now.minus(REUSE_GRACE))
                .executeUpdate();
        if (retired > 0) log.info("Familia {}: {} token(s) paralelos dados por gastados.", used.getFamilyId(), retired);
    }

    /** Logout: borra la familia del token. Un token desconocido no hace nada. */
    @Transactional
    public void end(String refreshToken) {
        if (refreshToken == null || refreshToken.isBlank()) return;
        String hash = hash(refreshToken);
        if (!lockOwner(hash)) return;
        tokens.findByTokenHashForUpdate(hash).ifPresent(t -> tokens.deleteFamily(t.getFamilyId()));
    }

    /**
     * Cierra todas las sesiones del usuario (en todos sus dispositivos). Los access tokens ya emitidos caducan solos.
     * El bloqueo espera a un refresco que esté a medias, para borrar también el token que acaba de crear; sin él, el
     * borrado no lo veía y esa sesión sobrevivía al cambio de contraseña.
     */
    @Transactional
    public void endAll(UUID userId) {
        lockUser(userId);
        tokens.deleteAllOf(userId);
    }

    /**
     * Tiene alguna sesión abierta. Un access token sigue valiendo unos minutos tras cerrar todas las sesiones: lo que
     * cambia cómo se entra en la cuenta (añadir una llave de acceso) lo comprueba aparte.
     */
    @Transactional(readOnly = true)
    public boolean hasLiveSession(UUID userId) {
        return tokens.existsByUserIdAndRotatedAtIsNullAndExpiresAtAfter(userId, Instant.now());
    }

    /** Borra cada noche las sesiones caducadas y los tokens rotados que ya no sirven para detectar reutilización. */
    @Scheduled(cron = "0 15 4 * * *")
    @Transactional
    public void purgeExpired() {
        Instant now = Instant.now();
        int deleted = tokens.deleteStale(now, now.minus(REUSE_DETECTION_WINDOW));
        if (deleted > 0) log.info("Borrados {} refresh tokens caducados o rotados.", deleted);
    }

    /** El siguiente de {@code previous}, en su misma familia. */
    private SessionTokens issue(User user, RefreshToken previous, Instant now) {
        return issue(user, previous.getFamilyId(), previous.getId(), now);
    }

    private SessionTokens issue(User user, UUID familyId, Long parentId, Instant now) {
        byte[] raw = new byte[TOKEN_BYTES];
        RANDOM.nextBytes(raw);
        String refreshToken = Base64.getUrlEncoder().withoutPadding().encodeToString(raw);
        Instant expiresAt = now.plus(Duration.ofDays(refreshDays));
        tokens.save(RefreshToken.builder()
                .userId(user.getId())
                .familyId(familyId)
                .parentId(parentId)
                .tokenHash(hash(refreshToken))
                .expiresAt(expiresAt)
                .createdAt(now)
                .build());
        return new SessionTokens(jwtUtil.generateAccessToken(user.getId(), user.getEmail()), refreshToken, expiresAt, user);
    }

    static String hash(String token) {
        try {
            byte[] digest = MessageDigest.getInstance("SHA-256").digest(token.getBytes(StandardCharsets.UTF_8));
            return HexFormat.of().formatHex(digest);
        } catch (NoSuchAlgorithmException e) {
            throw new IllegalStateException(e);
        }
    }

    /** {@code user}: quien entra, para devolverlo con el token y ahorrarle al front pedir {@code /api/users/me}. */
    public record SessionTokens(String accessToken, String refreshToken, Instant refreshExpiresAt, User user) {
    }
}
