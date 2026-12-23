package com.cartera.service.alerts;

import com.cartera.dto.alerts.AlertDtos.PushPayload;
import com.cartera.dto.alerts.AlertDtos.SendResult;
import com.cartera.exception.ApiException;
import com.cartera.model.PushSubscription;
import com.cartera.repository.PushSubscriptionRepository;
import org.junit.jupiter.api.Test;
import org.mockito.ArgumentCaptor;
import tools.jackson.databind.json.JsonMapper;

import java.security.GeneralSecurityException;
import java.util.List;
import java.util.Map;
import java.util.Optional;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyInt;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.ArgumentMatchers.eq;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.verify;
import static org.mockito.Mockito.when;

/** Los móviles con la app de Android: alta, envío por FCM y consulta del estado de sus avisos. */
class NativePushTest {

    private static final String TOKEN = "dXk3:APA91bFakeTokenForTests_0123456789-abcdef";

    private final PushSubscriptionRepository repo = mock(PushSubscriptionRepository.class);
    private final FcmSender fcm = mock(FcmSender.class);
    private final UUID user = UUID.randomUUID();

    @Test
    void sendsToAppDevicesByFcmEvenWithoutVapidAndDropsTheGoneOnes() throws Exception {
        when(fcm.isEnabled()).thenReturn(true);
        PushSubscription alive = device(1L, FcmSender.endpointFor(TOKEN));
        PushSubscription gone = device(2L, FcmSender.endpointFor(TOKEN + "x"));
        PushSubscription web = device(3L, "https://fcm.googleapis.com/fcm/send/abc");
        when(repo.findByUserIdOrderByCreatedAtAsc(user)).thenReturn(List.of(alive, gone, web));
        when(fcm.send(eq(alive.getEndpoint()), anyString(), anyInt())).thenReturn(FcmSender.Result.SENT);
        when(fcm.send(eq(gone.getEndpoint()), anyString(), anyInt())).thenReturn(FcmSender.Result.GONE);

        SendResult result = service().sendAll(user, new PushPayload("Hola", "Cuerpo", "t", "/"));

        assertThat(result.sent()).isEqualTo(1);
        assertThat(result.failed()).isEqualTo(1);
        ArgumentCaptor<String> payload = ArgumentCaptor.forClass(String.class);
        verify(fcm).send(eq(alive.getEndpoint()), payload.capture(), anyInt());
        assertThat(payload.getValue()).contains("\"title\":\"Hola\"").contains("\"url\":\"/\"");
        verify(repo).deleteById(2L);
        verify(repo, never()).deleteById(1L);
        verify(repo, never()).deleteById(3L);
    }

    @Test
    void appDevicesNeedFcmAndAValidToken() throws Exception {
        WebPushService push = service();
        assertThatThrownBy(() -> push.subscribeNative(user, TOKEN)).isInstanceOf(ApiException.class);
        when(fcm.isEnabled()).thenReturn(true);
        assertThatThrownBy(() -> push.subscribeNative(user, "https://evil.example/x")).isInstanceOf(ApiException.class);
        when(repo.findByEndpoint(FcmSender.endpointFor(TOKEN))).thenReturn(Optional.empty());

        push.subscribeNative(user, TOKEN);

        ArgumentCaptor<PushSubscription> saved = ArgumentCaptor.forClass(PushSubscription.class);
        verify(repo).save(saved.capture());
        assertThat(saved.getValue().getEndpoint()).isEqualTo("fcm-token:" + TOKEN);
        assertThat(saved.getValue().getUserId()).isEqualTo(user);
        assertThat(saved.getValue().getLabel()).isEqualTo("Android · app");
        assertThat(push.key().nativeEnabled()).isTrue();
    }

    @Test
    void theAppAnswersProbesOnlyForTheAccountThatAsked() {
        when(fcm.isEnabled()).thenReturn(true);
        when(repo.findByEndpoint(FcmSender.endpointFor(TOKEN)))
                .thenReturn(Optional.of(device(1L, FcmSender.endpointFor(TOKEN))));
        when(fcm.sendData(anyString(), any(), anyInt())).thenReturn(FcmSender.Result.SENT);
        NativePushProbeService probes = new NativePushProbeService(repo, fcm);

        UUID probe = probes.start(user, TOKEN);
        assertThat(probes.result(user, probe)).isNull();
        probes.answer(probe, true);
        assertThat(probes.result(user, probe)).isTrue();
        assertThat(probes.result(UUID.randomUUID(), probe)).isNull();
        verify(fcm).sendData(FcmSender.endpointFor(TOKEN), Map.of("estado", probe.toString(), "cuenta", user.toString()), 60);
        // El móvil de otra cuenta no se puede consultar.
        assertThatThrownBy(() -> probes.start(UUID.randomUUID(), TOKEN)).isInstanceOf(ApiException.class);
    }

    /** Firebase ya no reconoce el token: la web tiene que saberlo ahora, y no confundirlo con un móvil quitado (404). */
    @Test
    void aProbeToADeadTokenTellsTheWebToRegisterAgain() {
        when(fcm.isEnabled()).thenReturn(true);
        String endpoint = FcmSender.endpointFor(TOKEN);
        when(repo.findByEndpoint(endpoint)).thenReturn(Optional.of(device(1L, endpoint)));
        when(fcm.sendData(anyString(), any(), anyInt())).thenReturn(FcmSender.Result.GONE);
        assertThatThrownBy(() -> new NativePushProbeService(repo, fcm).start(user, TOKEN))
                .isInstanceOfSatisfying(ApiException.class, e -> assertThat(e.getStatus().value()).isEqualTo(410));
        verify(repo).deleteByEndpoint(user, endpoint);
    }

    private WebPushService service() throws GeneralSecurityException {
        return new WebPushService(repo, JsonMapper.builder().build(), new AlertWatchStatus(), fcm,
                "", "", "mailto:test@test.invalid");
    }

    private PushSubscription device(long id, String endpoint) {
        PushSubscription s = new PushSubscription();
        s.setId(id);
        s.setUserId(user);
        s.setEndpoint(endpoint);
        s.setP256dh("fcm");
        s.setAuth("fcm");
        return s;
    }
}
