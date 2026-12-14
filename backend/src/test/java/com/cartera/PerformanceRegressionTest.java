package com.cartera;

import com.cartera.repository.OperationRepository;
import com.cartera.service.market.composition.IsinLookup;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.testcontainers.service.connection.ServiceConnection;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.http.HttpHeaders;
import org.springframework.http.MediaType;
import org.springframework.test.context.TestPropertySource;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.context.bean.override.mockito.MockitoSpyBean;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Testcontainers;
import tools.jackson.databind.json.JsonMapper;

import java.util.UUID;

import static org.mockito.ArgumentMatchers.any;
import static org.mockito.Mockito.clearInvocations;
import static org.mockito.Mockito.never;
import static org.mockito.Mockito.times;
import static org.mockito.Mockito.verify;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.header;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/** Lo que arregló la auditoría de rendimiento de diciembre de 2026: cada test protege un arreglo. */
@SpringBootTest
@AutoConfigureMockMvc
@TestPropertySource(properties = {
        "app.jwt.secret=integration-test-secret-0123456789-abcdefghijklmnop",
        "app.owner.email=",
        "app.rate-limiting.enabled=false",
        "app.alerts.scheduler-enabled=false"})
@Testcontainers(disabledWithoutDocker = true)
class PerformanceRegressionTest {

    private static final String ORIGIN = "http://localhost:5173";
    private static final String PASSWORD = "una-contraseña-de-prueba-larga";

    @ServiceConnection
    static final PostgreSQLContainer<?> POSTGRES = SharedPostgres.get();

    @MockitoBean private IsinLookup isins;
    @MockitoSpyBean private OperationRepository operations;

    @Autowired private MockMvc mvc;
    @Autowired private JsonMapper json;

    /** El sondeo de precios de la cartera no relee todas las operaciones cada vez; sí tras cambiar algo. */
    @Test
    void portfolioQuotesDoNotReloadOperationsOnEveryPoll() throws Exception {
        String token = register("sondeo-" + UUID.randomUUID() + "@test.invalid");
        mvc.perform(auth(post("/api/operations"), token).contentType(MediaType.APPLICATION_JSON).content(buy("2026-01-05")))
                .andExpect(status().isCreated());

        mvc.perform(auth(get("/api/portfolio/quotes"), token)).andExpect(status().isOk());
        clearInvocations(operations);
        mvc.perform(auth(get("/api/portfolio/quotes"), token)).andExpect(status().isOk());
        mvc.perform(auth(get("/api/portfolio/quotes"), token)).andExpect(status().isOk());
        verify(operations, never()).findAllOrdered(any());

        // Un cambio del usuario descarta lo guardado: el siguiente sondeo vuelve a leer, una sola vez.
        mvc.perform(auth(post("/api/operations"), token).contentType(MediaType.APPLICATION_JSON).content(buy("2026-01-06")))
                .andExpect(status().isCreated());
        clearInvocations(operations);
        mvc.perform(auth(get("/api/portfolio/quotes"), token)).andExpect(status().isOk());
        mvc.perform(auth(get("/api/portfolio/quotes"), token)).andExpect(status().isOk());
        verify(operations, times(1)).findAllOrdered(any());
    }

    /** Cada respuesta de la API lleva un identificador con el que buscarla en el registro. */
    @Test
    void apiResponsesCarryARequestId() throws Exception {
        mvc.perform(get("/api/auth/config")).andExpect(status().isOk()).andExpect(header().exists("X-Request-Id"));
    }

    /** Un alta sin «operation» es un 400, no un error interno. */
    @Test
    void operationWithoutBodyIsABadRequest() throws Exception {
        String token = register("alta-" + UUID.randomUUID() + "@test.invalid");
        mvc.perform(auth(post("/api/operations"), token).contentType(MediaType.APPLICATION_JSON)
                        .content("{\"date\":\"2026-01-05\",\"ticker\":\"SIN\"}"))
                .andExpect(status().isBadRequest());
    }

    /** Sin símbolo de cotización: la prueba no sale a las fuentes de mercado. */
    private static String buy(String date) {
        return "{\"operation\":{\"date\":\"" + date + "\",\"ticker\":\"PRUEBA\",\"type\":\"buy\",\"shares\":1,\"price\":10,"
                + "\"fees\":0,\"amountEur\":10}}";
    }

    private String register(String email) throws Exception {
        String res = mvc.perform(post("/api/auth/password/register").header(HttpHeaders.ORIGIN, ORIGIN)
                        .contentType(MediaType.APPLICATION_JSON)
                        .content("{\"email\":\"" + email + "\",\"password\":\"" + PASSWORD + "\"}"))
                .andExpect(status().isCreated()).andReturn().getResponse().getContentAsString();
        return json.readTree(res).get("accessToken").asString();
    }

    private static MockHttpServletRequestBuilder auth(MockHttpServletRequestBuilder req, String token) {
        return req.header(HttpHeaders.AUTHORIZATION, "Bearer " + token).header(HttpHeaders.ORIGIN, ORIGIN);
    }
}
