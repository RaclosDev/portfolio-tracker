package com.cartera.service.auth;

import com.cartera.repository.PasskeyChallengeRepository;
import com.cartera.repository.PasskeyRepository;
import com.cartera.repository.UserRepository;
import com.yubico.webauthn.CredentialRepository;
import com.yubico.webauthn.RelyingParty;
import com.yubico.webauthn.data.RelyingPartyIdentity;
import jakarta.persistence.EntityManager;
import org.junit.jupiter.api.Test;

import java.util.Set;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;

class PasskeyServiceTest {

    @Test
    void namesAreCleanedAndCut() {
        assertThat(PasskeyService.cleanName(null)).isEqualTo("Llave de acceso");
        assertThat(PasskeyService.cleanName("  ")).isEqualTo("Llave de acceso");
        assertThat(PasskeyService.cleanName(" iPhone\u0007 ")).isEqualTo("iPhone");
        assertThat(PasskeyService.cleanName("x".repeat(80))).hasSize(PasskeyService.MAX_NAME_LENGTH);
    }

    /**
     * Pedir un reto para entrar es anónimo y escribe una fila. Los caducados se borran al pedir otro, no solo de
     * noche, y como mucho una vez por minuto para no añadir un borrado a cada petición.
     */
    @Test
    void expiredChallengesArePurgedWhenAnotherIsRequestedAtMostOncePerMinute() {
        PasskeyChallengeRepository challenges = mock(PasskeyChallengeRepository.class);
        RelyingParty relyingParty = RelyingParty.builder()
                .identity(RelyingPartyIdentity.builder().id("localhost").name("Portfolio Tracker").build())
                .credentialRepository(mock(CredentialRepository.class))
                .origins(Set.of("http://localhost:5173"))
                .build();
        PasskeyService service = new PasskeyService(relyingParty, mock(PasskeyRepository.class), challenges,
                mock(UserRepository.class), mock(SessionService.class), mock(AccountNotices.class), mock(EntityManager.class));

        service.startLogin();
        service.startLogin();
        service.startLogin();
        verify(challenges, times(1)).deleteExpired(any());
        verify(challenges, times(3)).save(any());

        // Pasado el minuto, el siguiente reto vuelve a limpiar.
        service.nextPurge.set(System.currentTimeMillis() - 1);
        service.startLogin();
        verify(challenges, times(2)).deleteExpired(any());
    }
}
