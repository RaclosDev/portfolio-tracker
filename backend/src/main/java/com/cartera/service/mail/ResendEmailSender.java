package com.cartera.service.mail;

import lombok.extern.slf4j.Slf4j;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.beans.factory.annotation.Value;
import org.springframework.stereotype.Component;
import tools.jackson.databind.json.JsonMapper;

import java.net.URI;
import java.net.http.HttpClient;
import java.net.http.HttpRequest;
import java.net.http.HttpResponse;
import java.nio.charset.StandardCharsets;
import java.time.Duration;
import java.util.List;
import java.util.Map;

/**
 * Envía los correos con la API HTTP de Resend (https://resend.com). Sin {@code RESEND_API_KEY} no manda nada y
 * solo lo registra; con {@code app.mail.log-unsent} (en local, nunca en producción) registra además el texto del
 * correo, para poder seguir el enlace sin proveedor.
 */
@Component
@Slf4j
public class ResendEmailSender implements EmailSender {

    private static final URI ENDPOINT = URI.create("https://api.resend.com/emails");

    private final String apiKey;
    private final String from;
    private final boolean logUnsent;
    private final HttpClient client;
    private final JsonMapper mapper = JsonMapper.builder().build();

    @Autowired
    public ResendEmailSender(@Value("${app.mail.resend-api-key:}") String apiKey,
                             @Value("${app.mail.from:Portfolio Tracker <no-reply@raclos.es>}") String from,
                             @Value("${app.mail.log-unsent:false}") boolean logUnsent) {
        this(apiKey, from, logUnsent, HttpClient.newBuilder().connectTimeout(Duration.ofSeconds(5)).build());
    }

    ResendEmailSender(String apiKey, String from, boolean logUnsent, HttpClient client) {
        this.apiKey = apiKey == null ? "" : apiKey.trim();
        this.from = from;
        this.logUnsent = logUnsent;
        this.client = client;
    }

    @Override
    public boolean enabled() {
        return !apiKey.isEmpty();
    }

    @Override
    public void send(Email email) {
        if (!enabled()) {
            if (logUnsent) {
                log.info("Sin RESEND_API_KEY: correo «{}» sin enviar:\n{}", email.subject(), email.text());
            } else {
                log.warn("Sin RESEND_API_KEY: no se manda el correo «{}».", email.subject());
            }
            return;
        }
        HttpRequest request = HttpRequest.newBuilder(ENDPOINT)
                .timeout(Duration.ofSeconds(10))
                .header("Authorization", "Bearer " + apiKey)
                .header("Content-Type", "application/json; charset=utf-8")
                .POST(HttpRequest.BodyPublishers.ofString(body(email), StandardCharsets.UTF_8))
                .build();
        client.sendAsync(request, HttpResponse.BodyHandlers.discarding()).whenComplete((response, error) -> {
            if (error != null) {
                log.warn("No se pudo mandar el correo «{}»: {}", email.subject(), error.getClass().getSimpleName());
            } else if (response.statusCode() / 100 != 2) {
                log.warn("Resend rechazó el correo «{}»: HTTP {}", email.subject(), response.statusCode());
            }
        });
    }

    String body(Email email) {
        return mapper.writeValueAsString(Map.of(
                "from", from,
                "to", List.of(email.to()),
                "subject", email.subject(),
                "text", email.text(),
                "html", email.html()));
    }
}
