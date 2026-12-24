package com.cartera;

import com.cartera.dto.ItemRequest;
import com.cartera.exception.ApiException;
import com.cartera.service.market.composition.IsinLookup;
import com.cartera.service.watchlist.WatchItemService;
import org.junit.jupiter.api.BeforeEach;
import org.junit.jupiter.api.Test;
import org.springframework.beans.factory.annotation.Autowired;
import org.springframework.boot.test.context.SpringBootTest;
import org.springframework.boot.testcontainers.service.connection.ServiceConnection;
import org.springframework.boot.webmvc.test.autoconfigure.AutoConfigureMockMvc;
import org.springframework.jdbc.core.JdbcTemplate;
import org.springframework.test.context.TestPropertySource;
import org.springframework.test.context.bean.override.mockito.MockitoBean;
import org.springframework.transaction.PlatformTransactionManager;
import org.springframework.transaction.support.TransactionTemplate;
import org.testcontainers.containers.PostgreSQLContainer;
import org.testcontainers.junit.jupiter.Testcontainers;
import tools.jackson.databind.json.JsonMapper;
import tools.jackson.databind.node.ObjectNode;

import java.util.List;
import java.util.UUID;
import java.util.concurrent.CompletableFuture;
import java.util.concurrent.CountDownLatch;
import java.util.concurrent.TimeUnit;
import java.util.concurrent.TimeoutException;

import static org.assertj.core.api.Assertions.assertThat;
import static org.assertj.core.api.Assertions.assertThatThrownBy;

/**
 * Auditoría del 21-dic, P3-3: dos cambios a la vez de campos distintos del mismo valor vigilado (la tabla en una pestaña
 * y la ficha en otra). El segundo empieza con el primero sin confirmar y tiene que partir de lo que deja, no de antes.
 */
@SpringBootTest
@AutoConfigureMockMvc
@TestPropertySource(properties = {
        "app.jwt.secret=integration-test-secret-0123456789-abcdefghijklmnop",
        "app.owner.email=",
        "app.rate-limiting.enabled=false",
        "app.alerts.scheduler-enabled=false"})
@Testcontainers(disabledWithoutDocker = true)
class WatchItemConcurrencyTest {

    @ServiceConnection
    static final PostgreSQLContainer<?> POSTGRES = SharedPostgres.get();

    @MockitoBean private IsinLookup isins;

    @Autowired private WatchItemService items;
    @Autowired private JsonMapper json;
    @Autowired private JdbcTemplate jdbc;
    @Autowired private PlatformTransactionManager transactions;

    private final UUID user = UUID.randomUUID();
    private Long list;
    private Long item;

    @BeforeEach
    void createItem() {
        jdbc.update("insert into cartera.users (id, email) values (?, ?)", user, user + "@test.invalid");
        list = jdbc.queryForObject("insert into cartera.watch_lists (user_id, name) values (?, 'Bancos') returning id", Long.class, user);
        item = jdbc.queryForObject("insert into cartera.watch_items (list_id, symbol, buy_prices) values (?, 'SAN.MC', '{1}') returning id",
                Long.class, list);
    }

    @Test
    void twoPatchesOfDifferentFieldsKeepBoth() throws Exception {
        whileUncommitted(() -> items.update(user, item, patch("{\"buyPrices\":[3,2],\"notes\":\"nota\"}")),
                () -> items.update(user, item, patch("{\"sellPrices\":[9,10],\"orderActive\":true,\"orderPrice\":4}")));
        assertBothKept();
    }

    @Test
    void importingAFileKeepsAPatchInProgress() throws Exception {
        whileUncommitted(() -> items.update(user, item, patch("{\"buyPrices\":[3,2],\"notes\":\"nota\"}")),
                () -> items.importRows(user, list, List.of(patch("{\"symbol\":\"SAN.MC\",\"sellPrices\":[9,10],\"orderActive\":true,\"orderPrice\":4}"))));
        assertBothKept();
    }

    /** Ronda 2, 151: decía «ya está en la lista» y el valor no se había guardado. */
    @Test
    void addingWhileTheListIsDeletedSaysTheListIsGone() {
        assertThatThrownBy(() -> whileUncommitted(() -> jdbc.update("delete from cartera.watch_lists where id = ?", list),
                () -> items.create(user, json.convertValue(patch("{\"listId\":" + list + ",\"symbol\":\"BBVA.MC\"}"), ItemRequest.class))))
                .hasRootCauseInstanceOf(ApiException.class).hasRootCauseMessage("Lista no encontrada.");
    }

    private void assertBothKept() {
        assertThat(jdbc.queryForObject("""
                select concat_ws('|', buy_prices::text, sell_prices::text, notes, order_price::text)
                from cartera.watch_items where id = ?""", String.class, item)).isEqualTo("{3,2}|{9,10}|nota|4");
    }

    /** {@code second} empieza con {@code first} hecho pero sin confirmar, y tiene que esperar a que confirme. */
    private void whileUncommitted(Runnable first, Runnable second) throws Exception {
        CountDownLatch done = new CountDownLatch(1);
        CountDownLatch commit = new CountDownLatch(1);
        CompletableFuture<Void> a = CompletableFuture.runAsync(() -> new TransactionTemplate(transactions).executeWithoutResult(s -> {
            first.run();
            done.countDown();
            try {
                assertThat(commit.await(20, TimeUnit.SECONDS)).isTrue();
            } catch (InterruptedException e) {
                Thread.currentThread().interrupt();
                throw new IllegalStateException(e);
            }
        }));
        assertThat(done.await(10, TimeUnit.SECONDS)).isTrue();
        CompletableFuture<Void> b = CompletableFuture.runAsync(second);
        assertThatThrownBy(() -> b.get(700, TimeUnit.MILLISECONDS)).isInstanceOf(TimeoutException.class);
        commit.countDown();
        a.get(10, TimeUnit.SECONDS);
        b.get(10, TimeUnit.SECONDS);
    }

    private ObjectNode patch(String text) {
        return (ObjectNode) json.readTree(text);
    }
}
