package com.cartera.controller;

import com.cartera.config.CurrentUser;
import com.cartera.service.PrefsService;
import lombok.RequiredArgsConstructor;
import org.springframework.security.core.annotation.AuthenticationPrincipal;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PatchMapping;
import org.springframework.web.bind.annotation.RequestBody;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;
import tools.jackson.databind.JsonNode;

/** Preferencias de uso de la interfaz, compartidas entre los dispositivos de la cuenta. */
@RestController
@RequestMapping("/api/prefs")
@RequiredArgsConstructor
public class PrefsController {

    private final PrefsService prefs;

    @GetMapping
    public JsonNode get(@AuthenticationPrincipal CurrentUser user) {
        return prefs.get(user.id());
    }

    /** Solo las claves que cambian; un {@code null} borra la clave. */
    @PatchMapping(consumes = {"application/json", "application/merge-patch+json"})
    public JsonNode update(@AuthenticationPrincipal CurrentUser user, @RequestBody JsonNode patch) {
        return prefs.update(user.id(), patch);
    }
}
