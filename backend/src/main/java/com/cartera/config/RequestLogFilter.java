package com.cartera.config;

import jakarta.servlet.FilterChain;
import jakarta.servlet.ServletException;
import jakarta.servlet.http.HttpServletRequest;
import jakarta.servlet.http.HttpServletResponse;
import lombok.extern.slf4j.Slf4j;
import org.slf4j.MDC;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.core.Ordered;
import org.springframework.core.annotation.Order;
import org.springframework.stereotype.Component;
import org.springframework.web.filter.OncePerRequestFilter;
import org.springframework.web.servlet.HandlerMapping;

import java.io.IOException;
import java.util.UUID;

/**
 * Identificador y duración de cada petición a la API. El identificador va en el registro ({@code requestId}) y en la
 * cabecera {@code X-Request-Id} de la respuesta, para poder seguir una petición concreta. Las que tardan más que
 * {@code app.slow-request-ms} dejan una línea con la ruta (el patrón, sin identificadores ni símbolos), el estado y
 * lo que tardaron: antes, una petición de minuto y medio no dejaba rastro.
 */
@Component
@Order(Ordered.HIGHEST_PRECEDENCE + 1)
@Slf4j
public class RequestLogFilter extends OncePerRequestFilter {

    static final String HEADER = "X-Request-Id";
    static final String MDC_REQUEST_ID = "requestId";

    private final long slowMs;

    public RequestLogFilter(@Value("${app.slow-request-ms:1500}") long slowMs) {
        this.slowMs = slowMs;
    }

    @Override
    protected boolean shouldNotFilter(HttpServletRequest request) {
        return !request.getRequestURI().startsWith("/api/");
    }

    @Override
    protected void doFilterInternal(HttpServletRequest request, HttpServletResponse response, FilterChain chain)
            throws ServletException, IOException {
        String id = UUID.randomUUID().toString().substring(0, 8);
        long start = System.nanoTime();
        MDC.put(MDC_REQUEST_ID, id);
        response.setHeader(HEADER, id);
        try {
            chain.doFilter(request, response);
        } finally {
            long ms = (System.nanoTime() - start) / 1_000_000;
            if (ms >= slowMs) {
                log.warn("Petición lenta: {} {} → {} en {} ms", request.getMethod(), route(request), response.getStatus(), ms);
            } else if (log.isDebugEnabled()) {
                log.debug("{} {} → {} en {} ms", request.getMethod(), route(request), response.getStatus(), ms);
            }
            MDC.remove(MDC_REQUEST_ID);
        }
    }

    /** El patrón de la ruta ({@code /api/items/{id}}); sin él (404, filtros que cortan antes), no se apunta la URL. */
    private static String route(HttpServletRequest request) {
        Object pattern = request.getAttribute(HandlerMapping.BEST_MATCHING_PATTERN_ATTRIBUTE);
        return pattern != null ? pattern.toString() : "(sin ruta)";
    }
}
