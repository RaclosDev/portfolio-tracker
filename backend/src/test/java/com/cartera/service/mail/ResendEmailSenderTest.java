package com.cartera.service.mail;

import org.junit.jupiter.api.Test;
import tools.jackson.databind.JsonNode;
import tools.jackson.databind.json.JsonMapper;

import java.net.http.HttpClient;

import static org.assertj.core.api.Assertions.assertThat;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.verifyNoInteractions;

/** Sin clave no se llama a Resend; con ella, el cuerpo lleva remitente, destinatario y las dos versiones del texto. */
class ResendEmailSenderTest {

    private final EmailSender.Email email = new EmailSender.Email("ana@test.invalid", "Asunto", "Texto \"citado\"", "<p>Hola</p>");

    @Test
    void withoutKeyNothingIsSent() {
        HttpClient client = mock(HttpClient.class);
        ResendEmailSender sender = new ResendEmailSender("  ", "Portfolio Tracker <no-reply@raclos.es>", false, client);
        assertThat(sender.enabled()).isFalse();
        sender.send(email);
        verifyNoInteractions(client);
    }

    @Test
    void bodyIsValidJson() {
        ResendEmailSender sender = new ResendEmailSender("re_test", "Portfolio Tracker <no-reply@raclos.es>", false,
                mock(HttpClient.class));
        assertThat(sender.enabled()).isTrue();
        JsonNode body = JsonMapper.builder().build().readTree(sender.body(email));
        assertThat(body.get("from").asString()).isEqualTo("Portfolio Tracker <no-reply@raclos.es>");
        assertThat(body.get("to").get(0).asString()).isEqualTo("ana@test.invalid");
        assertThat(body.get("subject").asString()).isEqualTo("Asunto");
        assertThat(body.get("text").asString()).isEqualTo("Texto \"citado\"");
        assertThat(body.get("html").asString()).isEqualTo("<p>Hola</p>");
    }
}
