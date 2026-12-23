package com.cartera.controller;

import com.cartera.config.CurrentUser;
import com.cartera.config.RateLimitingFilter;
import com.cartera.dto.AuthDtos.AccessTokenResponse;
import com.cartera.dto.AuthDtos.ChangePasswordRequest;
import com.cartera.dto.AuthDtos.DeleteAccountRequest;
import com.cartera.dto.AuthDtos.UserResponse;
import com.cartera.repository.UserRepository;
import com.cartera.service.auth.AccountService;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.validation.Valid;
import jakarta.validation.constraints.Max;
import jakarta.validation.constraints.Min;
import jakarta.validation.constraints.NotBlank;
import jakarta.validation.constraints.Size;
import lombok.RequiredArgsConstructor;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

import java.time.Instant;

/** La cuenta del usuario con sesión: contraseña, Google, sesiones abiertas, versión de la app de Android y borrado. */
@RestController
@RequestMapping("/api/users/me")
@RequiredArgsConstructor
public class AccountController {

    private final AccountService account;
    private final RateLimitingFilter rateLimiting;
    private final UserRepository users;

    public record AndroidAppRequest(@Min(1) @Max(1_000_000) int version) {
    }

    /** Versión de la app de Android con la que se usa la cuenta (ver frontend/src/lib/androidApp.ts). */
    @PutMapping("/android-app")
    public ResponseEntity<Void> androidApp(@AuthenticationPrincipal CurrentUser current,
                                           @Valid @RequestBody AndroidAppRequest request) {
        users.markAndroidApp(current.id(), request.version(), Instant.now());
        return ResponseEntity.noContent().build();
    }

    /** Cambia la contraseña y cierra las demás sesiones; devuelve una sesión nueva para este dispositivo. */
    @PostMapping("/password")
    public ResponseEntity<AccessTokenResponse> changePassword(@AuthenticationPrincipal CurrentUser current,
                                                              @Valid @RequestBody ChangePasswordRequest request,
                                                              HttpServletRequest http) {
        return LoginResponses.withSession(HttpStatus.OK, account.changePassword(current.id(),
                request.currentPassword(), request.newPassword(), request.nativeToken(), rateLimiting.clientIp(http)));
    }

    /**
     * Vincular Google.
     *
     * @param credential ID token del botón de Google
     * @param password   la contraseña de la cuenta, para confirmar
     */
    public record LinkGoogleRequest(@NotBlank @Size(max = 4096) String credential, @Size(max = 200) String password) {
    }

    /**
     * Vincula una cuenta de Google confirmando con la contraseña. Aquí y no en {@code /api/auth/}: es una acción de
     * la cuenta con sesión, y la web solo manda el access token fuera de {@code /api/auth/}.
     */
    @PostMapping("/google")
    public UserResponse linkGoogle(@AuthenticationPrincipal CurrentUser current,
                                   @Valid @RequestBody LinkGoogleRequest request, HttpServletRequest http) {
        return UserResponse.of(account.linkGoogle(current.id(), request.password(), request.credential(),
                rateLimiting.clientIp(http)));
    }

    /** Cierra todas las sesiones, también la de este dispositivo. */
    @DeleteMapping("/sessions")
    public ResponseEntity<Void> closeAllSessions(@AuthenticationPrincipal CurrentUser current) {
        account.closeAllSessions(current.id());
        return ResponseEntity.noContent().header(HttpHeaders.SET_COOKIE, RefreshTokenCookie.cleared()).build();
    }

    /** Borra la cuenta y todos sus datos (POST y no DELETE: lleva la confirmación en el cuerpo). */
    @PostMapping("/delete")
    public ResponseEntity<Void> deleteAccount(@AuthenticationPrincipal CurrentUser current,
                                              @Valid @RequestBody DeleteAccountRequest request,
                                              HttpServletRequest http) {
        account.deleteAccount(current.id(), request.password(), request.credential(), rateLimiting.clientIp(http));
        return ResponseEntity.noContent().header(HttpHeaders.SET_COOKIE, RefreshTokenCookie.cleared()).build();
    }
}
