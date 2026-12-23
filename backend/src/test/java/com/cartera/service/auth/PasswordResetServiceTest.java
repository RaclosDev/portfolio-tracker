package com.cartera.service.auth;

import com.cartera.exception.ApiException;
import com.cartera.model.PasswordResetToken;
import com.cartera.model.User;
import com.cartera.repository.PasswordResetTokenRepository;
import com.cartera.repository.UserRepository;
import com.cartera.service.alerts.WebPushService;
import com.cartera.service.mail.EmailSender;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import org.springframework.security.crypto.password.PasswordEncoder;
import org.springframework.transaction.PlatformTransactionManager;

import java.time.Instant;
import java.util.Optional;
import java.util.UUID;
import java.util.regex.Matcher;
import java.util.regex.Pattern;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.verifyNoInteractions;
import static org.mockito.Mockito.when;

/** Recuperar la contraseña: no revela cuentas, el enlace es de un solo uso y cambiarla cierra las sesiones. */
class PasswordResetServiceTest {

    private static final Pattern LINK = Pattern.compile("https://cartera\\.test/reset-password\\?token=([A-Za-z0-9_-]+)");
    private static final String NEW_PASSWORD = "una-contraseña-nueva-larga";

    private final UserRepository users = mock(UserRepository.class);
    private final PasswordResetTokenRepository tokens = mock(PasswordResetTokenRepository.class);
    private final SessionService sessions = mock(SessionService.class);
    private final PasswordAuthService passwordAuth = mock(PasswordAuthService.class);
    private final PasswordEncoder encoder = mock(PasswordEncoder.class);
    private final EmailSender mail = mock(EmailSender.class);
    // Sin hilo de fondo: el trabajo se hace en el momento.
    private final PasskeyService passkeys = mock(PasskeyService.class);
    private final AccountNotices notices = mock(AccountNotices.class);
    private final WebPushService push = mock(WebPushService.class);
    private final PasswordResetService service = new PasswordResetService(users, tokens, sessions, passwordAuth, passkeys,
            notices, push, encoder, mail, mock(PlatformTransactionManager.class), "https://cartera.test/", Runnable::run);

    private User ana(String passwordHash) {
        User ana = User.builder().id(UUID.randomUUID()).email("ana@test.invalid").passwordHash(passwordHash).build();
        when(users.findByEmail("ana@test.invalid")).thenReturn(Optional.of(ana));
        when(users.findById(ana.getId())).thenReturn(Optional.of(ana));
        return ana;
    }

    @Test
    void unknownEmailSendsNothing() {
        service.request("nadie@test.invalid");
        verifyNoInteractions(mail, tokens);
    }

    @Test
    void sendsAOneUseLinkAndStoresOnlyItsHash() {
        User ana = ana("{bcrypt}hash");
        service.request("  Ana@Test.invalid ");

        ArgumentCaptor<EmailSender.Email> sent = ArgumentCaptor.forClass(EmailSender.Email.class);
        verify(mail).send(sent.capture());
        assertThat(sent.getValue().to()).isEqualTo("ana@test.invalid");
        Matcher link = LINK.matcher(sent.getValue().text());
        assertThat(link.find()).isTrue();
        String plain = link.group(1);

        ArgumentCaptor<PasswordResetToken> saved = ArgumentCaptor.forClass(PasswordResetToken.class);
        verify(tokens).deleteAllOf(ana.getId());
        verify(tokens).save(saved.capture());
        assertThat(saved.getValue().getTokenHash()).isEqualTo(SessionService.hash(plain)).isNotEqualTo(plain);
        assertThat(saved.getValue().getUserId()).isEqualTo(ana.getId());
        assertThat(saved.getValue().getExpiresAt())
                .isBetween(Instant.now().plus(PasswordResetService.TOKEN_LIFETIME).minusSeconds(60),
                        Instant.now().plus(PasswordResetService.TOKEN_LIFETIME));
        assertThat(sent.getValue().toString()).doesNotContain(plain).doesNotContain("ana@");
    }

    @Test
    void googleOnlyAccountGetsNoLink() {
        ana(null);
        service.request("ana@test.invalid");
        ArgumentCaptor<EmailSender.Email> sent = ArgumentCaptor.forClass(EmailSender.Email.class);
        verify(mail).send(sent.capture());
        assertThat(sent.getValue().text()).contains("entra con Google").doesNotContain("token=");
        verifyNoInteractions(tokens);
    }

    @Test
    void limitsMailsPerAddress() {
        ana("{bcrypt}hash");
        for (int i = 0; i < PasswordResetService.MAX_REQUESTS_PER_EMAIL_PER_HOUR + 2; i++) {
            service.request("ana@test.invalid");
        }
        verify(mail, times(PasswordResetService.MAX_REQUESTS_PER_EMAIL_PER_HOUR)).send(any());
    }

    @Test
    void confirmChangesThePasswordAndClosesEverySession() {
        User ana = ana("{bcrypt}vieja");
        String hash = SessionService.hash("token-del-correo");
        when(tokens.findByTokenHash(hash)).thenReturn(Optional.of(PasswordResetToken.builder()
                .userId(ana.getId()).tokenHash(hash).expiresAt(Instant.now().plusSeconds(60)).build()));
        when(tokens.consume(eq(hash), any())).thenReturn(1);
        when(encoder.encode(NEW_PASSWORD)).thenReturn("{bcrypt}nueva");

        service.confirm("token-del-correo", NEW_PASSWORD);

        assertThat(ana.getPasswordHash()).isEqualTo("{bcrypt}nueva");
        verify(users).save(ana);
        verify(sessions).endAll(ana.getId());
        verify(push).unsubscribeAllNative(ana.getId(), null);
        verify(tokens).deleteAllOf(ana.getId());
        verify(passwordAuth).forgetFailures("ana@test.invalid");
    }

    /**
     * El registro no comprueba el correo: quien abrió la cuenta con el correo de otro y le añadió su llave o su Google
     * no puede seguir entrando cuando el dueño del correo la recupera.
     */
    @Test
    void confirmRemovesPasskeysAndTheGoogleLinkAndTellsTheOwner() {
        User ana = ana("{bcrypt}vieja");
        ana.setGoogleSubject("google-de-otra-persona");
        String hash = SessionService.hash("token-del-correo");
        when(tokens.findByTokenHash(hash)).thenReturn(Optional.of(PasswordResetToken.builder()
                .userId(ana.getId()).tokenHash(hash).expiresAt(Instant.now().plusSeconds(60)).build()));
        when(tokens.consume(eq(hash), any())).thenReturn(1);
        when(encoder.encode(NEW_PASSWORD)).thenReturn("{bcrypt}nueva");
        when(passkeys.removeAllOf(ana.getId())).thenReturn(2);

        service.confirm("token-del-correo", NEW_PASSWORD);

        assertThat(ana.getGoogleSubject()).isNull();
        verify(passkeys).removeAllOf(ana.getId());
        verify(notices).passwordReset(ana, 2, true);
    }

    @Test
    void usedOrExpiredLinkIsRejected() {
        User ana = ana("{bcrypt}vieja");
        String hash = SessionService.hash("gastado");
        when(tokens.findByTokenHash(hash)).thenReturn(Optional.of(PasswordResetToken.builder()
                .userId(ana.getId()).tokenHash(hash).expiresAt(Instant.now().plusSeconds(60)).build()));
        when(tokens.consume(eq(hash), any())).thenReturn(0);

        assertThatThrownBy(() -> service.confirm("gastado", NEW_PASSWORD))
                .isInstanceOf(ApiException.class).hasMessage(PasswordResetService.INVALID_LINK);
        assertThatThrownBy(() -> service.confirm("desconocido", NEW_PASSWORD))
                .isInstanceOf(ApiException.class).hasMessage(PasswordResetService.INVALID_LINK);
        assertThat(ana.getPasswordHash()).isEqualTo("{bcrypt}vieja");
        verify(sessions, never()).endAll(any());
    }

    @Test
    void sameRulesAsRegistration() {
        assertThatThrownBy(() -> service.confirm("token", "corta"))
                .isInstanceOf(ApiException.class).hasMessageContaining("12");
        assertThatThrownBy(() -> service.confirm("token", "ñ".repeat(40)))
                .isInstanceOf(ApiException.class).hasMessageContaining("larga");
        verify(tokens, never()).findByTokenHash(anyString());
    }
}
