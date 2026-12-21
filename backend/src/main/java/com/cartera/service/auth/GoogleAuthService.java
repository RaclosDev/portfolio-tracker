package com.cartera.service.auth;

import com.cartera.exception.ApiException;
import com.cartera.model.User;
import com.cartera.repository.UserRepository;
import com.cartera.service.auth.GoogleCredentialVerifier.GoogleIdentity;
import lombok.RequiredArgsConstructor;
import com.cartera.event.UserCreatedEvent;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.stereotype.Service;
import org.springframework.transaction.support.TransactionTemplate;

import java.util.UUID;

/**
 * Entrar con Google. Una cuenta que ya existe con ese correo solo se vincula desde su propia sesión y confirmando
 * la contraseña ({@link #link}); la excepción es la cuenta propietaria, que en la versión anterior ya entraba con
 * Google.
 */
@Service
@RequiredArgsConstructor
public class GoogleAuthService {

    private final GoogleCredentialVerifier verifier;
    private final UserRepository users;
    private final PasswordAuthService passwordAuth;
    private final ApplicationEventPublisher events;
    private final TransactionTemplate tx;
    private final AccountNotices notices;

    @Value("${app.owner.email:}")
    private String ownerEmail;

    /**
     * La comprobación con Google (una llamada de red) va antes de abrir la transacción: si Google tarda, no se queda
     * retenida una de las pocas conexiones de la base de datos.
     */
    public User login(String credential) {
        GoogleIdentity identity = verified(credential);
        return tx.execute(status -> loginVerified(identity));
    }

    private User loginVerified(GoogleIdentity identity) {
        var bySubject = users.findByGoogleSubject(identity.subject());
        if (bySubject.isPresent()) return bySubject.get();
        String email = PasswordAuthService.normalizeEmail(identity.email());
        var byEmail = users.findByEmail(email);
        if (byEmail.isPresent()) {
            User user = byEmail.get();
            if (user.getGoogleSubject() == null && email.equals(PasswordAuthService.normalizeEmail(ownerEmail))) {
                user.setGoogleSubject(identity.subject());
                return user;
            }
            throw ApiException.conflict("Ya existe una cuenta con ese correo. Entra con tu contraseña y vincula Google desde Ajustes.");
        }
        if (!passwordAuth.registrationEnabled()) throw ApiException.forbidden("El registro no está habilitado en este entorno.");
        User user = users.saveAndFlush(User.builder().id(UUID.randomUUID()).email(email).googleSubject(identity.subject()).build());
        events.publishEvent(new UserCreatedEvent(user.getId()));
        return user;
    }

    /**
     * Vincula la cuenta de Google a la del usuario que tiene la sesión abierta. Quien llama ya ha confirmado la
     * identidad ({@code AccountService.linkGoogle}). No sustituye a otra cuenta de Google ya vinculada.
     */
    public User link(UUID userId, String credential) {
        GoogleIdentity identity = verified(credential);
        return tx.execute(status -> linkVerified(userId, identity));
    }

    private User linkVerified(UUID userId, GoogleIdentity identity) {
        User user = users.findById(userId).orElseThrow(() -> ApiException.unauthorized("Tienes que iniciar sesión"));
        var owner = users.findByGoogleSubject(identity.subject());
        if (owner.isPresent() && !owner.get().getId().equals(userId)) {
            throw ApiException.conflict("Esa cuenta de Google ya está vinculada a otra cuenta.");
        }
        if (identity.subject().equals(user.getGoogleSubject())) return user;
        if (user.getGoogleSubject() != null) {
            // Antes se pisaba sin más: con una sesión robada bastaba para cambiar la cuenta de Google que entra.
            throw ApiException.conflict("Tu cuenta ya está vinculada a otra cuenta de Google.");
        }
        user.setGoogleSubject(identity.subject());
        notices.googleLinked(user);
        return user;
    }

    /** Comprueba que el ID token es de la cuenta de Google vinculada a este usuario (confirmar un borrado). */
    public void confirm(User user, String credential) {
        if (credential == null || credential.isBlank() || user.getGoogleSubject() == null) {
            throw ApiException.badRequest("Confirma con tu cuenta de Google.");
        }
        if (!verified(credential).subject().equals(user.getGoogleSubject())) {
            throw ApiException.forbidden("Esa cuenta de Google no es la de esta cuenta.");
        }
    }

    private GoogleIdentity verified(String credential) {
        GoogleIdentity identity = verifier.verify(credential);
        if (!identity.emailVerified() || identity.email() == null) {
            throw ApiException.unauthorized("La cuenta de Google no tiene un correo verificado.");
        }
        return identity;
    }
}
