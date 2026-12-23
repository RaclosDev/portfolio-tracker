package com.cartera.service.auth;

import com.cartera.event.UserDeletedEvent;
import com.cartera.exception.ApiException;
import com.cartera.model.User;
import com.cartera.repository.UserRepository;
import com.cartera.service.alerts.WebPushService;
import com.cartera.service.auth.SessionService.SessionTokens;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.http.HttpStatus;
import org.springframework.stereotype.Service;
import org.springframework.transaction.annotation.Transactional;

import java.util.UUID;

/**
 * Lo que el usuario con sesión hace sobre su propia cuenta: cambiar la contraseña, cerrar todas las sesiones,
 * vincular Google y borrar la cuenta. Todas sus tablas cuelgan de {@code users(id)} con {@code ON DELETE CASCADE},
 * así que borrar la fila borra todos sus datos.
 * <p>
 * Lo que cambia cómo se entra en la cuenta (añadir una llave de acceso, vincular Google) o la borra pide antes
 * {@link #confirmIdentity volver a identificarse}: el access token dura 15 minutos y no se puede revocar, y sin esto
 * quien lo robase dejaría una entrada suya para siempre.
 */
@Service
@RequiredArgsConstructor
@Slf4j
public class AccountService {

    private final UserRepository users;
    private final PasswordAuthService passwordAuth;
    private final GoogleAuthService googleAuth;
    private final SessionService sessions;
    private final WebPushService push;
    private final ApplicationEventPublisher events;

    /**
     * Cambia la contraseña, cierra todas las sesiones abiertas (también las de un posible intruso, que podían durar
     * 180 días) y abre una nueva para este dispositivo. Los móviles con la app dejan de recibir avisos, menos este si
     * es uno de ellos ({@code nativeToken}, su token de avisos).
     */
    @Transactional
    public SessionTokens changePassword(UUID userId, String currentPassword, String newPassword, String nativeToken,
                                        String ip) {
        User user = load(userId);
        if (user.getPasswordHash() == null) {
            throw ApiException.badRequest("Tu cuenta entra con Google y no tiene contraseña.");
        }
        confirmIdentity(userId, currentPassword, null, ip); // 403 si no es la actual
        if (currentPassword.equals(newPassword)) {
            throw ApiException.badRequest("La contraseña nueva tiene que ser distinta de la actual.");
        }
        passwordAuth.setPassword(user, newPassword);
        sessions.endAll(userId);
        push.unsubscribeAllNative(userId, nativeToken);
        log.info("Contraseña de {} cambiada; sesiones anteriores cerradas.", userId);
        return sessions.start(user);
    }

    /** Cierra todas las sesiones del usuario, en todos sus dispositivos; los móviles con la app dejan de recibir avisos. */
    @Transactional
    public void closeAllSessions(UUID userId) {
        sessions.endAll(userId);
        push.unsubscribeAllNative(userId, null);
    }

    /**
     * Comprueba otra vez quién es el usuario de la sesión: con la contraseña o, si la cuenta no tiene (solo entra con
     * Google), con su cuenta de Google. Los fallos de contraseña cuentan como los del inicio de sesión.
     * <p>
     * Un dato incorrecto responde 403 y no 401: para la web un 401 en una ruta con sesión significa «la sesión ha
     * caducado» y, por un error al escribir, mandaba a la pantalla de entrada.
     *
     * @throws ApiException 400 si falta la confirmación, 403 si no es correcta, 429 con demasiados fallos
     */
    public User confirmIdentity(UUID userId, String password, String credential, String ip) {
        User user = load(userId);
        boolean withPassword = user.getPasswordHash() != null;
        try {
            if (withPassword) {
                if (password == null || password.isBlank()) throw ApiException.badRequest("Escribe tu contraseña para confirmar.");
                passwordAuth.confirmPassword(user, password, ip);
            } else {
                googleAuth.confirm(user, credential);
            }
        } catch (ApiException e) {
            throw notTheSessionsFault(e, withPassword ? "La contraseña no es correcta." : e.getMessage());
        }
        return user;
    }

    /**
     * Vincula una cuenta de Google a la del usuario, confirmando antes con la contraseña. No sustituye un vínculo que
     * ya exista: la cuenta de Google vinculada es una forma de entrar y de confirmar el borrado.
     * <p>
     * Sin transacción aquí: comprobar la contraseña y preguntar a Google no deben retener una conexión de la base.
     */
    public User linkGoogle(UUID userId, String password, String credential, String ip) {
        User user = load(userId);
        if (user.getPasswordHash() == null && user.getGoogleSubject() == null) {
            throw ApiException.badRequest("Tu cuenta no tiene contraseña con la que confirmar el cambio.");
        }
        // Una cuenta que solo entra con Google ya está vinculada: no hay nada que confirmar ni que cambiar.
        if (user.getPasswordHash() != null) confirmIdentity(userId, password, null, ip);
        try {
            User linked = googleAuth.link(userId, credential);
            log.info("Google vinculado a la cuenta {}.", userId);
            return linked;
        } catch (ApiException e) {
            throw notTheSessionsFault(e, e.getMessage());
        }
    }

    private static ApiException notTheSessionsFault(ApiException e, String message) {
        return e.getStatus() == HttpStatus.UNAUTHORIZED ? ApiException.forbidden(message) : e;
    }

    /** Borra la cuenta y todos sus datos. Se confirma con la contraseña o, si no tiene, con la cuenta de Google. */
    @Transactional
    public void deleteAccount(UUID userId, String password, String credential, String ip) {
        User user = confirmIdentity(userId, password, credential, ip);
        sessions.endAll(userId);
        users.delete(user);
        users.flush();
        events.publishEvent(new UserDeletedEvent(userId));
        log.info("Cuenta {} borrada con todos sus datos.", userId);
    }

    private User load(UUID userId) {
        return users.findById(userId).orElseThrow(() -> ApiException.unauthorized("Tienes que iniciar sesión"));
    }
}
