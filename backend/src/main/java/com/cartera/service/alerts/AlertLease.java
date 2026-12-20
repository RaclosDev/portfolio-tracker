package com.cartera.service.alerts;

import jakarta.persistence.EntityManager;
import lombok.extern.slf4j.Slf4j;
import org.springframework.stereotype.Component;
import org.springframework.transaction.support.TransactionTemplate;

import java.time.Duration;
import java.util.UUID;

/**
 * Relevo del vigilante de avisos entre dos instancias.
 *
 * <p>Al desplegar, Render arranca la instancia nueva antes de parar la vieja: durante unos segundos las dos tienen el
 * vigilante en marcha, ven la misma novedad y mandarían el mismo aviso dos veces (y la vieja podría pisar el estado
 * que acaba de guardar la nueva). Una fila de {@code alert_lease} dice cuál de las dos avisa.
 *
 * <p>Por qué así y no con un cerrojo:
 * <ul>
 *   <li>La aplicación se conecta por el pooler de Neon en modo transacción: los cerrojos de sesión
 *       ({@code pg_try_advisory_lock}) no sirven, y uno de transacción obligaría a retener una de las 5 conexiones
 *       durante toda la vuelta.</li>
 *   <li>Una vuelta sin novedades no toca la base de datos (así Neon puede dormirse, ver {@link AlertScheduler}). Por
 *       eso la fila no se renueva cada vuelta: solo se consulta cuando hay algo que avisar o guardar, que es cuando
 *       la base se iba a usar de todas formas. Es una sola sentencia corta.</li>
 * </ul>
 *
 * <p>Reglas: la instancia que arranca se queda la fila ({@link #claim}: la más nueva manda, porque la vieja está a
 * punto de pararse). Antes de avisar, cada instancia confirma que la fila sigue siendo suya ({@link #confirm}); si es
 * de otra, no avisa. Si la dueña lleva {@link #STALE} sin dar señales (un despliegue que arrancó, se quedó la fila y
 * murió), la que sigue viva la recupera: el vigilante no se queda parado para siempre.
 *
 * <p>Si la base de datos falla al consultar, se avisa igual: un aviso repetido es mejor que uno perdido.
 */
@Slf4j
@Component
public class AlertLease {

    static final String NAME = "avisos";
    /** Sin señales de la dueña durante este tiempo, otra instancia puede quedarse el relevo. */
    static final Duration STALE = Duration.ofMinutes(10);

    private final EntityManager em;
    private final TransactionTemplate tx;
    private final UUID me = UUID.randomUUID();
    /** Esta instancia ha entrado en el relevo (tiene el vigilante en marcha y consiguió escribir la fila). */
    private volatile boolean claimed;

    public AlertLease(EntityManager em, TransactionTemplate tx) {
        this.em = em;
        this.tx = tx;
    }

    public boolean claimed() {
        return claimed;
    }

    /** El vigilante de esta instancia arranca: se queda el relevo. Devuelve false si no se pudo escribir. */
    public boolean claim() {
        try {
            tx.executeWithoutResult(s -> em.createNativeQuery("""
                    insert into {h-schema}alert_lease (name, holder, seen_at) values (:name, :me, now())
                    on conflict (name) do update set holder = excluded.holder, seen_at = excluded.seen_at""")
                    .setParameter("name", NAME).setParameter("me", me).executeUpdate());
            claimed = true;
            return true;
        } catch (RuntimeException e) {
            log.warn("No se pudo tomar el relevo del vigilante de avisos; se reintentará: {}", e.toString());
            return false;
        }
    }

    /**
     * ¿Puede avisar esta instancia? Sí si el relevo es suyo (y lo renueva) o si la dueña lleva demasiado sin dar
     * señales (y se lo queda). Sin vigilante en esta instancia, o si la base de datos falla, también: no se pierde
     * un aviso por esto.
     */
    public boolean confirm() {
        if (!claimed) return true;
        try {
            Integer rows = tx.execute(s -> em.createNativeQuery("""
                    insert into {h-schema}alert_lease as l (name, holder, seen_at) values (:name, :me, now())
                    on conflict (name) do update set holder = excluded.holder, seen_at = excluded.seen_at
                    where l.holder = excluded.holder or l.seen_at < now() - (:stale * interval '1 second')""")
                    .setParameter("name", NAME).setParameter("me", me).setParameter("stale", STALE.toSeconds())
                    .executeUpdate());
            return rows == null || rows > 0;
        } catch (RuntimeException e) {
            log.warn("No se pudo comprobar el relevo del vigilante de avisos; se avisa igual: {}", e.toString());
            return true;
        }
    }
}
