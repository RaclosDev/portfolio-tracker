package com.cartera.exception;

import org.apache.catalina.connector.ClientAbortException;
import org.hibernate.exception.ConstraintViolationException;
import org.junit.jupiter.api.Test;
import org.springframework.dao.DataIntegrityViolationException;
import org.springframework.http.HttpStatus;
import org.springframework.http.converter.HttpMessageNotWritableException;
import org.springframework.web.context.request.async.AsyncRequestNotUsableException;

import java.io.IOException;
import java.sql.SQLException;

import static org.assertj.core.api.Assertions.assertThat;

class GlobalExceptionHandlerTest {

    private final GlobalExceptionHandler handler = new GlobalExceptionHandler();

    /** Las dos formas en que llegó el 12/12/2026 (las dos acabaron en Sentry como «Error no controlado»). */
    @Test
    void queElClienteCorteLaConexionNoEsUnErrorInterno() {
        var brokenPipe = new IOException("Broken pipe");
        var whileStreaming = new AsyncRequestNotUsableException("ServletOutputStream failed to write: " + brokenPipe, brokenPipe);
        var whileWritingJson = new HttpMessageNotWritableException("Could not write JSON: ServletOutputStream failed to write",
                new ClientAbortException(brokenPipe));

        assertThat(handler.unexpected(whileStreaming)).isNull();
        assertThat(handler.unexpected(whileWritingJson)).isNull();
        assertThat(GlobalExceptionHandler.clientGone(new IOException("Connection reset by peer"))).isTrue();
    }

    /** El mensaje de PostgreSQL lleva el correo de quien chocó: al registro va la restricción, no la fila. */
    @Test
    void unChoqueDeRestriccionNoRegistraLosValoresDeLaFila() {
        var postgres = new SQLException("ERROR: duplicate key value violates unique constraint \"users_email_key\"\n"
                + "  Detail: Key (email)=(ana@ejemplo.com) already exists.");
        var hibernate = new ConstraintViolationException("could not execute statement [" + postgres.getMessage() + "]",
                postgres, "users_email_key");
        var spring = new DataIntegrityViolationException(hibernate.getMessage(), hibernate);

        String logged = GlobalExceptionHandler.describeConflict(spring);

        assertThat(logged).doesNotContain("ana@ejemplo.com").contains("users_email_key");
        assertThat(GlobalExceptionHandler.describeConflict(new DataIntegrityViolationException("Key (email)=(ana@ejemplo.com)")))
                .isEqualTo("DataIntegrityViolationException");
        assertThat(handler.conflict(spring).getStatusCode()).isEqualTo(HttpStatus.CONFLICT);
    }

    @Test
    void unErrorDeVerdadSigueSiendoUn500() {
        var response = handler.unexpected(new IllegalStateException("algo roto", new IOException("disco lleno")));
        assertThat(response.getStatusCode()).isEqualTo(HttpStatus.INTERNAL_SERVER_ERROR);
        assertThat(GlobalExceptionHandler.clientGone(new IOException("disco lleno"))).isFalse();
    }
}
