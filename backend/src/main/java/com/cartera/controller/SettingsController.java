package com.cartera.controller;

import com.cartera.config.CurrentUser;
import com.cartera.dto.Settings;
import com.cartera.service.SettingsService;
import lombok.RequiredArgsConstructor;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.DeleteMapping;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PatchMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.PutMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;
import tools.jackson.databind.JsonNode;

@RestController
@RequestMapping("/api/settings")
@RequiredArgsConstructor
public class SettingsController {

    private final SettingsService settings;

    @GetMapping
    public Settings get(@AuthenticationPrincipal CurrentUser user) {
        return settings.get(user.id());
    }

    /** Solo los ajustes que cambian; un {@code null} devuelve el ajuste a su valor de serie. */
    @PatchMapping(consumes = {"application/json", "application/merge-patch+json"})
    public Settings update(@AuthenticationPrincipal CurrentUser user, @RequestBody JsonNode patch) {
        return settings.update(user.id(), patch);
    }

    /**
     * Crea o cambia un aviso de precio por su id y deja los demás como estén. El PATCH de arriba sigue aceptando la
     * lista entera (las versiones anteriores de la app), pero con dos dispositivos la última lista borraba lo del otro.
     */
    @PutMapping("/price-alerts/{id}")
    public Settings putPriceAlert(@AuthenticationPrincipal CurrentUser user, @PathVariable String id, @RequestBody JsonNode alert) {
        return settings.putPriceAlert(user.id(), id, alert);
    }

    /** Borra un aviso de precio; si ya no está (se borró en otro dispositivo), no pasa nada. */
    @DeleteMapping("/price-alerts/{id}")
    public Settings deletePriceAlert(@AuthenticationPrincipal CurrentUser user, @PathVariable String id) {
        return settings.deletePriceAlert(user.id(), id);
    }
}
