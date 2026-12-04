package com.cartera.controller;

import com.cartera.service.market.CompanyLogoService;
import com.cartera.util.Isin;
import lombok.RequiredArgsConstructor;
import lombok.extern.slf4j.Slf4j;
import org.springframework.http.CacheControl;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.http.ResponseEntity;
import org.springframework.util.DigestUtils;
import org.springframework.web.bind.annotation.GetMapping;
import org.springframework.web.bind.annotation.PathVariable;
import org.springframework.web.bind.annotation.RequestMapping;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.context.request.WebRequest;

import java.nio.charset.StandardCharsets;
import java.time.Duration;

/**
 * Logo de un valor por su ISIN, en SVG y servido desde nuestra base de datos (se descarga de Financial Hub solo
 * la primera vez). Sin sesión, porque lo pide una etiqueta {@code <img>}; solo dice qué logo tiene un ISIN público.
 */
@Slf4j
@RestController
@RequestMapping("/api/public/logo")
@RequiredArgsConstructor
public class PublicLogoController {

    static final MediaType SVG = MediaType.valueOf("image/svg+xml");

    private final CompanyLogoService logos;

    @GetMapping("/{isin}")
    public ResponseEntity<String> logo(@PathVariable String isin, WebRequest request) {
        if (!Isin.isIsin(isin)) return ResponseEntity.notFound().build();
        String svg;
        try {
            svg = logos.svg(isin);
        } catch (RuntimeException e) {
            log.debug("Logo de {} no disponible: {}", isin, e.getMessage());
            // Fallo pasajero (límite de la API): el navegador lo reintenta pronto.
            return ResponseEntity.status(HttpStatus.SERVICE_UNAVAILABLE).cacheControl(CacheControl.noStore()).build();
        }
        if (svg == null) {
            return ResponseEntity.notFound().cacheControl(CacheControl.maxAge(Duration.ofDays(1)).cachePublic()).build();
        }
        // El navegador lo guarda una semana y, pasada, lo revalida con la ETag (304 sin cuerpo si no ha cambiado).
        String etag = '"' + DigestUtils.md5DigestAsHex(svg.getBytes(StandardCharsets.UTF_8)) + '"';
        CacheControl cache = CacheControl.maxAge(Duration.ofDays(7)).cachePublic().staleWhileRevalidate(Duration.ofDays(30));
        if (request.checkNotModified(etag)) {
            return ResponseEntity.status(HttpStatus.NOT_MODIFIED).eTag(etag).cacheControl(cache).build();
        }
        // nosniff y la CSP sin scripts los pone SecurityConfig a todas las respuestas.
        return ResponseEntity.ok().contentType(SVG).eTag(etag).cacheControl(cache).body(svg);
    }
}
