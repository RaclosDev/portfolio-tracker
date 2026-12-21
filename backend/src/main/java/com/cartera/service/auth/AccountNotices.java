package com.cartera.service.auth;

import com.cartera.model.User;
import com.cartera.service.mail.EmailSender;
import com.github.benmanes.caffeine.cache.Cache;
import com.github.benmanes.caffeine.cache.Caffeine;
import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Service;
import org.springframework.transaction.support.TransactionSynchronization;
import org.springframework.transaction.support.TransactionSynchronizationManager;
import org.springframework.web.util.HtmlUtils;

import java.time.Duration;
import java.util.UUID;
import java.util.concurrent.atomic.AtomicInteger;

/**
 * Avisos por correo cuando cambia la forma de entrar en una cuenta: una llave de acceso nueva, una cuenta de Google
 * vinculada o un cambio de contraseña con el enlace de recuperación.
 * <p>
 * El registro no comprueba que el correo sea de quien se registra. Estos avisos son lo que le llega al dueño de
 * verdad del correo si otra persona abre una cuenta con él y le añade su propia forma de entrar: dicen qué ha pasado
 * y cómo deshacerlo (recuperar la contraseña quita las llaves, el vínculo de Google y las sesiones).
 * <p>
 * Salen cuando la transacción en curso se ha confirmado (no se avisa de algo que al final no se guardó) y nunca hacen
 * fallar la operación: si el correo no sale, queda en el registro sin datos personales.
 */
@Service
@Slf4j
public class AccountNotices {

    /** Avisos por cuenta y hora: quien tenga una sesión no puede usar los avisos para llenar el buzón del dueño. */
    static final int MAX_PER_ACCOUNT_PER_HOUR = 6;

    private final EmailSender mail;
    private final String publicUrl;
    private final Cache<UUID, AtomicInteger> sentPerAccount = Caffeine.newBuilder()
            .expireAfterWrite(Duration.ofHours(1)).maximumSize(10_000).build();

    public AccountNotices(EmailSender mail, @Value("${app.public-url:http://localhost:5173}") String publicUrl) {
        this.mail = mail;
        this.publicUrl = publicUrl.endsWith("/") ? publicUrl.substring(0, publicUrl.length() - 1) : publicUrl;
    }

    /** Se ha añadido una llave de acceso a la cuenta. */
    public void passkeyAdded(User user, String passkeyName) {
        send(user, "Se ha añadido una llave de acceso a tu cuenta de Portfolio Tracker",
                "Se ha añadido la llave de acceso «" + passkeyName + "» a tu cuenta de Portfolio Tracker. Con ella se "
                        + "puede entrar sin escribir la contraseña.");
    }

    /** Se ha vinculado una cuenta de Google a la cuenta. */
    public void googleLinked(User user) {
        send(user, "Se ha vinculado una cuenta de Google a tu cuenta de Portfolio Tracker",
                "Se ha vinculado una cuenta de Google a tu cuenta de Portfolio Tracker. Con ella se puede entrar sin "
                        + "escribir la contraseña.");
    }

    /**
     * La contraseña se ha cambiado con el enlace de recuperación.
     *
     * @param passkeysRemoved llaves de acceso que se han quitado
     * @param googleUnlinked  si se ha quitado el vínculo con Google
     */
    public void passwordReset(User user, int passkeysRemoved, boolean googleUnlinked) {
        StringBuilder what = new StringBuilder("La contraseña de tu cuenta de Portfolio Tracker se ha cambiado con el "
                + "enlace de recuperación y se han cerrado todas las sesiones abiertas.");
        if (passkeysRemoved > 0 || googleUnlinked) {
            what.append(" Por seguridad también se ha quitado lo que permitía entrar sin la contraseña: ");
            if (passkeysRemoved > 0) what.append(passkeysRemoved == 1 ? "1 llave de acceso" : passkeysRemoved + " llaves de acceso");
            if (passkeysRemoved > 0 && googleUnlinked) what.append(" y ");
            if (googleUnlinked) what.append("el vínculo con Google");
            what.append(". Puedes volver a ponerlo en Ajustes → Cuenta.");
        }
        String link = publicUrl + "/login";
        String ifNotYou = "Si no has sido tú, alguien tiene acceso a tu correo: cambia la contraseña del correo y vuelve a "
                + "recuperar la de Portfolio Tracker.";
        deliver(user, new EmailSender.Email(user.getEmail(), "Has cambiado la contraseña de Portfolio Tracker",
                "Hola:\n\n" + what + "\n\n" + link + "\n\n" + ifNotYou,
                "<p>Hola:</p><p>" + HtmlUtils.htmlEscape(what.toString()) + "</p>"
                        + "<p><a href=\"" + HtmlUtils.htmlEscape(link) + "\">Ir a iniciar sesión</a></p>"
                        + "<p>" + HtmlUtils.htmlEscape(ifNotYou) + "</p>"));
    }

    private void send(User user, String subject, String what) {
        String link = publicUrl + "/recuperar";
        String ifYou = "Si has sido tú, no tienes que hacer nada.";
        String ifNotYou = "Si no has sido tú, recupera la contraseña desde este enlace: al cambiarla se cierran todas las "
                + "sesiones y se quitan las llaves de acceso y el vínculo con Google.";
        deliver(user, new EmailSender.Email(user.getEmail(), subject,
                "Hola:\n\n" + what + "\n\n" + ifYou + " " + ifNotYou + "\n\n" + link,
                "<p>Hola:</p><p>" + HtmlUtils.htmlEscape(what) + "</p><p>" + HtmlUtils.htmlEscape(ifYou) + " "
                        + HtmlUtils.htmlEscape(ifNotYou) + "</p>"
                        + "<p><a href=\"" + HtmlUtils.htmlEscape(link) + "\">Recuperar la contraseña</a></p>"));
    }

    private void deliver(User user, EmailSender.Email email) {
        UUID userId = user.getId();
        Runnable work = () -> {
            try {
                if (sentPerAccount.get(userId, k -> new AtomicInteger()).incrementAndGet() > MAX_PER_ACCOUNT_PER_HOUR) {
                    log.info("Aviso de seguridad omitido: demasiados en una hora (usuario {}).", userId);
                    return;
                }
                mail.send(email);
            } catch (RuntimeException e) {
                log.warn("No se pudo mandar un aviso de seguridad (usuario {}): {}", userId, e.getClass().getSimpleName());
            }
        };
        if (TransactionSynchronizationManager.isSynchronizationActive()) {
            TransactionSynchronizationManager.registerSynchronization(new TransactionSynchronization() {
                @Override
                public void afterCommit() {
                    work.run();
                }
            });
        } else {
            work.run();
        }
    }
}
