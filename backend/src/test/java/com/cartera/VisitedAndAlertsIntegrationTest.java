package com.cartera;

import com.cartera.dto.ItemResponse;
import com.cartera.dto.Settings;
import com.cartera.dto.WatchlistView.Row;
import com.cartera.dto.market.Quote;
import com.cartera.exception.ApiException;
import com.cartera.model.PushSubscription;
import com.cartera.repository.PushSubscriptionRepository;
import com.cartera.service.alerts.AlertService;
import com.cartera.service.alerts.FcmSender;
import com.cartera.service.alerts.NativePushProbeService;
import com.cartera.service.market.composition.IsinLookup;
import com.cartera.service.watchlist.Metrics;
import org.junit.jupiter.api.Test;
import org.springframework.aop.support.AopUtils;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.testcontainers.service.connection.ServiceConnection;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.http.HttpHeaders;
import org.springframework.http.HttpStatus;
import org.springframework.http.MediaType;
import org.springframework.test.context.TestPropertySource;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.test.web.servlet.MockMvc;
import org.springframework.test.web.servlet.ResultActions;
import org.springframework.test.web.servlet.request.MockHttpServletRequestBuilder;
import org.springframework.transaction.support.TransactionSynchronizationManager;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Testcontainers;
import tools.jackson.databind.json.JsonMapper;

import java.time.Instant;
import java.time.LocalDate;
import java.util.List;
import java.util.UUID;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;
import static org.mockito.ArgumentMatchers.any;
import static org.mockito.ArgumentMatchers.anyInt;
import static org.mockito.ArgumentMatchers.anyString;
import static org.mockito.Mockito.mock;
import static org.mockito.Mockito.when;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.delete;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.get;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.patch;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.post;
import static org.springframework.test.web.servlet.request.MockMvcRequestBuilders.put;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.jsonPath;
import static org.springframework.test.web.servlet.result.MockMvcResultMatchers.status;

/**
 * «Visitados» y el historial de avisos con la cadena de seguridad y Postgres reales. La configuración es la de
 * {@link ApiIntegrationTest} para compartir su contexto (arrancar otro cuesta segundos en cada ejecución).
 */
@SpringBootTest
@AutoConfigureMockMvc
@TestPropertySource(properties = {
        "app.jwt.secret=integration-test-secret-0123456789-abcdefghijklmnop",
        "app.owner.email=",
        "app.rate-limiting.enabled=false",
        "app.alerts.scheduler-enabled=false"})
@Testcontainers(disabledWithoutDocker = true)
class VisitedAndAlertsIntegrationTest {

    private static final String ORIGIN = "http://localhost:5173";
    private static final String PASSWORD = "una-contraseña-de-prueba-larga";

    @ServiceConnection
    static final PostgreSQLContainer<?> POSTGRES = SharedPostgres.get();

    @MockitoBean private IsinLookup isins;

    @Autowired private MockMvc mvc;
    @Autowired private JsonMapper json;
    @Autowired private AlertService alerts;
    @Autowired private PushSubscriptionRepository devices;
    @Autowired private NativePushProbeService probes;

    @Test
    void visitadosSonDeCadaUnoYElUltimoVaPrimero() throws Exception {
        String ana = register();
        String luis = register();

        // Vacía: la vista con precios no sale a ninguna fuente.
        mvc.perform(auth(get("/api/visited/watchlist"), ana)).andExpect(status().isOk());
        mvc.perform(auth(get("/api/visited/watchlist?force=no"), ana)).andExpect(status().isBadRequest());

        visit(ana, "{\"symbol\":\" san.mc \",\"name\":\"Santander\",\"exchange\":\"BME\",\"type\":\"EQUITY\",\"isin\":\"ES0113900J37\"}");
        // Un nombre que no cabe se descarta en vez de rechazar la visita; el ISIN de antes se conserva.
        visit(ana, "{\"symbol\":\"IBE.MC\",\"name\":\"" + "x".repeat(250) + "\"}");
        mvc.perform(auth(post("/api/visited"), ana).contentType(MediaType.APPLICATION_JSON)
                        .content("{\"symbol\":\"SAN.MC\",\"name\":\"Banco Santander\"}"))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$[0].symbol").value("SAN.MC"))
                .andExpect(jsonPath("$[0].name").value("Banco Santander"))
                .andExpect(jsonPath("$[0].isin").value("ES0113900J37"))
                .andExpect(jsonPath("$[1].symbol").value("IBE.MC"))
                .andExpect(jsonPath("$[1].name").value(""));

        mvc.perform(auth(get("/api/visited"), luis)).andExpect(status().isOk()).andExpect(jsonPath("$.length()").value(0));
        mvc.perform(auth(delete("/api/visited/san.mc"), luis)).andExpect(status().isOk());
        mvc.perform(auth(get("/api/visited"), ana)).andExpect(status().isOk()).andExpect(jsonPath("$.length()").value(2));

        mvc.perform(auth(delete("/api/visited/san.mc"), ana)).andExpect(status().isOk())
                .andExpect(jsonPath("$.length()").value(1)).andExpect(jsonPath("$[0].symbol").value("IBE.MC"));
    }

    @Test
    void visitaNoValidaYSinSesion() throws Exception {
        String ana = register();
        mvc.perform(auth(post("/api/visited"), ana).contentType(MediaType.APPLICATION_JSON).content("{\"symbol\":\"\"}"))
                .andExpect(status().isBadRequest());
        mvc.perform(auth(post("/api/visited"), ana).contentType(MediaType.APPLICATION_JSON)
                .content("{\"symbol\":\"SAN.MC\",\"isin\":\"NO-ES-ISIN\"}")).andExpect(status().isBadRequest());
        mvc.perform(get("/api/visited")).andExpect(status().isUnauthorized());
    }

    @Test
    void avisosYOrdenesTocadasDeUnaCuentaNueva() throws Exception {
        String ana = register();
        mvc.perform(auth(get("/api/alerts"), ana)).andExpect(status().isOk()).andExpect(jsonPath("$.length()").value(0));
        // «Comprobar ahora» sin valores: ningún aviso y sin salir a las fuentes.
        mvc.perform(auth(post("/api/alerts/check"), ana)).andExpect(status().isOk()).andExpect(jsonPath("$.alerts").value(0));
        mvc.perform(auth(get("/api/orders/touched"), ana)).andExpect(status().isOk()).andExpect(jsonPath("$.length()").value(0));
        mvc.perform(auth(post("/api/orders/touched/check"), ana)).andExpect(status().isOk()).andExpect(jsonPath("$.length()").value(0));
        mvc.perform(auth(delete("/api/orders/touched/12345"), ana)).andExpect(status().isNoContent());
        for (String bad : new String[]{"0", "-3", "abc", "99999999999999999999"}) {
            mvc.perform(auth(delete("/api/orders/touched/" + bad), ana)).andExpect(status().isBadRequest());
        }
        mvc.perform(get("/api/alerts")).andExpect(status().isUnauthorized());
        mvc.perform(post("/api/alerts/check").header(HttpHeaders.ORIGIN, ORIGIN)).andExpect(status().isUnauthorized());
    }

    /** Una orden de venta de principio a fin: se toca al subir, se ve en la lista de tocadas y se va al cerrarla. */
    @Test
    void ordenDeVentaTocadaHastaQueSeCierra() throws Exception {
        String ana = register();
        String luis = register();
        UUID userId = UUID.fromString(json.readTree(body(get("/api/users/me"), ana)).get("id").asString());
        long list = json.readTree(body(postJson("/api/lists", "{\"name\":\"En cartera\"}"), ana)).get("id").asLong();
        String created = body(postJson("/api/items", "{\"listId\":" + list + ",\"symbol\":\"SAN.MC\",\"name\":\"Santander\","
                + "\"isin\":\"ES0113900J37\",\"buyPrices\":[],\"sellPrices\":[12,14],\"sellOrderActive\":true,\"sellOrderPrice\":12}"), ana);
        ItemResponse item = json.readValue(created, ItemResponse.class);

        // La cartera busca aquí los precios de venta: salen los de todas las listas propias y de nadie más.
        mvc.perform(auth(get("/api/items"), ana)).andExpect(status().isOk())
                .andExpect(jsonPath("$.length()").value(1))
                .andExpect(jsonPath("$[0].symbol").value("SAN.MC"))
                .andExpect(jsonPath("$[0].sellPrices[1]").value(14));
        mvc.perform(auth(get("/api/items"), luis)).andExpect(status().isOk()).andExpect(jsonPath("$.length()").value(0));

        alerts.recordTouched(userId, List.of(row(item, 11.9)), Instant.now());
        mvc.perform(auth(get("/api/orders/touched"), ana)).andExpect(jsonPath("$.length()").value(0));
        // Dos vueltas con el precio en la orden: se apunta una vez.
        alerts.recordTouched(userId, List.of(row(item, 12.1)), Instant.now());
        alerts.recordTouched(userId, List.of(row(item, 12.3)), Instant.now());
        mvc.perform(auth(get("/api/orders/touched"), ana)).andExpect(jsonPath("$.length()").value(1))
                .andExpect(jsonPath("$[0].side").value("sell"))
                .andExpect(jsonPath("$[0].orderPrice").value(12.0))
                .andExpect(jsonPath("$[0].price").value(12.1));
        // Descartar la compra del mismo valor no toca la venta.
        mvc.perform(auth(delete("/api/orders/touched/" + item.id() + "?side=buy"), ana)).andExpect(status().isNoContent());
        mvc.perform(auth(get("/api/orders/touched"), ana)).andExpect(jsonPath("$.length()").value(1));

        // Lo que hace la app al apuntar la venta: cierra la orden, la quita de las tocadas y sube los precios.
        mvc.perform(auth(patch("/api/items/" + item.id()), ana).contentType(MediaType.APPLICATION_JSON)
                        .content("{\"sellOrderActive\":false,\"sellOrderPrice\":null,\"sellOrderUntil\":null}"))
                .andExpect(status().isOk()).andExpect(jsonPath("$.sellPrices.length()").value(2));
        mvc.perform(auth(delete("/api/orders/touched/" + item.id() + "?side=sell"), ana)).andExpect(status().isNoContent());
        mvc.perform(auth(get("/api/orders/touched"), ana)).andExpect(jsonPath("$.length()").value(0));
        mvc.perform(auth(patch("/api/items/" + item.id()), ana).contentType(MediaType.APPLICATION_JSON)
                        .content("{\"sellPrices\":[14]}"))
                .andExpect(status().isOk()).andExpect(jsonPath("$.sellPrices[0]").value(14))
                .andExpect(jsonPath("$.sellPrices.length()").value(1));
    }

    /** Quien no ha tocado los avisos de venta sigue con los de la compra; después se apagan por separado. */
    @Test
    void losAvisosDeVentaSeApaganAparte() throws Exception {
        String ana = register();
        mvc.perform(auth(patch("/api/settings"), ana).contentType(MediaType.APPLICATION_JSON)
                        .content("{\"notifications\":{\"near\":false}}"))
                .andExpect(status().isOk()).andExpect(jsonPath("$.notifications.sellNear").doesNotExist());
        mvc.perform(auth(patch("/api/settings"), ana).contentType(MediaType.APPLICATION_JSON)
                        .content("{\"notifications\":{\"sellNear\":true,\"sellOrders\":false}}"))
                .andExpect(status().isOk());
        mvc.perform(auth(get("/api/settings"), ana)).andExpect(jsonPath("$.notifications.near").value(false))
                .andExpect(jsonPath("$.notifications.sellNear").value(true))
                .andExpect(jsonPath("$.notifications.orders").value(true))
                .andExpect(jsonPath("$.notifications.sellOrders").value(false));
    }

    /**
     * P2-18: preguntar a un móvil no abre transacción (la llamada a Firebase retendría una conexión), y aun así el que
     * ya no existe se borra.
     */
    @Test
    void preguntarAUnMovilNoRetieneUnaConexionYBorraElQueYaNoExiste() throws Exception {
        String ana = register();
        UUID userId = UUID.fromString(json.readTree(body(get("/api/users/me"), ana)).get("id").asString());
        String token = "dXk3:APA91bFakeTokenForTests_" + UUID.randomUUID();
        PushSubscription s = new PushSubscription();
        s.setUserId(userId);
        s.setEndpoint(FcmSender.endpointFor(token));
        s.setP256dh("fcm");
        s.setAuth("fcm");
        devices.save(s);
        FcmSender fcm = mock(FcmSender.class);
        when(fcm.isEnabled()).thenReturn(true);
        when(fcm.sendData(anyString(), any(), anyInt())).thenAnswer(i -> {
            assertThat(TransactionSynchronizationManager.isActualTransactionActive()).isFalse();
            return FcmSender.Result.GONE;
        });
        assertThatThrownBy(() -> new NativePushProbeService(devices, fcm).start(userId, token))
                .isInstanceOfSatisfying(ApiException.class, e -> assertThat(e.getStatus()).isEqualTo(HttpStatus.GONE));
        assertThat(devices.findByEndpoint(FcmSender.endpointFor(token))).isEmpty();
        assertThat(AopUtils.isAopProxy(probes)).as("sin @Transactional, Spring no envuelve el servicio").isFalse();
    }

    /** Dos dispositivos a la vez: cada uno cambia sus avisos de precio sin borrar los que ha creado el otro. */
    @Test
    void losAvisosDePrecioSeCambianDeUnoEnUno() throws Exception {
        String ana = register();
        putAlert(ana, "movil", 10).andExpect(status().isOk());
        putAlert(ana, "tableta", 20).andExpect(status().isOk());
        // Cambiar uno lo deja en su sitio; el id es el de la dirección, no el del cuerpo.
        mvc.perform(auth(put("/api/settings/price-alerts/movil"), ana).contentType(MediaType.APPLICATION_JSON)
                        .content(alert("tableta", 11)))
                .andExpect(status().isOk())
                .andExpect(jsonPath("$.priceAlerts.length()").value(2))
                .andExpect(jsonPath("$.priceAlerts[0].id").value("movil"))
                .andExpect(jsonPath("$.priceAlerts[0].price").value(11))
                .andExpect(jsonPath("$.priceAlerts[1].price").value(20));

        // Borrarlo dos veces (desde los dos) no es un error, y el otro sigue.
        for (int i = 0; i < 2; i++) {
            mvc.perform(auth(delete("/api/settings/price-alerts/movil"), ana)).andExpect(status().isOk())
                    .andExpect(jsonPath("$.priceAlerts.length()").value(1))
                    .andExpect(jsonPath("$.priceAlerts[0].id").value("tableta"));
        }
        // Un aviso no válido se rechaza y no estropea los guardados.
        putAlert(ana, "malo", 0).andExpect(status().isBadRequest());
        mvc.perform(auth(put("/api/settings/price-alerts/malo"), ana).contentType(MediaType.APPLICATION_JSON).content("[]"))
                .andExpect(status().isBadRequest());

        // Las versiones anteriores de la app mandan la lista entera, y sigue valiendo.
        mvc.perform(auth(patch("/api/settings"), ana).contentType(MediaType.APPLICATION_JSON)
                        .content("{\"priceAlerts\":[" + alert("viejo", 5) + "]}"))
                .andExpect(status().isOk()).andExpect(jsonPath("$.priceAlerts[0].id").value("viejo"));
        mvc.perform(auth(get("/api/settings"), register())).andExpect(jsonPath("$.priceAlerts.length()").value(0));
        mvc.perform(put("/api/settings/price-alerts/x").header(HttpHeaders.ORIGIN, ORIGIN)
                .contentType(MediaType.APPLICATION_JSON).content(alert("x", 1))).andExpect(status().isUnauthorized());
    }

    // --- ayudas ---

    private ResultActions putAlert(String token, String id, double price) throws Exception {
        return mvc.perform(auth(put("/api/settings/price-alerts/" + id), token).contentType(MediaType.APPLICATION_JSON)
                .content(alert(id, price)));
    }

    private static String alert(String id, double price) {
        return "{\"id\":\"" + id + "\",\"symbol\":\"SAN.MC\",\"name\":\"Santander\",\"op\":\"above\",\"price\":" + price + "}";
    }

    private static Row row(ItemResponse item, double price) {
        Quote quote = new Quote(item.symbol(), item.name(), "EUR", price, null, null, null, null, null, null, null, null,
                null, null, null, null, null, false, false);
        return new Row(item, quote, null, Metrics.compute(item, quote, null, 1d, Settings.DEFAULTS, LocalDate.now()));
    }

    private static MockHttpServletRequestBuilder postJson(String path, String body) {
        return post(path).contentType(MediaType.APPLICATION_JSON).content(body);
    }

    private String body(MockHttpServletRequestBuilder req, String token) throws Exception {
        return mvc.perform(auth(req, token)).andExpect(status().is2xxSuccessful()).andReturn().getResponse().getContentAsString();
    }

    private void visit(String token, String body) throws Exception {
        mvc.perform(auth(post("/api/visited"), token).contentType(MediaType.APPLICATION_JSON).content(body))
                .andExpect(status().isOk());
    }

    private String register() throws Exception {
        String email = "visitas-" + UUID.randomUUID() + "@test.invalid";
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
