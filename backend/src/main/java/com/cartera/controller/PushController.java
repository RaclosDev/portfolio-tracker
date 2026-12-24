package com.cartera.controller;

import com.cartera.config.CurrentUser;
import com.cartera.dto.alerts.AlertDtos.EndpointRequest;
import com.cartera.dto.alerts.AlertDtos.NativeDeviceRequest;
import com.cartera.dto.alerts.AlertDtos.NativeProbeResponse;
import com.cartera.dto.alerts.AlertDtos.NativeStateAnswer;
import com.cartera.dto.alerts.AlertDtos.NativeStateResponse;
import com.cartera.dto.alerts.AlertDtos.OkResponse;
import com.cartera.dto.alerts.AlertDtos.PushDevice;
import com.cartera.dto.alerts.AlertDtos.PushDeviceId;
import com.cartera.dto.alerts.AlertDtos.PushKey;
import com.cartera.dto.alerts.AlertDtos.PushPayload;
import com.cartera.dto.alerts.AlertDtos.SendResult;
import com.cartera.dto.alerts.AlertDtos.SubscribeRequest;
import com.cartera.dto.alerts.AlertDtos.UnsubscribeRequest;
import com.cartera.service.alerts.NativePushProbeService;
import com.cartera.service.alerts.WebPushService;
import jakarta.validation.Valid;
import lombok.RequiredArgsConstructor;
import org.springframework.http.HttpStatus;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.ResponseStatus;
import org.springframework.web.bind.annotation.RestController;

import java.util.List;
import java.util.UUID;

/** Dispositivos que reciben los avisos: navegadores (Web Push) y la app de Android (FCM). */
@RestController
@RequestMapping("/api/push")
@RequiredArgsConstructor
public class PushController {

    private final WebPushService push;
    private final NativePushProbeService probes;

    @GetMapping("/key")
    public PushKey key() {
        return push.key();
    }

    @GetMapping("/devices")
    public List<PushDevice> devices(@AuthenticationPrincipal CurrentUser user) {
        return push.devices(user.id());
    }

    /** Cuál de los dispositivos de la cuenta es este navegador. El endpoint va en el cuerpo: en la URL acabaría en los registros. */
    @PostMapping("/devices/here")
    public PushDeviceId here(@AuthenticationPrincipal CurrentUser user, @Valid @RequestBody EndpointRequest body) {
        return push.deviceId(user.id(), body.endpoint());
    }

    @PostMapping("/subscribe")
    @ResponseStatus(HttpStatus.CREATED)
    public OkResponse subscribe(@AuthenticationPrincipal CurrentUser user, @Valid @RequestBody SubscribeRequest body) {
        push.subscribe(user.id(), body.subscription(), body.label());
        return OkResponse.OK;
    }

    @PostMapping("/unsubscribe")
    public OkResponse unsubscribe(@AuthenticationPrincipal CurrentUser user, @Valid @RequestBody UnsubscribeRequest body) {
        push.unsubscribe(user.id(), body.endpoint());
        return OkResponse.OK;
    }

    @DeleteMapping("/devices/{id}")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    public void remove(@AuthenticationPrincipal CurrentUser user, @PathVariable String id) {
        push.remove(user.id(), AlertController.positiveId(id));
    }

    /** El móvil con la app de Android, con su token de FCM (ver frontend/src/lib/nativePush.ts). */
    @PostMapping("/native-devices")
    @ResponseStatus(HttpStatus.CREATED)
    public OkResponse subscribeNative(@AuthenticationPrincipal CurrentUser user, @Valid @RequestBody NativeDeviceRequest body) {
        push.subscribeNative(user.id(), body.token());
        return OkResponse.OK;
    }

    @DeleteMapping("/native-devices")
    public OkResponse unsubscribeNative(@AuthenticationPrincipal CurrentUser user, @Valid @RequestBody NativeDeviceRequest body) {
        push.unsubscribeNative(user.id(), body.token());
        return OkResponse.OK;
    }

    /** Pregunta a la app de este móvil si tiene los avisos activados (ver NativePushProbeService). */
    @PostMapping("/native-devices/probes")
    public NativeProbeResponse probeNative(@AuthenticationPrincipal CurrentUser user, @Valid @RequestBody NativeDeviceRequest body) {
        return new NativeProbeResponse(probes.start(user.id(), body.token()));
    }

    @GetMapping("/native-devices/probes/{probe}")
    public NativeStateResponse probeResult(@AuthenticationPrincipal CurrentUser user, @PathVariable UUID probe) {
        return new NativeStateResponse(probes.result(user.id(), probe));
    }

    /**
     * La app de Android contesta a la consulta, sin sesión (lo hace su servicio de FCM). El identificador aleatorio
     * de la consulta viaja en el mensaje de FCM y es lo único que autoriza la respuesta.
     */
    @PostMapping("/native-state")
    @ResponseStatus(HttpStatus.NO_CONTENT)
    public void nativeState(@Valid @RequestBody NativeStateAnswer body) {
        probes.answer(body.probe(), body.enabled());
    }

    @PostMapping("/test")
    public SendResult test(@AuthenticationPrincipal CurrentUser user) {
        return push.sendAll(user.id(), new PushPayload("Portfolio Tracker",
                "Las notificaciones funcionan en este dispositivo.", "prueba", "/"));
    }
}
