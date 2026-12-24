package com.cartera.dto.backup;

import com.cartera.dto.portfolio.InstrumentResponse;
import tools.jackson.databind.node.ObjectNode;

import tools.jackson.databind.JsonNode;

import java.time.Instant;
import java.util.List;
import java.util.Map;

/** Formato de las copias de seguridad (el mismo fichero que se descarga y que se guarda en la base de datos). */
public final class BackupDtos {

    private BackupDtos() {
    }

    /**
     * Formato 2: añade {@code prefs} (las preferencias de uso de la interfaz) y {@code drawings} (los dibujos del
     * gráfico de cada valor, por símbolo). El formato 1 no los llevaba porque nacieron después que la copia: los
     * dibujos se guardaban en el navegador y las preferencias llegaron con la migración V11. Al restaurar se aceptan
     * los dos formatos; lo que una copia no trae no se toca.
     */
    public record Backup(int version, String exportedAt, ObjectNode settings, List<BackupList> lists,
                         BackupPortfolio portfolio, ObjectNode prefs, Map<String, JsonNode> drawings) {
    }

    /**
     * Una lista con sus valores, sin los números de los valores: al restaurar se crean de nuevo. El de la lista va
     * porque hay preferencias que la nombran con él (ver {@code CopiedIds}); las copias antiguas no lo traen.
     */
    public record BackupList(Long id, String name, List<ObjectNode> items) {
    }

    /** {@code operations}: cada {@code OperationRequest} con su {@code id}, por lo mismo que las listas. */
    public record BackupPortfolio(List<InstrumentResponse> instruments, List<ObjectNode> operations) {
    }

    public record SnapshotInfo(Long id, Instant createdAt, String reason, int items, int operations) {
    }

    /** {@code savedTo}: dónde quedó lo que había antes («la copia del 20/11/2026, 10:15:00»). */
    public record RestoreResponse(int lists, int items, int operations, String savedTo) {
    }
}
