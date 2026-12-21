package com.cartera.util;

import java.util.ArrayList;
import java.util.Collection;
import java.util.List;
import java.util.concurrent.ConcurrentLinkedQueue;
import java.util.concurrent.ExecutorService;
import java.util.concurrent.Executors;
import java.util.concurrent.atomic.AtomicReference;
import java.util.function.Consumer;

/**
 * Hilos de la aplicación: <b>siempre de plataforma, nunca virtuales</b>.
 *
 * <p>Los hilos virtuales colgaron el servidor dos veces (3 y 12 de diciembre de 2026). Con Java 25, cargar una clase
 * deja al hilo virtual clavado a su hilo portador, y el contenedor de Render tiene un solo procesador
 * ({@code -XX:ActiveProcessorCount=1}), o sea un solo portador. El 12/12: dos peticiones registraron un error a la vez,
 * las dos se quedaron clavadas cargando una clase de Sentry y esperando el candado del jar, que tenía un tercer hilo
 * virtual al que ya no le quedaba portador donde seguir. Nadie soltó nada y el servidor dejó de contestar 5 horas.
 *
 * <p>Un hilo de plataforma que espera un candado no le quita el procesador a nadie: lo reparte el sistema operativo.
 * Para lo que hace esta aplicación (decenas de esperas de red a la vez, no miles) cuestan lo mismo.
 * {@code NoVirtualThreadsTest} impide que vuelvan a entrar.
 */
public final class AppThreads {

    private AppThreads() {
    }

    /**
     * Un hilo nuevo por tarea, como el ejecutor de hilos virtuales al que sustituye pero de plataforma: sin cola
     * ni tope, así que una tarea que espera a otras del mismo ejecutor no se bloquea con ellas. Vale en
     * {@code try-with-resources}: {@code close()} espera a que acaben.
     */
    public static ExecutorService perTask(String name) {
        return Executors.newThreadPerTaskExecutor(Thread.ofPlatform().daemon().name(name + "-", 1).factory());
    }

    /**
     * Recorre {@code items} con, como mucho, {@code limit} a la vez y vuelve cuando han acabado todos. El hilo que
     * llama también trabaja, y solo se crean los que hagan falta además de él: ninguno con un solo elemento o con
     * límite 1, y nunca más de {@code limit - 1} por muchos elementos que haya.
     *
     * <p>Antes cada elemento iba en su hilo (los que sobraban del límite, parados en un semáforo): una lista de 300
     * valores eran 300 hilos en cada refresco. No se usa un grupo fijo compartido a propósito: ahí una tarea que
     * espera a subtareas del mismo grupo se queda bloqueada con ellas (por eso {@link #perTask} no tiene tope).
     * Aquí los hilos son de esta llamada y mueren con ella, así que una tarea puede llamar a su vez a
     * {@code forEach} sin esperar a nadie más.
     *
     * <p>Si alguna tarea falla, las demás siguen y al final se relanza el primer fallo.
     */
    public static <T> void forEach(String name, Collection<T> items, int limit, Consumer<? super T> task) {
        if (items.isEmpty()) return;
        ConcurrentLinkedQueue<T> pending = new ConcurrentLinkedQueue<>(items);
        AtomicReference<Throwable> failure = new AtomicReference<>();
        Runnable drain = () -> {
            for (T item = pending.poll(); item != null; item = pending.poll()) {
                try {
                    task.accept(item);
                } catch (Throwable e) {
                    failure.compareAndSet(null, e);
                }
            }
        };
        int helpers = Math.min(Math.max(1, limit), items.size()) - 1;
        List<Thread> threads = new ArrayList<>(helpers);
        for (int i = 0; i < helpers; i++) threads.add(start(name + "-" + (i + 1), drain));
        drain.run();
        // La cola ya está vacía; falta que los demás terminen lo que tengan entre manos.
        boolean interrupted = false;
        for (Thread thread : threads) {
            while (true) {
                try {
                    thread.join();
                    break;
                } catch (InterruptedException e) {
                    interrupted = true;
                }
            }
        }
        if (interrupted) Thread.currentThread().interrupt();
        Throwable error = failure.get();
        if (error instanceof RuntimeException e) throw e;
        if (error instanceof Error e) throw e;
    }

    /** Arranca una tarea en segundo plano en su propio hilo (demonio: no retiene el apagado). */
    public static Thread start(String name, Runnable task) {
        return Thread.ofPlatform().daemon().name(name).start(task);
    }
}
