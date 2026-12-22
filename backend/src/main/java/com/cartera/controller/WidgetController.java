package com.cartera.controller;

import com.cartera.dto.ErrorResponse;
import com.cartera.dto.portfolio.PortfolioDtos.WidgetSummary;
import com.cartera.service.auth.WidgetTokenService;
import com.cartera.service.portfolio.PortfolioService;
import lombok.RequiredArgsConstructor;
import org.springframework.http.CacheControl;
import org.springframework.http.HttpStatus;
import org.springframework.http.ResponseEntity;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.RequestHeader;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;

/** Lo que pinta el widget de la app de Android. Sin sesión: se autentica con su propio permiso de solo lectura. */
@RestController
@RequestMapping("/api/widget")
@RequiredArgsConstructor
public class WidgetController {

    static final String HEADER = "X-Widget-Token";

    private final WidgetTokenService tokens;
    private final PortfolioService portfolio;

    @GetMapping
    public ResponseEntity<?> summary(@RequestHeader(name = HEADER, required = false) String token) {
        return tokens.user(token)
                .<ResponseEntity<?>>map(user -> {
                    WidgetSummary summary = portfolio.widget(user);
                    return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(summary);
                })
                .orElseGet(() -> ResponseEntity.status(HttpStatus.UNAUTHORIZED)
                        .body(new ErrorResponse("El widget ya no está conectado a la cuenta.")));
    }
}
