package com.cartera.repository;

import com.cartera.model.ChartDrawings;
import org.springframework.data.jpa.repository.JpaRepository;
import org.springframework.data.jpa.repository.Modifying;
import org.springframework.data.jpa.repository.Query;
import org.springframework.data.repository.query.Param;

import java.util.Collection;
import java.util.List;
import java.util.UUID;

public interface ChartDrawingsRepository extends JpaRepository<ChartDrawings, ChartDrawings.Key> {

    /** Todos los dibujos de la cuenta, para la copia de seguridad. */
    List<ChartDrawings> findByUserIdOrderBySymbol(UUID userId);

    @Modifying
    @Query("delete from ChartDrawings d where d.userId = :userId")
    int deleteByUser(@Param("userId") UUID userId);

    /** Restaurar una copia: fuera los dibujos de los valores que la copia no trae. */
    @Modifying
    @Query("delete from ChartDrawings d where d.userId = :userId and d.symbol not in :symbols")
    int deleteByUserExcept(@Param("userId") UUID userId, @Param("symbols") Collection<String> symbols);
}
