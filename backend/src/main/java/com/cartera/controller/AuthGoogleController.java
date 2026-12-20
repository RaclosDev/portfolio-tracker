package com.cartera.controller;

import com.cartera.dto.AuthDtos.AccessTokenResponse;
import com.cartera.dto.AuthDtos.GoogleLoginRequest;
import com.cartera.service.auth.GoogleAuthService;
import com.cartera.service.auth.SessionService;
import jakarta.validation.Valid;
import lombok.RequiredArgsConstructor;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.PostMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

/**
 * Entrar con Google Identity Services: el navegador manda el ID token que le da el botón de Google. Vincular Google a
 * una cuenta con sesión está en {@code AccountController} ({@code POST /api/users/me/google}), con su confirmación.
 */
@RestController
@RequestMapping("/api/auth/google")
@RequiredArgsConstructor
public class AuthGoogleController {

    private final GoogleAuthService googleAuth;
    private final SessionService sessions;

    @PostMapping("/login")
    public ResponseEntity<AccessTokenResponse> login(@Valid @RequestBody GoogleLoginRequest request) {
        return LoginResponses.withSession(HttpStatus.OK, sessions.start(googleAuth.login(request.credential())));
    }
}
