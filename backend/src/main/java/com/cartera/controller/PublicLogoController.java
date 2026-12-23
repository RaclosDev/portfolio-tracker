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
import org.springframework.web.bind.annotation.RequestParam;
import org.springframework.web.bind.annotation.RestController;
import org.springframework.web.context.request.WebRequest;

import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.List;
import java.util.Map;

/**
 * Logo de un valor por su ISIN, en SVG y servido desde nuestra base de datos (se descarga de Financial Hub solo
 * la primera vez). Sin sesión, porque lo pide una etiqueta {@code <img>}; solo dice qué logo tiene un ISIN público.
 */
@Slf4j
@RestController
@RequestMapping("/api/public")
@RequiredArgsConstructor
public class PublicLogoController {

    static final MediaType SVG = MediaType.valueOf("image/svg+xml");

    /**
     * La CSP de esta respuesta, más estricta que la global: nada de scripts ni de recursos de fuera, y «sandbox» por
     * si alguien abre la dirección del logo directamente (ahí el SVG es un documento de nuestro dominio). Dentro de
     * una etiqueta {@code <img>}, que es como se usa, un SVG ya no ejecuta nada. El SVG viene de fuera y se filtra
     * con una lista de lo prohibido ({@code CompanyLogoService.safeSvg}), que puede dejarse algo: hasta ahora lo que
     * paraba un script era la CSP global, pensada para la aplicación (permite los scripts del propio dominio).
     * La cabecera global no pisa esta: solo se pone si la respuesta no trae ya una.
     */
    static final String CSP = "default-src 'none'; style-src 'unsafe-inline'; img-src data:; font-src data:; sandbox";

    private final CompanyLogoService logos;

    /** Los de una petición: los de una pantalla larga; el navegador pide los demás en otra. */
    static final int MAX_AT_ONCE = 60;

    /**
     * Los logos ya guardados de una lista de valores (ISIN → SVG, o null si no tiene), en una petición: con uno por fila,
     * abrir una lista eran decenas a la vez contra 0,1 CPU. Los que faltan en la respuesta se piden de uno en uno.
     */
    @GetMapping("/logos")
    public ResponseEntity<Map<String, String>> logos(@RequestParam List<String> isin) {
        if (isin.size() > MAX_AT_ONCE) return ResponseEntity.badRequest().build();
        return ResponseEntity.ok().cacheControl(CacheControl.noStore()).body(logos.saved(isin.stream().filter(Isin::isIsin).toList()));
    }

    @GetMapping("/logo/{isin}")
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
        // nosniff lo pone SecurityConfig a todas las respuestas.
        return ResponseEntity.ok().contentType(SVG).eTag(etag).cacheControl(cache)
                .header("Content-Security-Policy", CSP).body(svg);
    }
}
