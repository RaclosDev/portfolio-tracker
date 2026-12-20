package com.cartera.controller;

import com.cartera.config.CurrentUser;
import com.cartera.config.RateLimitingFilter;
import com.cartera.dto.ErrorResponse;
import com.cartera.service.auth.AccountService;
import com.cartera.service.auth.PasskeyService;
import com.cartera.service.auth.PasskeyService.Ceremony;
import com.cartera.service.auth.PasskeyService.PasskeyView;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.validation.Valid;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.NotNull;
import jakarta.validation.constraints.Size;
import lombok.RequiredArgsConstructor;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RestController;
import tools.jackson.databind.JsonNode;

import java.util.List;

/**
 * Llaves de acceso ({@link PasskeyService}). Entrar con una llave es público y responde como cualquier otra forma de
 * entrar (access token y cookie de sesión); verlas y borrarlas requiere la sesión de su cuenta, y añadirlas, además,
 * volver a identificarse.
 */
@RestController
@RequiredArgsConstructor
public class PasskeyController {

    private final PasskeyService passkeys;
    private final AccountService account;
    private final RateLimitingFilter rateLimiting;

    @PostMapping(value = "/api/auth/passkeys/login/options", produces = MediaType.APPLICATION_JSON_VALUE)
    public ResponseEntity<String> loginOptions() {
        return ceremony(passkeys.startLogin());
    }

    @PostMapping("/api/auth/passkeys/login")
    public ResponseEntity<?> login(@Valid @RequestBody PasskeyResponse body) {
        return passkeys.finishLogin(body.requestId(), body.credential().toString())
                .<ResponseEntity<?>>map(tokens -> LoginResponses.withSession(HttpStatus.OK, tokens))
                .orElseGet(() -> ResponseEntity.status(HttpStatus.UNAUTHORIZED)
                        .body(new ErrorResponse("No se ha podido entrar con esta llave de acceso.")));
    }

    @GetMapping("/api/users/me/passkeys")
    public List<PasskeyView> list(@AuthenticationPrincipal CurrentUser user) {
        return passkeys.list(user.id());
    }

    /**
     * Empieza a añadir una llave. Pide confirmar antes con la contraseña (o con Google si la cuenta no tiene): una
     * llave es una forma de entrar para siempre y el access token solo, que dura 15 minutos, no basta para crearla.
     * El reto que devuelve es de un solo uso y de esta cuenta, así que la confirmación vale para esa única llave.
     */
    @PostMapping(value = "/api/users/me/passkeys/options", produces = MediaType.APPLICATION_JSON_VALUE)
    public ResponseEntity<String> registrationOptions(@AuthenticationPrincipal CurrentUser user,
                                                      @Valid @RequestBody(required = false) ConfirmIdentity confirmation,
                                                      HttpServletRequest http) {
        account.confirmIdentity(user.id(), confirmation == null ? null : confirmation.password(),
                confirmation == null ? null : confirmation.credential(), rateLimiting.clientIp(http));
        return ceremony(passkeys.startRegistration(user.id()));
    }

    @PostMapping("/api/users/me/passkeys")
    public ResponseEntity<PasskeyView> register(@AuthenticationPrincipal CurrentUser user, @Valid @RequestBody NewPasskey body) {
        PasskeyView saved = passkeys.finishRegistration(user.id(), body.requestId(), body.credential().toString(), body.name());
        return ResponseEntity.status(HttpStatus.CREATED).body(saved);
    }

    /** Borra la llave y devuelve las que quedan; 404 si no es de la cuenta. */
    @DeleteMapping("/api/users/me/passkeys/{id}")
    public ResponseEntity<List<PasskeyView>> delete(@AuthenticationPrincipal CurrentUser user, @PathVariable Long id) {
        return passkeys.delete(user.id(), id)
                ? ResponseEntity.ok(passkeys.list(user.id()))
                : ResponseEntity.notFound().build();
    }

    /** {@code {"requestId": "...", "options": {"publicKey": {...}}}}: las opciones ya vienen en JSON. Un reto no se guarda en caché. */
    private static ResponseEntity<String> ceremony(Ceremony ceremony) {
        return ResponseEntity.ok()
                .header(HttpHeaders.CACHE_CONTROL, "no-store")
                .body("{\"requestId\":\"" + ceremony.requestId() + "\",\"options\":" + ceremony.browserOptionsJson() + "}");
    }

    /** Confirmación de identidad: la contraseña o, en las cuentas que solo entran con Google, un ID token. */
    public record ConfirmIdentity(@Size(max = 200) String password, @Size(max = 4096) String credential) {
    }

    /** Respuesta del navegador a un reto: la credencial en el formato JSON de WebAuthn. */
    public record PasskeyResponse(@NotBlank @Size(max = 64) String requestId, @NotNull JsonNode credential) {
    }

    public record NewPasskey(@NotBlank @Size(max = 64) String requestId, @NotNull JsonNode credential,
                             @Size(max = 200) String name) {
    }
}
