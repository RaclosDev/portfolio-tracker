package com.cartera.repository;

import com.cartera.model.WatchItem;
import jakarta.persistence.LockModeType;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Lock;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;

import java.util.List;
import java.util.Optional;
import java.util.UUID;

public interface WatchItemRepository extends JpaRepository<WatchItem, Long> {

    @Query("select i from WatchItem i join fetch i.list l where i.id = :id and l.userId = :userId")
    Optional<WatchItem> findOwned(Long id, UUID userId);

    /**
     * Para cambiarlo: bloquea la fila hasta el final de la transacción. Un cambio parcial se aplica sobre lo que hay y
     * se escriben todas las columnas; sin bloqueo, dos a la vez partían de lo mismo y el segundo deshacía el primero.
     * Con una subconsulta y no con {@code i.list.userId}, para no bloquear también la lista.
     */
    @Lock(LockModeType.PESSIMISTIC_WRITE)
    @Query("select i from WatchItem i where i.id = :id and i.list.id in (select l.id from WatchList l where l.userId = :userId)")
    Optional<WatchItem> lockOwned(Long id, UUID userId);

    /** Los valores de una lista, bloqueados como en {@link #lockOwned} (importar un fichero sobre los que ya hay). */
    @Lock(LockModeType.PESSIMISTIC_WRITE)
    @Query("select i from WatchItem i where i.list.id = :listId order by i.id")
    List<WatchItem> lockByList(Long listId);

    List<WatchItem> findByListIdOrderByPositionAscIdAsc(Long listId);

    /** Todos los valores de todas las listas del usuario en una consulta (para agruparlos por lista en memoria). */
    @Query("select i from WatchItem i where i.list.userId = :userId order by i.position, i.id")
    List<WatchItem> findAllByUser(UUID userId);

    @Query("select coalesce(max(i.position), 0) from WatchItem i where i.list.id = :listId")
    int maxPosition(Long listId);

    @Query("select count(i) from WatchItem i where i.list.userId = :userId")
    long countByUser(UUID userId);

    @Query("select count(i) from WatchItem i where i.list.id = :listId")
    long countByList(Long listId);

    /** Pone el ISIN encontrado después del alta, solo si nadie lo ha rellenado ni ha cambiado la cotización entretanto. */
    @Modifying
    @Query("update WatchItem i set i.isin = :isin where i.id = :id and i.isin is null and i.symbol = :symbol")
    int fillIsin(Long id, String symbol, String isin);

    /** El ISIN que estrena un valor tras un split, en todas las listas del usuario. */
    @Modifying
    @Query("update WatchItem i set i.isin = :now where i.symbol = :symbol and i.isin = :old "
            + "and i.list.id in (select l.id from WatchList l where l.userId = :userId)")
    int renewIsin(UUID userId, String symbol, String old, String now);
}
