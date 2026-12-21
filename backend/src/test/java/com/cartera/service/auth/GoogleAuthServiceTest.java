package com.cartera.service.auth;

import com.cartera.event.UserCreatedEvent;
import com.cartera.exception.ApiException;
import com.cartera.model.User;
import com.cartera.repository.UserRepository;
import com.cartera.service.auth.GoogleCredentialVerifier.GoogleIdentity;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.context.ApplicationEventPublisher;
import org.springframework.http.HttpStatus;
import org.springframework.test.util.ReflectionTestUtils;
import org.springframework.transaction.support.TransactionCallback;
import org.springframework.transaction.support.TransactionTemplate;

import java.util.Optional;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

/**
 * Entrar y vincular con Google con un verificador falso (sin llamar a Google). Lo que cruza la API entera está en
 * AccountIntegrationTest; aquí, cada rama de la decisión.
 */
class GoogleAuthServiceTest {

    private final GoogleCredentialVerifier verifier = mock(GoogleCredentialVerifier.class);
    private final UserRepository users = mock(UserRepository.class);
    private final PasswordAuthService passwordAuth = mock(PasswordAuthService.class);
    private final ApplicationEventPublisher events = mock(ApplicationEventPublisher.class);
    private final TransactionTemplate tx = mock(TransactionTemplate.class);
    private final AccountNotices notices = mock(AccountNotices.class);
    private final GoogleAuthService service = new GoogleAuthService(verifier, users, passwordAuth, events, tx, notices);

    @BeforeEach
    void setUp() {
        when(tx.execute(any())).thenAnswer(inv -> inv.<TransactionCallback<?>>getArgument(0).doInTransaction(null));
        when(users.saveAndFlush(any(User.class))).thenAnswer(inv -> inv.getArgument(0));
        when(passwordAuth.registrationEnabled()).thenReturn(true);
        ReflectionTestUtils.setField(service, "ownerEmail", "Duena@Ejemplo.test");
    }

    private void google(String credential, String subject, String email, boolean verified) {
        when(verifier.verify(credential)).thenReturn(new GoogleIdentity(subject, email, verified));
    }

    private static User user(String email, String subject) {
        return User.builder().id(UUID.randomUUID()).email(email).googleSubject(subject).build();
    }

    private static HttpStatus status(Throwable e) {
        return ((ApiException) e).getStatus();
    }

    @Test
    void sinCorreoVerificadoNoEntraNiAbreTransaccion() {
        google("sin-verificar", "sub-1", "ana@ejemplo.test", false);
        google("sin-correo", "sub-2", null, true);
        assertThatThrownBy(() -> service.login("sin-verificar")).satisfies(e -> assertThat(status(e)).isEqualTo(HttpStatus.UNAUTHORIZED));
        assertThatThrownBy(() -> service.login("sin-correo")).satisfies(e -> assertThat(status(e)).isEqualTo(HttpStatus.UNAUTHORIZED));
        verifyNoInteractions(tx, users);
    }

    @Test
    void entraPorElSujetoAunqueHayaCambiadoElCorreo() {
        User ana = user("ana@ejemplo.test", "sub-ana");
        google("t", "sub-ana", "nuevo@ejemplo.test", true);
        when(users.findByGoogleSubject("sub-ana")).thenReturn(Optional.of(ana));
        assertThat(service.login("t")).isSameAs(ana);
        verify(users, never()).findByEmail(any());
    }

    @Test
    void laCuentaPropietariaSeVinculaSolaUnaVez() {
        User owner = user("duena@ejemplo.test", null);
        google("t", "sub-duena", " DUENA@ejemplo.test", true);
        when(users.findByGoogleSubject("sub-duena")).thenReturn(Optional.empty());
        when(users.findByEmail("duena@ejemplo.test")).thenReturn(Optional.of(owner));
        assertThat(service.login("t")).isSameAs(owner);
        assertThat(owner.getGoogleSubject()).isEqualTo("sub-duena");

        // Ya vinculada a otra cuenta de Google: no se pisa.
        User otra = user("duena@ejemplo.test", "sub-anterior");
        when(users.findByEmail("duena@ejemplo.test")).thenReturn(Optional.of(otra));
        assertThatThrownBy(() -> service.login("t")).satisfies(e -> assertThat(status(e)).isEqualTo(HttpStatus.CONFLICT));
        assertThat(otra.getGoogleSubject()).isEqualTo("sub-anterior");
    }

    @Test
    void unaCuentaAjenaConEseCorreoNoSeVinculaAlEntrar() {
        User luis = user("luis@ejemplo.test", null);
        google("t", "sub-x", "luis@ejemplo.test", true);
        when(users.findByGoogleSubject("sub-x")).thenReturn(Optional.empty());
        when(users.findByEmail("luis@ejemplo.test")).thenReturn(Optional.of(luis));
        assertThatThrownBy(() -> service.login("t")).satisfies(e -> assertThat(status(e)).isEqualTo(HttpStatus.CONFLICT))
                .hasMessageContaining("vincula Google desde Ajustes");
        assertThat(luis.getGoogleSubject()).isNull();
    }

    @Test
    void altaNuevaSoloConElRegistroAbierto() {
        google("t", "sub-nuevo", "Nuevo@Ejemplo.test", true);
        when(users.findByGoogleSubject("sub-nuevo")).thenReturn(Optional.empty());
        when(users.findByEmail("nuevo@ejemplo.test")).thenReturn(Optional.empty());

        User created = service.login("t");
        assertThat(created.getEmail()).isEqualTo("nuevo@ejemplo.test");
        assertThat(created.getGoogleSubject()).isEqualTo("sub-nuevo");
        verify(events).publishEvent(new UserCreatedEvent(created.getId()));

        when(passwordAuth.registrationEnabled()).thenReturn(false);
        assertThatThrownBy(() -> service.login("t")).satisfies(e -> assertThat(status(e)).isEqualTo(HttpStatus.FORBIDDEN));
    }

    @Test
    void vincularDesdeLaSesion() {
        User ana = user("ana@ejemplo.test", null);
        when(users.findById(ana.getId())).thenReturn(Optional.of(ana));
        google("de-ana", "sub-ana", "ana.google@ejemplo.test", true);
        when(users.findByGoogleSubject("sub-ana")).thenReturn(Optional.empty());

        assertThat(service.link(ana.getId(), "de-ana").getGoogleSubject()).isEqualTo("sub-ana");
        verify(notices).googleLinked(ana);

        // Repetir con la misma cuenta de Google no cambia nada ni vuelve a avisar.
        when(users.findByGoogleSubject("sub-ana")).thenReturn(Optional.of(ana));
        assertThat(service.link(ana.getId(), "de-ana")).isSameAs(ana);
        verify(notices).googleLinked(ana);
    }

    @Test
    void vincularNoPisaNiRoba() {
        User ana = user("ana@ejemplo.test", "sub-ana");
        User luis = user("luis@ejemplo.test", "sub-luis");
        when(users.findById(ana.getId())).thenReturn(Optional.of(ana));
        google("de-luis", "sub-luis", "luis@ejemplo.test", true);
        google("otra", "sub-otra", "otra@ejemplo.test", true);
        when(users.findByGoogleSubject("sub-luis")).thenReturn(Optional.of(luis));
        when(users.findByGoogleSubject("sub-otra")).thenReturn(Optional.empty());

        // La de Luis ya es suya.
        assertThatThrownBy(() -> service.link(ana.getId(), "de-luis")).satisfies(e -> assertThat(status(e)).isEqualTo(HttpStatus.CONFLICT))
                .hasMessageContaining("vinculada a otra cuenta.");
        // Ana ya tiene otra: con una sesión robada no se cambia.
        assertThatThrownBy(() -> service.link(ana.getId(), "otra")).satisfies(e -> assertThat(status(e)).isEqualTo(HttpStatus.CONFLICT))
                .hasMessageContaining("otra cuenta de Google");
        assertThat(ana.getGoogleSubject()).isEqualTo("sub-ana");
        // Sin el usuario de la sesión (borrado entretanto).
        UUID nadie = UUID.randomUUID();
        when(users.findById(nadie)).thenReturn(Optional.empty());
        assertThatThrownBy(() -> service.link(nadie, "otra")).satisfies(e -> assertThat(status(e)).isEqualTo(HttpStatus.UNAUTHORIZED));
        verifyNoInteractions(notices);
    }

    @Test
    void confirmarUnBorradoConGoogle() {
        User ana = user("ana@ejemplo.test", "sub-ana");
        google("de-ana", "sub-ana", "ana@ejemplo.test", true);
        google("ajena", "sub-otra", "otra@ejemplo.test", true);
        service.confirm(ana, "de-ana");
        assertThatThrownBy(() -> service.confirm(ana, "ajena")).satisfies(e -> assertThat(status(e)).isEqualTo(HttpStatus.FORBIDDEN));
        assertThatThrownBy(() -> service.confirm(ana, " ")).satisfies(e -> assertThat(status(e)).isEqualTo(HttpStatus.BAD_REQUEST));
        assertThatThrownBy(() -> service.confirm(ana, null)).satisfies(e -> assertThat(status(e)).isEqualTo(HttpStatus.BAD_REQUEST));
        User sinGoogle = user("luis@ejemplo.test", null);
        assertThatThrownBy(() -> service.confirm(sinGoogle, "de-ana")).satisfies(e -> assertThat(status(e)).isEqualTo(HttpStatus.BAD_REQUEST));
    }

    @Test
    void elVerificadorSinConfigurarOConTokenMaloNoLlamaAGoogle() {
        GoogleCredentialVerifier off = new GoogleCredentialVerifier("  ");
        assertThat(off.enabled()).isFalse();
        assertThatThrownBy(() -> off.verify("x")).satisfies(e -> assertThat(status(e)).isEqualTo(HttpStatus.FORBIDDEN));

        GoogleCredentialVerifier on = new GoogleCredentialVerifier(" cliente.apps.googleusercontent.com ");
        assertThat(on.enabled()).isTrue();
        assertThat(on.clientId()).isEqualTo("cliente.apps.googleusercontent.com");
        // No es un JWT: se rechaza al leerlo, antes de pedir las claves de Google.
        assertThatThrownBy(() -> on.verify("no-es-un-token")).satisfies(e -> assertThat(status(e)).isEqualTo(HttpStatus.UNAUTHORIZED));
    }
}
