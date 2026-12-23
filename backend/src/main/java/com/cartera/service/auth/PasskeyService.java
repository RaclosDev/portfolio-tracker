package com.cartera.service.auth;

import com.cartera.exception.ApiException;
import com.cartera.model.Passkey;
import com.cartera.model.PasskeyChallenge;
import com.cartera.model.User;
import com.cartera.repository.PasskeyChallengeRepository;
import com.cartera.repository.PasskeyRepository;
import com.cartera.repository.UserRepository;
import com.cartera.service.auth.SessionService.SessionTokens;
import com.yubico.webauthn.AssertionRequest;
import com.yubico.webauthn.AssertionResult;
import com.yubico.webauthn.FinishAssertionOptions;
import com.yubico.webauthn.FinishRegistrationOptions;
import com.yubico.webauthn.RegistrationResult;
import com.yubico.webauthn.RelyingParty;
import com.yubico.webauthn.StartAssertionOptions;
import com.yubico.webauthn.StartRegistrationOptions;
import com.yubico.webauthn.data.AuthenticatorSelectionCriteria;
import com.yubico.webauthn.data.ByteArray;
import com.yubico.webauthn.data.PublicKeyCredential;
import com.yubico.webauthn.data.PublicKeyCredentialCreationOptions;
import com.yubico.webauthn.data.ResidentKeyRequirement;
import com.yubico.webauthn.data.UserIdentity;
import com.yubico.webauthn.data.UserVerificationRequirement;
import com.yubico.webauthn.exception.AssertionFailedException;
import com.yubico.webauthn.exception.RegistrationFailedException;
import jakarta.persistence.EntityManager;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.io.IOException;
import java.security.SecureRandom;
import java.time.Duration;
import java.time.Instant;
import java.util.Base64;
import java.util.List;
import java.util.Optional;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicLong;

/**
 * Llaves de acceso (WebAuthn): entrar con Face ID, Touch ID, huella o Windows Hello sin escribir la contraseña.
 * <ul>
 *   <li>Se añaden con la sesión iniciada, desde Ajustes → Cuenta.</li>
 *   <li>Son llaves «descubribles»: para entrar no hace falta escribir el correo, el dispositivo ofrece las cuentas
 *       que tiene guardadas.</li>
 *   <li>Siempre se pide verificar a la persona (Face ID, huella o PIN), no solo tener el dispositivo.</li>
 *   <li>Cada reto vive {@link #CHALLENGE_TTL} y se gasta al comprobarlo, salga bien o mal. Se guarda en la base y
 *       no en memoria para que sirva aunque entre medias se despliegue una versión nueva, y para que dos respuestas
 *       al mismo reto se pongan en fila. Los que nadie completa se borran al pedir otro (como mucho una vez por
 *       minuto) y, por si nadie pide ninguno, cada noche.</li>
 * </ul>
 */
@Service
@RequiredArgsConstructor
@Slf4j
public class PasskeyService {

    static final Duration CHALLENGE_TTL = Duration.ofMinutes(5);
    static final int MAX_PASSKEYS = 10;
    static final int MAX_NAME_LENGTH = 60;
    /**
     * Cada cuánto, como mucho, se borran los retos caducados al crear uno nuevo. Pedir un reto para entrar es anónimo
     * (la pantalla de acceso lo pide sola cada cuatro minutos) y escribe una fila: borrándolos solo de noche, quien
     * los pidiera en bucle llenaba la tabla durante un día entero. Así nunca hay más filas que las que deja pedir el
     * límite de peticiones en {@link #CHALLENGE_TTL} más este minuto (unas 3.600 con el techo global de 600/min).
     */
    static final Duration PURGE_EVERY = Duration.ofMinutes(1);

    private static final int RANDOM_ID_BYTES = 32;
    private static final SecureRandom RANDOM = new SecureRandom();

    private final RelyingParty relyingParty;
    private final PasskeyRepository passkeys;
    private final PasskeyChallengeRepository challenges;
    private final UserRepository users;
    private final SessionService sessions;
    private final AccountNotices notices;
    private final EntityManager entityManager;
    /** Cuándo toca la próxima limpieza de retos caducados (milisegundos de época). */
    final AtomicLong nextPurge = new AtomicLong();

    /** Opciones para que el navegador cree una llave de la cuenta. */
    @Transactional
    public Ceremony startRegistration(UUID userId) {
        User user = requireUser(userId);
        requireLiveSession(user);
        ensureRoomForAnother(user);
        ByteArray userHandle = passkeys.findFirstByUserId(user.getId())
                .map(passkey -> new ByteArray(passkey.getUserHandle()))
                .orElseGet(() -> new ByteArray(randomBytes()));
        PublicKeyCredentialCreationOptions options = relyingParty.startRegistration(StartRegistrationOptions.builder()
                .user(UserIdentity.builder().name(user.getEmail()).displayName(user.getEmail()).id(userHandle).build())
                .authenticatorSelection(AuthenticatorSelectionCriteria.builder()
                        .residentKey(ResidentKeyRequirement.REQUIRED)
                        .userVerification(UserVerificationRequirement.REQUIRED)
                        .build())
                .timeout(CHALLENGE_TTL.toMillis())
                .build());
        try {
            return newCeremony(user.getId(), options.toJson(), options.toCredentialsCreateJson());
        } catch (IOException e) {
            throw new IllegalStateException("No se han podido serializar las opciones de registro", e);
        }
    }

    /**
     * Comprueba la llave creada por el navegador y la guarda. El reto se gasta aunque falle.
     *
     * @throws ApiException 400 si el reto no vale o la respuesta no es correcta
     */
    @Transactional(noRollbackFor = ApiException.class)
    public PasskeyView finishRegistration(UUID userId, String requestId, String credentialJson, String name) {
        User user = requireUser(userId);
        PasskeyChallenge challenge = consume(requestId)
                .filter(found -> user.getId().equals(found.getUserId()))
                .orElseThrow(() -> ApiException.badRequest("Ha pasado demasiado tiempo. Vuelve a intentarlo."));
        requireLiveSession(user);
        ensureRoomForAnother(user);
        try {
            PublicKeyCredentialCreationOptions request = PublicKeyCredentialCreationOptions.fromJson(challenge.getRequestJson());
            RegistrationResult result = relyingParty.finishRegistration(FinishRegistrationOptions.builder()
                    .request(request)
                    .response(PublicKeyCredential.parseRegistrationResponseJson(credentialJson))
                    .build());
            Passkey saved = passkeys.save(Passkey.builder()
                    .userId(user.getId())
                    .credentialId(result.getKeyId().getId().getBytes())
                    .userHandle(request.getUser().getId().getBytes())
                    .publicKeyCose(result.getPublicKeyCose().getBytes())
                    .signatureCount(result.getSignatureCount())
                    .name(cleanName(name))
                    .createdAt(Instant.now())
                    .build());
            log.info("Llave de acceso añadida (usuario {}).", user.getId());
            notices.passkeyAdded(user, saved.getName());
            return PasskeyView.of(saved);
        } catch (RegistrationFailedException | IOException | IllegalArgumentException e) {
            log.info("Registro de llave de acceso rechazado (usuario {}): {}", user.getId(), e.getMessage());
            throw ApiException.badRequest("No se ha podido guardar la llave de acceso.");
        }
    }

    /** Opciones para que el navegador ofrezca las llaves guardadas en el dispositivo. */
    @Transactional
    public Ceremony startLogin() {
        AssertionRequest request = loginRequest();
        try {
            return newCeremony(null, request.toJson(), request.toCredentialsGetJson());
        } catch (IOException e) {
            throw new IllegalStateException("No se han podido serializar las opciones de acceso", e);
        }
    }

    private AssertionRequest loginRequest() {
        return relyingParty.startAssertion(StartAssertionOptions.builder()
                .userVerification(UserVerificationRequirement.REQUIRED)
                .timeout(CHALLENGE_TTL.toMillis())
                .build());
    }

    /**
     * Prepara al arrancar el código de entrar con huella, que la primera vez tardaba más de dos segundos. Lo que genera
     * se tira: no se guarda ningún reto, así que no hay nada con lo que entrar.
     */
    public void warmUp() throws IOException {
        AssertionRequest request = loginRequest();
        request.toJson();
        request.toCredentialsGetJson();
    }

    /**
     * Comprueba la firma de la llave y abre una sesión de su cuenta. Vacío si no vale: reto caducado o ya usado,
     * llave desconocida (p. ej. borrada) o firma incorrecta.
     */
    @Transactional
    public Optional<SessionTokens> finishLogin(String requestId, String credentialJson) {
        Optional<PasskeyChallenge> challenge = consume(requestId).filter(found -> found.getUserId() == null);
        if (challenge.isEmpty()) return Optional.empty();
        try {
            AssertionResult result = relyingParty.finishAssertion(FinishAssertionOptions.builder()
                    .request(AssertionRequest.fromJson(challenge.get().getRequestJson()))
                    .response(PublicKeyCredential.parseAssertionResponseJson(credentialJson))
                    .build());
            if (!result.isSuccess()) return Optional.empty();
            Optional<Passkey> passkey = passkeys.findByCredentialId(result.getCredential().getCredentialId().getBytes());
            passkey.ifPresent(used -> {
                used.setSignatureCount(result.getSignatureCount());
                used.setLastUsedAt(Instant.now());
            });
            return passkey
                    .flatMap(used -> users.findById(used.getUserId()))
                    .map(user -> {
                        log.info("Inicio de sesión con llave de acceso (usuario {}).", user.getId());
                        return sessions.start(user);
                    });
        } catch (AssertionFailedException | IOException | IllegalArgumentException e) {
            log.info("Inicio de sesión con llave de acceso rechazado: {}", e.getMessage());
            return Optional.empty();
        }
    }

    /** Llaves de la cuenta, de la más antigua a la más reciente. */
    @Transactional(readOnly = true)
    public List<PasskeyView> list(UUID userId) {
        return passkeys.findByUserIdOrderByCreatedAtAsc(userId).stream().map(PasskeyView::of).toList();
    }

    /** Borra una llave de la cuenta. False si no existe o es de otra cuenta. */
    @Transactional
    public boolean delete(UUID userId, Long passkeyId) {
        return passkeys.findByIdAndUserId(passkeyId, userId)
                .map(passkey -> {
                    passkeys.delete(passkey);
                    log.info("Llave de acceso borrada (usuario {}).", userId);
                    return true;
                })
                .orElse(false);
    }

    /**
     * Quita todas las llaves de la cuenta y los registros de llave que tuviera a medias (cambio de contraseña con el
     * enlace de recuperación). Devuelve cuántas llaves había.
     */
    @Transactional
    public int removeAllOf(UUID userId) {
        List<Passkey> all = passkeys.findByUserIdOrderByCreatedAtAsc(userId);
        passkeys.deleteAll(all);
        // Un reto de registro pedido antes del cambio serviría, durante sus cinco minutos, para añadir otra llave.
        entityManager.createQuery("DELETE FROM PasskeyChallenge c WHERE c.userId = :userId")
                .setParameter("userId", userId).executeUpdate();
        return all.size();
    }

    /** Borra cada noche los retos que nadie llegó a completar. */
    @Scheduled(cron = "0 20 4 * * *")
    @Transactional
    public void purgeExpiredChallenges() {
        int deleted = challenges.deleteExpired(Instant.now());
        if (deleted > 0) log.info("Borrados {} retos de llaves de acceso caducados.", deleted);
    }

    private Ceremony newCeremony(UUID userId, String requestJson, String browserOptionsJson) {
        purgeIfDue(Instant.now());
        String id = Base64.getUrlEncoder().withoutPadding().encodeToString(randomBytes());
        challenges.save(PasskeyChallenge.builder()
                .id(id)
                .userId(userId)
                .requestJson(requestJson)
                .expiresAt(Instant.now().plus(CHALLENGE_TTL))
                .build());
        return new Ceremony(id, browserOptionsJson);
    }

    /** Borra los retos caducados si ha pasado {@link #PURGE_EVERY} desde la última vez; solo lo hace un hilo. */
    private void purgeIfDue(Instant now) {
        long due = nextPurge.get();
        if (now.toEpochMilli() < due || !nextPurge.compareAndSet(due, now.plus(PURGE_EVERY).toEpochMilli())) return;
        challenges.deleteExpired(now);
    }

    /** Gasta el reto y lo devuelve si aún no había caducado. */
    private Optional<PasskeyChallenge> consume(String requestId) {
        if (requestId == null || requestId.isBlank()) return Optional.empty();
        Optional<PasskeyChallenge> found = challenges.findByIdForUpdate(requestId);
        found.ifPresent(challenges::delete);
        return found.filter(challenge -> Instant.now().isBefore(challenge.getExpiresAt()));
    }

    private void ensureRoomForAnother(User user) {
        if (passkeys.countByUserId(user.getId()) >= MAX_PASSKEYS) {
            throw ApiException.badRequest("Ya tienes " + MAX_PASSKEYS + " llaves de acceso. Borra alguna para añadir otra.");
        }
    }

    private void requireLiveSession(User user) {
        if (!sessions.hasLiveSession(user.getId())) {
            throw ApiException.forbidden("Tu sesión se ha cerrado. Vuelve a entrar para añadir una llave.");
        }
    }

    private User requireUser(UUID userId) {
        return Optional.ofNullable(userId).flatMap(users::findById)
                .orElseThrow(() -> ApiException.notFound("Usuario no encontrado"));
    }

    static String cleanName(String name) {
        String trimmed = name == null ? "" : name.strip().replaceAll("\\p{Cntrl}", "");
        if (trimmed.isEmpty()) return "Llave de acceso";
        return trimmed.length() > MAX_NAME_LENGTH ? trimmed.substring(0, MAX_NAME_LENGTH) : trimmed;
    }

    private static byte[] randomBytes() {
        byte[] bytes = new byte[RANDOM_ID_BYTES];
        RANDOM.nextBytes(bytes);
        return bytes;
    }

    /**
     * Ceremonia WebAuthn en curso.
     *
     * @param requestId          identificador del reto, para la respuesta del navegador
     * @param browserOptionsJson opciones para {@code navigator.credentials}, con su clave {@code publicKey}
     */
    public record Ceremony(String requestId, String browserOptionsJson) {
    }

    /** Llave tal como la ve su dueño en Ajustes. */
    public record PasskeyView(Long id, String name, Instant createdAt, Instant lastUsedAt) {
        static PasskeyView of(Passkey passkey) {
            return new PasskeyView(passkey.getId(), passkey.getName(), passkey.getCreatedAt(), passkey.getLastUsedAt());
        }
    }
}
