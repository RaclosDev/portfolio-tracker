package com.cartera.service.auth;

import com.cartera.exception.ApiException;
import com.cartera.model.PasswordResetToken;
import com.cartera.model.User;
import com.cartera.repository.PasswordResetTokenRepository;
import com.cartera.repository.UserRepository;
import com.cartera.service.alerts.WebPushService;
import com.cartera.service.mail.EmailSender;
import com.github.benmanes.caffeine.cache.Cache;
import com.github.benmanes.caffeine.cache.Caffeine;
import jakarta.annotation.PreDestroy;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.scheduling.annotation.Scheduled;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.stereotype.Service;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;
import org.springframework.web.util.HtmlUtils;

import java.security.SecureRandom;
import java.time.Duration;
import java.time.Instant;
import java.util.Base64;
import java.util.concurrent.ArrayBlockingQueue;
import java.util.concurrent.Executor;
import java.util.concurrent.RejectedExecutionException;
import java.util.concurrent.ThreadPoolExecutor;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.atomic.AtomicInteger;

/**
 * Recuperar la contraseña por correo.
 * <ul>
 *   <li>Pedirlo responde siempre lo mismo y tarda lo mismo exista o no la cuenta: la consulta, el token y el envío
 *       van a otro hilo, y quien llama solo comprueba el tope por correo.</li>
 *   <li>El token tiene 256 bits aleatorios, es de un solo uso, caduca a los {@value #TOKEN_MINUTES} minutos y en
 *       la base solo está su SHA-256. Pedir otro invalida los anteriores.</li>
 *   <li>Una cuenta sin contraseña (entra con Google) no recibe enlace sino un aviso de que entre con Google: darle
 *       contraseña por correo abriría una segunda vía de entrada que su dueño no ha pedido.</li>
 *   <li>Usar el enlace cambia la contraseña, invalida los demás enlaces y cierra todas las sesiones abiertas.</li>
 *   <li>Además quita las llaves de acceso y el vínculo con Google. El registro no comprueba el correo: otra persona
 *       pudo abrir la cuenta con el correo de alguien y añadirle su llave o su Google. Quien recibe el enlace es el
 *       dueño del correo, y tras usarlo la única forma de entrar es la contraseña que acaba de poner. Las llaves y
 *       Google se vuelven a añadir desde Ajustes.</li>
 * </ul>
 */
@Service
@Slf4j
public class PasswordResetService {

    static final int TOKEN_MINUTES = 30;
    static final Duration TOKEN_LIFETIME = Duration.ofMinutes(TOKEN_MINUTES);
    /** Correos de recuperación por dirección y hora: frena que se use la función para llenar el buzón de alguien. */
    static final int MAX_REQUESTS_PER_EMAIL_PER_HOUR = 3;
    static final String INVALID_LINK = "El enlace no es válido o ha caducado. Pide otro.";
    private static final String RESET_PATH = "/reset-password?token=";
    /** Lo que pasa al usar el enlace, dicho en el propio correo para que quitar las llaves no pille por sorpresa. */
    private static final String CONSEQUENCES = "Al cambiarla se cierran todas las sesiones abiertas y se quitan las "
            + "llaves de acceso y el vínculo con Google de la cuenta; podrás volver a añadirlos en Ajustes.";
    private static final int TOKEN_BYTES = 32;
    private static final SecureRandom RANDOM = new SecureRandom();

    private final UserRepository users;
    private final PasswordResetTokenRepository tokens;
    private final SessionService sessions;
    private final PasswordAuthService passwordAuth;
    private final PasskeyService passkeys;
    private final AccountNotices notices;
    private final WebPushService push;
    private final PasswordEncoder passwordEncoder;
    private final EmailSender mail;
    private final TransactionTemplate transactions;
    private final Executor executor;
    private final String publicUrl;
    private final Cache<String, AtomicInteger> requestsPerEmail = Caffeine.newBuilder()
            .expireAfterWrite(Duration.ofHours(1)).maximumSize(10_000).build();

    @Autowired
    public PasswordResetService(UserRepository users, PasswordResetTokenRepository tokens, SessionService sessions,
                                PasswordAuthService passwordAuth, PasskeyService passkeys, AccountNotices notices, WebPushService push,
                                PasswordEncoder passwordEncoder, EmailSender mail,
                                PlatformTransactionManager transactionManager,
                                @Value("${app.public-url:http://localhost:5173}") String publicUrl) {
        this(users, tokens, sessions, passwordAuth, passkeys, notices, push, passwordEncoder, mail, transactionManager,
                publicUrl, newExecutor());
    }

    PasswordResetService(UserRepository users, PasswordResetTokenRepository tokens, SessionService sessions,
                         PasswordAuthService passwordAuth, PasskeyService passkeys, AccountNotices notices, WebPushService push,
                         PasswordEncoder passwordEncoder, EmailSender mail,
                         PlatformTransactionManager transactionManager, String publicUrl, Executor executor) {
        this.users = users;
        this.tokens = tokens;
        this.sessions = sessions;
        this.passwordAuth = passwordAuth;
        this.passkeys = passkeys;
        this.notices = notices;
        this.push = push;
        this.passwordEncoder = passwordEncoder;
        this.mail = mail;
        this.transactions = new TransactionTemplate(transactionManager);
        this.publicUrl = publicUrl.endsWith("/") ? publicUrl.substring(0, publicUrl.length() - 1) : publicUrl;
        this.executor = executor;
    }

    /** Un hilo de plataforma (ver AppThreads), dos como mucho y cola acotada: una avalancha se descarta, no se acumula. */
    private static Executor newExecutor() {
        return new ThreadPoolExecutor(1, 2, 60, TimeUnit.SECONDS, new ArrayBlockingQueue<>(50),
                Thread.ofPlatform().daemon().name("recuperar-contrasena-", 1).factory());
    }

    @PreDestroy
    void shutdown() {
        if (executor instanceof ThreadPoolExecutor pool) pool.shutdown();
    }

    /**
     * Pide el correo de recuperación. No dice nada de si la cuenta existe; pasado el tope por correo tampoco avisa
     * (el tope por IP, que sí responde 429, está en {@code RateLimitingFilter}).
     */
    public void request(String rawEmail) {
        if (rawEmail == null || rawEmail.isBlank()) return;
        String email = PasswordAuthService.normalizeEmail(rawEmail);
        if (requestsPerEmail.get(email, k -> new AtomicInteger()).incrementAndGet() > MAX_REQUESTS_PER_EMAIL_PER_HOUR) {
            log.info("Recuperación de contraseña omitida: demasiadas peticiones para un mismo correo.");
            return;
        }
        try {
            executor.execute(() -> process(email));
        } catch (RejectedExecutionException e) {
            log.warn("Recuperación de contraseña descartada: cola de envío llena.");
        }
    }

    /** Trabajo de fondo de {@link #request}: nunca propaga errores, que se registran sin datos personales. */
    void process(String email) {
        try {
            User user = users.findByEmail(email).orElse(null);
            if (user == null) {
                log.info("Recuperación de contraseña pedida para una cuenta que no existe.");
                return;
            }
            if (user.getPasswordHash() == null) {
                mail.send(googleOnlyEmail(user));
                return;
            }
            String plain = newToken();
            Instant expires = Instant.now().plus(TOKEN_LIFETIME);
            transactions.executeWithoutResult(status -> {
                tokens.deleteAllOf(user.getId());
                tokens.save(PasswordResetToken.builder()
                        .userId(user.getId())
                        .tokenHash(SessionService.hash(plain))
                        .expiresAt(expires)
                        .build());
            });
            mail.send(resetEmail(user, plain));
            log.info("Enlace de recuperación de contraseña creado para {}.", user.getId());
        } catch (RuntimeException e) {
            log.error("No se pudo procesar una recuperación de contraseña: {}", e.getClass().getSimpleName());
        }
    }

    /**
     * Cambia la contraseña con el token del correo (mismas reglas que el registro). Un token desconocido, caducado
     * o ya usado responde 400. Cierra todas las sesiones de la cuenta, borra sus demás enlaces y quita las llaves
     * de acceso y el vínculo con Google: lo que quede para entrar lo controla quien ha recibido el correo.
     */
    public void confirm(String plainToken, String newPassword) {
        PasswordAuthService.validateNew(newPassword);
        if (plainToken == null || plainToken.isBlank()) throw ApiException.badRequest(INVALID_LINK);
        String hash = SessionService.hash(plainToken.trim());
        // Todo en una transacción: si algo falla, el enlace no se gasta.
        Removed removed = transactions.execute(status -> {
            PasswordResetToken found = tokens.findByTokenHash(hash).orElseThrow(() -> ApiException.badRequest(INVALID_LINK));
            // Gasto atómico: si llegan dos peticiones con el mismo enlace, solo una lo consigue.
            if (tokens.consume(hash, Instant.now()) != 1) throw ApiException.badRequest(INVALID_LINK);
            User owner = users.findById(found.getUserId()).orElseThrow(() -> ApiException.badRequest(INVALID_LINK));
            if (owner.getPasswordHash() == null) throw ApiException.badRequest(INVALID_LINK);
            owner.setPasswordHash(passwordEncoder.encode(newPassword));
            boolean googleUnlinked = owner.getGoogleSubject() != null;
            owner.setGoogleSubject(null);
            users.save(owner);
            sessions.endAll(owner.getId());
            push.unsubscribeAllNative(owner.getId(), null);
            int passkeysRemoved = passkeys.removeAllOf(owner.getId());
            tokens.deleteAllOf(owner.getId());
            return new Removed(owner, passkeysRemoved, googleUnlinked);
        });
        User user = removed.owner();
        passwordAuth.forgetFailures(user.getEmail());
        notices.passwordReset(user, removed.passkeys(), removed.google());
        log.info("Contraseña de {} cambiada con un enlace de recuperación; sesiones cerradas, {} llaves quitadas, Google {}.",
                user.getId(), removed.passkeys(), removed.google() ? "desvinculado" : "sin vincular");
    }

    /** Lo que un cambio de contraseña con enlace ha quitado de la cuenta. */
    private record Removed(User owner, int passkeys, boolean google) {
    }

    /** Borra cada noche los enlaces caducados. */
    @Scheduled(cron = "0 20 4 * * *")
    public void purgeExpired() {
        Integer deleted = transactions.execute(status -> tokens.deleteExpired(Instant.now()));
        if (deleted != null && deleted > 0) log.info("Borrados {} enlaces de recuperación caducados.", deleted);
    }

    private static String newToken() {
        byte[] raw = new byte[TOKEN_BYTES];
        RANDOM.nextBytes(raw);
        return Base64.getUrlEncoder().withoutPadding().encodeToString(raw);
    }

    private EmailSender.Email resetEmail(User user, String plainToken) {
        String link = publicUrl + RESET_PATH + plainToken;
        String text = "Hola:\n\n"
                + "Has pedido cambiar la contraseña de tu cuenta de Portfolio Tracker. Abre este enlace para elegir una "
                + "nueva (caduca en " + TOKEN_MINUTES + " minutos y solo sirve una vez):\n\n"
                + link + "\n\n"
                + CONSEQUENCES + "\n\n"
                + "Si no lo has pedido tú, ignora este correo: tu contraseña no cambia.";
        String html = "<p>Hola:</p>"
                + "<p>Has pedido cambiar la contraseña de tu cuenta de Portfolio Tracker. Pulsa el botón para elegir una "
                + "nueva (el enlace caduca en " + TOKEN_MINUTES + " minutos y solo sirve una vez).</p>"
                + "<p><a href=\"" + HtmlUtils.htmlEscape(link) + "\" style=\"display:inline-block;padding:10px 18px;"
                + "background:#1a1a1a;color:#ffffff;text-decoration:none;border-radius:6px\">Elegir nueva contraseña</a></p>"
                + "<p>" + CONSEQUENCES + "</p>"
                + "<p>Si no lo has pedido tú, ignora este correo: tu contraseña no cambia.</p>";
        return new EmailSender.Email(user.getEmail(), "Recupera tu contraseña de Portfolio Tracker", text, html);
    }

    private EmailSender.Email googleOnlyEmail(User user) {
        String link = publicUrl + "/login";
        String text = "Hola:\n\n"
                + "Alguien ha pedido recuperar la contraseña de tu cuenta de Portfolio Tracker, pero tu cuenta no tiene "
                + "contraseña: entra con Google. Puedes hacerlo aquí:\n\n"
                + link + "\n\n"
                + "Si no lo has pedido tú, ignora este correo.";
        String html = "<p>Hola:</p>"
                + "<p>Alguien ha pedido recuperar la contraseña de tu cuenta de Portfolio Tracker, pero tu cuenta no tiene "
                + "contraseña: entra con Google.</p>"
                + "<p><a href=\"" + HtmlUtils.htmlEscape(link) + "\">Ir a iniciar sesión</a></p>"
                + "<p>Si no lo has pedido tú, ignora este correo.</p>";
        return new EmailSender.Email(user.getEmail(), "Tu cuenta de Portfolio Tracker entra con Google", text, html);
    }
}
